"""What the ops console shows. Only reads."""

import asyncio
from typing import Literal

from pydantic import BaseModel, Field

from app.database import Database

Reason = Literal[
    "CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"
]
Status = Literal["needs_desk", "with_desk", "waiting", "saving", "rescued", "returned", "opted_out", "closed"]
STATUS_SQL = """CASE
  WHEN c.handled_by = 'human' AND (c.outcome IS NULL OR c.needs_human IS NOT NULL) THEN 'with_desk'
  WHEN c.needs_human IS NOT NULL THEN 'needs_desk'
  WHEN c.outcome = 'reattempt' THEN 'rescued'
  WHEN c.outcome = 'rto' THEN 'returned'
  WHEN c.outcome = 'opted_out' THEN 'opted_out'
  WHEN c.state->>'status' IN ('closed', 'saving') THEN c.state->>'status'
  ELSE 'waiting' END"""
PAGE_SIZE = 50


class Filters(BaseModel):
    status: Status | None = None
    reason: Reason | None = None
    brand: str | None = Field(None, min_length=1, max_length=80)
    language: Literal["en", "hinglish", "hi", "ta"] | None = None
    search: str | None = Field(None, min_length=1, max_length=80)
    page: int = Field(1, ge=1, le=10_000)


async def list_conversations(db: Database, filters: Filters) -> dict:
    # The conditions are fixed text. What the user typed only travels as a parameter.
    conditions = {
        "status": f"{STATUS_SQL} = ?",
        "reason": "n.reason_code = ?",
        "brand": "n.brand = ?",
        "language": "c.language = ?",
        "search": "(strpos(lower(c.awb), lower(?)) > 0 OR strpos(lower(n.event->'customer'->>'name'), lower(?)) > 0)",
    }
    where, params = [], []
    for name, condition in conditions.items():
        value = getattr(filters, name)
        if value:
            params.append(value)
            where.append(condition.replace("?", f"${len(params)}"))
    tables = "FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id)"
    if where:
        tables += " WHERE " + " AND ".join(where)

    total = await db.query(f"SELECT count(*) AS n {tables}", *params)
    rows = await db.query(
        f"""SELECT c.id, c.awb, n.brand, n.reason_code AS reason, n.city, n.event->'customer'->>'name' AS name,
              c.language, c.needs_human, {STATUS_SQL} AS status, c.last_message_at AS last_at,
              c.last_message_by AS last_by,
              (SELECT left(m.text, 120) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1)
                AS last_text
            {tables} ORDER BY c.last_message_at DESC, c.id LIMIT {PAGE_SIZE} OFFSET {(filters.page - 1) * PAGE_SIZE}""",
        *params,
    )
    return {"rows": [dict(row) for row in rows], "total": total[0]["n"], "page_size": PAGE_SIZE}


async def list_options(db: Database) -> dict:
    """The filter choices, with how many chats are in each status."""
    brands = await db.query("SELECT DISTINCT brand FROM ndrs ORDER BY brand")
    statuses = await db.query(f"SELECT {STATUS_SQL} AS status, count(*) AS n FROM conversations c GROUP BY 1")
    return {"brands": [row["brand"] for row in brands], "counts": {row["status"]: row["n"] for row in statuses}}


async def get_messages(db: Database, conversation_id: str) -> list[dict]:
    sql = "SELECT id::text, author, text, at FROM messages WHERE conversation_id = $1 ORDER BY messages.id"
    return [dict(row) for row in await db.query(sql, conversation_id)]


async def get_conversation(db: Database, conversation_id: str) -> dict | None:
    rows = await db.query(
        f"""SELECT c.*, n.event, {STATUS_SQL} AS status,
              EXISTS (SELECT 1 FROM opt_outs o WHERE o.tenant_id = c.tenant_id AND o.scope = c.opt_out_scope)
                AS opted_out
            FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) WHERE c.id = $1""",
        conversation_id,
    )
    if not rows:
        return None
    c, event = rows[0], rows[0]["event"]
    messages = await get_messages(db, conversation_id)
    events = await db.query(
        "SELECT type, detail, at FROM events WHERE tenant_id = $1 AND ndr_id = $2 ORDER BY id",
        c["tenant_id"], c["ndr_id"],
    )  # fmt: skip

    # One line per thing that happened. Message text stays in the chat.
    timeline = [dict(row) for row in events]
    timeline += [{"type": f"{m['author'].upper()}_MESSAGE", "detail": "", "at": m["at"]} for m in messages]
    timeline.sort(key=lambda line: line["at"])

    copied = ("id", "awb", "ndr_id", "status", "language", "needs_human", "handled_by", "outcome", "opted_out")
    address = event["address"]
    return {
        **{name: c[name] for name in copied},
        "ai_cost_inr": c["ai_cost_inr"],
        "booked": c["state"].get("booked"),
        "brand": event["brand"],
        "customer": {"name": event["customer"]["name"], "phone": "••••••" + event["customer"]["phone"][-4:]},
        "address": ", ".join(
            address[part] for part in ("line1", "landmark", "city", "pincode") if address.get(part)
        ),
        "item": event["items"][0]["name"] if event["items"] else "",
        "amount": event["cod_amount"],
        "reason": event["reason_code"],
        "remark": event["courier_remark"],
        "attempted_at": event["attempted_at"],
        "attempt_no": event["attempt_no"],
        "messages": messages,
        "timeline": timeline,
    }


async def get_metrics(db: Database, whatsapp_inr_per_message: float) -> dict:
    """
    Contacted: we sent at least one message. Resolved: a new delivery or a return is saved in the TMS.
    Rescued: a new delivery is booked. The sandbox never reports whether it was delivered.
    """
    chats = """FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id)
        WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.author = 'agent')"""
    counts = """count(*) AS contacted,
        count(*) FILTER (WHERE c.outcome IN ('reattempt', 'rto')) AS resolved,
        count(*) FILTER (WHERE c.outcome = 'reattempt') AS rescued,
        count(*) FILTER (WHERE c.outcome = 'rto') AS returned"""
    failures, everything, by_reason = await asyncio.gather(
        db.query("SELECT count(*) AS n FROM ndrs"),
        db.query(
            f"""SELECT {counts}, count(*) FILTER (WHERE c.outcome = 'opted_out') AS opted_out,
                  count(*) FILTER (WHERE c.needs_human IS NOT NULL
                                   OR (c.handled_by = 'human' AND c.outcome IS NULL)) AS desk,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.resolved_at - n.attempted_at))
                    AS resolve_seconds,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.resolved_at - c.created_at))
                    AS chat_seconds,
                  COALESCE(sum(c.ai_cost_inr), 0) AS ai_inr,
                  COALESCE(sum((SELECT count(*) FROM messages m
                                WHERE m.conversation_id = c.id AND m.author <> 'customer')), 0)::int AS sent
                {chats}"""
        ),
        db.query(f"SELECT n.reason_code AS reason, {counts} {chats} GROUP BY 1 ORDER BY 2 DESC"),
    )
    metrics = dict(everything[0])
    metrics["whatsapp_inr"] = metrics.pop("sent") * whatsapp_inr_per_message
    cost = metrics["ai_inr"] + metrics["whatsapp_inr"]
    return {
        **metrics,
        "failures": failures[0]["n"],
        "by_reason": [dict(row) for row in by_reason],
        "whatsapp_rate": whatsapp_inr_per_message,
        "cost_per_rescue": cost / metrics["rescued"] if metrics["rescued"] else None,
    }
