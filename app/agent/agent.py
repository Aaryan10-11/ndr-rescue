"""
The conversation agent. For every customer message:
  1. save it, and stop at once if the customer opted out,
  2. find out what it means (understand.py, and Claude only when the rules are not sure),
  3. decide what to do (decide.py),
  4. after a "yes", make the change in the TMS exactly once (write_back.py),
  5. answer in the customer's language (replies.py).
"""

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import datetime
from uuid import uuid4
from weakref import WeakValueDictionary

import regex

from app.agent.dates import india_date
from app.agent.decide import DecideContext, decide, mark_saved, next_step, start_state
from app.agent.replies import render
from app.agent.understand import Context, Meaning, is_plain_yes_no, understand_with_rules
from app.agent.words import starting_language
from app.ai.claude import ClaudeInterpreter
from app.ai.mask import mask_personal_data
from app.database import Database, lock
from app.tenants import Tms
from app.tms.clock import Clock
from app.tms.errors import TmsRejected, TmsUnavailable

WRITE_EVENT = {
    "reattempt": "REATTEMPT_SCHEDULED",
    "address": "ADDRESS_UPDATED",
    "payment-mode": "SWITCHED_TO_PREPAID",
    "rto": "RTO_CONFIRMED",
}
FINAL_OUTCOMES = ("reattempt", "rto")


@dataclass
class Conversation:
    id: str
    tenant_id: str
    ndr_id: str
    awb: str
    opt_out_scope: str
    language: str
    state: dict  # Explained in decide.py.
    handled_by: str  # "agent" or "human"
    outcome: str | None  # "reattempt", "rto" or "opted_out"
    event: dict  # The failed delivery, as the TMS sent it.
    removed: bool  # The desk deleted it from the queue.


class Agent:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        tms_for: Callable[[str], Awaitable[Tms]],
        ai: ClaudeInterpreter | None = None,
    ):
        self._db = db
        self._clock = clock
        self._tms_for = tms_for
        self._ai = ai
        self._queues: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()

    async def save_ndr(self, tenant_id: str, ndr: dict) -> bool:
        """Saves a failed delivery. Safe to call again for the same one. Returns True if it is new."""
        attempted_at = datetime.fromisoformat(ndr["attempted_at"])
        rows = await self._db.query(
            """INSERT INTO ndrs (tenant_id, ndr_id, awb, brand, reason_code, phone, city, attempted_at, event, first_seen_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING RETURNING ndr_id""",
            tenant_id, ndr["ndr_id"], ndr["awb"], ndr["brand"], ndr["reason_code"], ndr["customer"]["phone"],
            ndr["address"]["city"], attempted_at, ndr, self._clock.now(),
        )  # fmt: skip
        if rows:
            await self._add_event(tenant_id, ndr["ndr_id"], "DELIVERY_FAILED", ndr["reason_code"], attempted_at)
        return bool(rows)

    async def start(self, tenant_id: str, ndr: dict, shipment: dict, opt_out_scope: str) -> tuple[str, list[str]]:
        """
        Sends the first message. Returns the conversation id and the messages.
        Starting twice returns the same conversation without a second message.
        """
        ndr_id = ndr["ndr_id"]
        async with self._in_order(f"{tenant_id}:{ndr_id}"):
            await self.save_ndr(tenant_id, ndr)
            existing = await self._db.query(
                """SELECT c.id, m.text FROM conversations c
                   LEFT JOIN messages m ON m.conversation_id = c.id AND m.author = 'agent'
                   WHERE c.tenant_id = $1 AND c.ndr_id = $2 ORDER BY m.id LIMIT 1""",
                tenant_id, ndr_id,
            )
            if existing:
                first_message = existing[0]["text"]
                return existing[0]["id"], [first_message] if first_message else []

            conversation_id, now = str(uuid4()), self._clock.now()
            language = starting_language(ndr["customer"]["preferred_language"], ndr["address"]["city"])
            if shipment["opted_out"]:
                await self._save_opt_out(tenant_id, opt_out_scope)
            opted_out = await self._is_opted_out(tenant_id, opt_out_scope)
            await self._db.query(
                """INSERT INTO conversations
                     (id, tenant_id, ndr_id, awb, opt_out_scope, language, state, outcome, created_at, last_message_at)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)""",
                conversation_id, tenant_id, ndr_id, ndr["awb"], opt_out_scope, language,
                start_state(ndr["reason_code"]), "opted_out" if opted_out else None, now,
            )  # fmt: skip
            if opted_out:
                await self._add_event(tenant_id, ndr_id, "NOT_CONTACTED", "Customer opted out earlier")
                return conversation_id, []

            opening = {
                "say": "opening",
                "reason": ndr["reason_code"],
                "name": ndr["customer"]["name"].split(" ")[0],
                "brand": ndr["brand"],
                "item": ndr["items"][0]["name"] if ndr["items"] else "parcel",
                "amount": ndr["cod_amount"],
            }
            return conversation_id, await self._send(await self.load(conversation_id), [opening])

    async def receive(self, conversation_id: str, text: str, external_id: str | None = None) -> list[str]:
        """Handles one customer message and returns the replies, after any TMS write has finished."""
        text = text.replace("\x00", "")  # Postgres cannot store this character.
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if not c:
                raise LookupError("Conversation not found")
            is_new = await self._db.query(
                """INSERT INTO messages (conversation_id, author, text, external_id, at)
                   VALUES ($1, 'customer', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id""",
                c.id, text, external_id, self._clock.now(),
            )
            if not is_new:
                return []  # The channel delivered the same message twice.
            await self._touch(c, "customer")
            if await self._is_opted_out(c.tenant_id, c.opt_out_scope):
                return []

            meaning = await self._understand(c, text)
            if meaning.opt_out:
                return await self._opt_out(c)
            if c.removed:  # They still need something, so the desk must see this chat again.
                await self._set_removed(c, False)
            if c.handled_by == "human":
                return []

            c.language = meaning.language
            # A confirmed answer is still being saved: finish that before anything else.
            if c.state["status"] == "saving":
                messages = await self._execute(c)
                if c.state["status"] == "saving" or is_plain_yes_no(text, meaning):
                    return messages

            decision = await decide(c.state, meaning, await self._decide_context(c))
            c.state = decision.state
            if decision.needs_human:
                await self._flag(c, decision.needs_human)
            if decision.execute:
                return await self._execute(c)
            await self._save(c)
            return await self._send(c, decision.say)

    async def finish_saving(self, conversation_id: str) -> list[str]:
        """Tries again to save a confirmed answer after a TMS outage, then tells the customer."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            return await self._execute(c, retry=True) if c and c.state["status"] == "saving" else []

    async def remind(self, conversation_id: str) -> list[str]:
        """One reminder per conversation. The database makes sure of it."""
        async with self._in_order(conversation_id):
            claimed = await self._db.query(
                """UPDATE conversations SET reminded_at = $2 WHERE id = $1 AND reminded_at IS NULL AND outcome IS NULL
                   AND removed_at IS NULL AND handled_by = 'agent' AND last_message_by <> 'customer' RETURNING id""",
                conversation_id, self._clock.now(),
            )
            if not claimed:
                return []
            c = await self.load(conversation_id)
            await self._add_event(c.tenant_id, c.ndr_id, "REMINDER_SENT")
            return await self._send(c, [{"say": "reminder"}, c.state["question"]])

    # ------------------------------------------------------------ for the desk

    async def give_to_desk(self, conversation_id: str, reason: str) -> None:
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c and not c.outcome and not c.removed:
                await self._flag(c, reason)

    async def take_over(self, conversation_id: str, by: str = "") -> None:
        """The agent stays silent until the conversation is handed back."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c and c.handled_by == "agent":
                await self._db.query("UPDATE conversations SET handled_by = 'human' WHERE id = $1", c.id)
                await self._add_event(c.tenant_id, c.ndr_id, "HUMAN_TOOK_OVER", by=by)

    async def hand_back(self, conversation_id: str, by: str = "") -> None:
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c and c.handled_by == "human":
                await self._db.query(
                    "UPDATE conversations SET handled_by = 'agent', needs_human = NULL, escalated = NULL WHERE id = $1",
                    c.id,
                )
                await self._add_event(c.tenant_id, c.ndr_id, "HANDED_BACK_TO_AGENT", by=by)

    async def escalate(self, conversation_id: str, reason: str | None, by: str = "") -> None:
        """Puts a chat on top of the queue for the desk lead and stops the agent. No reason ends the escalation."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c:
                await self._db.query(
                    "UPDATE conversations SET escalated = $2, handled_by = 'human' WHERE id = $1", c.id, reason
                )
                kind = "ESCALATED" if reason else "ESCALATION_ENDED"
                await self._add_event(c.tenant_id, c.ndr_id, kind, reason or "", by=by)

    async def remove(self, conversation_id: str, by: str = "") -> bool:
        """
        Deletes a chat from the queue. The agent stops writing, unless the customer writes again: then it comes back.
        Returns False while an answer is being saved, because the desk must see it if the TMS says no.
        """
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c.state["status"] == "saving":
                return False
            if not c.removed:
                await self._set_removed(c, True, by)
            return True

    async def restore(self, conversation_id: str, by: str = "") -> None:
        """Puts a deleted chat back in the queue."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c.removed:
                await self._set_removed(c, False, by)

    async def set_language(self, conversation_id: str, language: str, by: str = "") -> None:
        """The agent answers in this language until the customer clearly writes in another one."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if c and c.language != language:
                c.language = language
                await self._save(c)
                await self._add_event(c.tenant_id, c.ndr_id, "LANGUAGE_CHANGED", language, by=by)

    async def send_as_human(self, conversation_id: str, text: str, by: str = "") -> str:
        """Returns "sent", "opted_out" or "not_taken_over"."""
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if not c or c.handled_by != "human":
                return "not_taken_over"
            if await self._is_opted_out(c.tenant_id, c.opt_out_scope):
                return "opted_out"
            await self._deliver(c, "human", text, by)
            return "sent"

    async def save_as_human(self, conversation_id: str, command: dict, by: str = "") -> str:
        """
        A person on the desk records what they agreed. The one-outcome rule still applies: after a booking
        only the address and the payment can change, and after a return nothing can.
        Returns "saved", "saving", "busy", "conflict", "not_taken_over" or "rejected: <TMS code>".
        """
        async with self._in_order(conversation_id):
            c = await self.load(conversation_id)
            if not c or c.handled_by != "human":
                return "not_taken_over"
            is_final = command["action"] in FINAL_OUTCOMES
            if c.outcome == "rto" or (c.outcome == "reattempt" and is_final):
                return "conflict"
            if c.state["status"] == "saving":
                return "busy"

            # A question the agent had open is dropped. After a hand-back it asks again.
            status_before = "open" if c.state["status"] == "confirming" else c.state["status"]
            # Saved before the call, like the agent's own writes, so the sweeper can finish it after a crash.
            c.state["proposals"] += 1
            c.state["proposal"] = {"number": c.state["proposals"], "commands": [command], "by": by or "Desk"}
            c.state["status"] = "saving"
            await self._save(c)
            result = await self._write(c, command)
            if result.status == "pending":
                return "saving"

            if result.status == "succeeded":
                await self._record_success(c, command)
            del c.state["proposal"]
            if c.state["status"] == "saving":
                c.state["status"] = status_before
            await self._save(c)
            if result.status == "succeeded":
                return "saved"
            return "conflict" if result.status == "conflict" else f"rejected: {result.code}"

    async def has_conversation(self, tenant_id: str, ndr_id: str) -> bool:
        sql = "SELECT 1 FROM conversations WHERE tenant_id = $1 AND ndr_id = $2"
        return bool(await self._db.query(sql, tenant_id, ndr_id))

    async def load(self, conversation_id: str) -> Conversation | None:
        rows = await self._db.query(
            """SELECT c.id, c.tenant_id, c.ndr_id, c.awb, c.opt_out_scope, c.language, c.state,
                      c.handled_by, c.outcome, n.event, c.removed_at IS NOT NULL AS removed
               FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) WHERE c.id = $1""",
            conversation_id,
        )
        return Conversation(**rows[0]) if rows else None

    # ------------------------------------------------------------ understanding

    async def _understand(self, c: Conversation, text: str) -> Meaning:
        """
        Rules first. Claude is asked only when the rules find nothing, several things at once,
        or a day without a time.
        """
        today = india_date(self._clock.now())
        collecting = c.state["topic"] == "address" and c.state["status"] != "done"
        context = Context(c.language, today, collecting, c.state.get("expect"), c.event["brand"])
        m = understand_with_rules(text, context)
        # While an address is being collected the text stays on our server.
        rules_are_enough = m.opt_out or m.address or collecting or is_plain_yes_no(text, m)
        if not self._ai or c.handled_by == "human" or rules_are_enough:
            return m

        found = [m.date or m.slot, m.wants_return, m.wants_prepaid, m.abuse, m.off_topic, m.discount, m.human]
        # "Tomorrow, once the kids are at school": the rules know the day but may have missed the time.
        time_missing = m.date and not m.slot and len(text.split()) > 2
        if sum(map(bool, found)) == 1 and not time_missing:
            return m

        masked = mask_personal_data(text, name=c.event["customer"]["name"], line1=c.event["address"]["line1"])
        # The question is rebuilt in English and never contains the address.
        question = c.state["question"]
        question = "Please confirm the details." if question["say"] == "confirm" else render("en", question)
        result = await self._ai.interpret(masked, question, today)
        if not result:
            return m
        await self._db.query(
            "UPDATE conversations SET ai_cost_inr = ai_cost_inr + $2 WHERE id = $1", c.id, result.cost_inr
        )
        if not any(result.meaning.values()):
            return m
        # Claude's answer wins. Without a date or slot in it, the one from the rules stays.
        return replace(m, **result.meaning)

    async def _decide_context(self, c: Conversation) -> DecideContext:
        client = (await self._tms_for(c.tenant_id)).client

        async def check_pincode(pincode: str) -> str:
            if not regex.fullmatch(r"[1-9][0-9]{5}", pincode):
                return "invalid"
            try:
                result = await client.get_pincode(pincode)
            except TmsUnavailable:
                return "ok"  # The address write checks the pincode again, so an outage here is not a risk.
            except TmsRejected:
                return "invalid"
            if not result["valid"]:
                return "invalid"
            return "ok" if result["serviceable"] else "not_serviceable"

        return DecideContext(self._clock.now(), c.event["address"]["city"], check_pincode)

    # ------------------------------------------------------------ acting

    async def _execute(self, c: Conversation, retry: bool = False) -> list[str]:
        """Sends the confirmed proposal to the TMS, one command at a time, and tells the customer."""
        proposal = c.state.get("proposal")
        if not proposal:
            return []
        # Saved before the first call: after a crash the same proposal is sent with the same keys.
        already_told = c.state["status"] == "saving"
        c.state["status"] = "saving"
        await self._save(c)

        say = []
        while proposal["commands"]:
            command = proposal["commands"][0]
            result = await self._write(c, command)
            if result.status == "pending":
                await self._save(c)
                if not already_told:
                    await self._add_event(c.tenant_id, c.ndr_id, "TMS_WRITE_DELAYED", command["action"])
                still_saving = [] if already_told and retry else [{"say": "stillSaving"}]
                return await self._send(c, say + still_saving)
            if result.status == "conflict":
                await self._flag(c, "This NDR already has another outcome")
                c.state["status"] = "open"
                del c.state["proposal"]
                await self._save(c)
                return await self._send(c, [*say, {"say": "changeToDesk"}])
            if result.status == "rejected":
                await self._add_event(c.tenant_id, c.ndr_id, "TMS_REJECTED", f"{command['action']}: {result.code}")
                if proposal.get("by"):  # The desk asked for this change, so the desk hears about it.
                    c.state["status"] = "done" if c.outcome in FINAL_OUTCOMES else "open"
                    del c.state["proposal"]
                    await self._save(c)
                    await self._flag(c, f"TMS rejected {command['action']}: {result.code}")
                    return []
                return await self._send(c, [*say, await self._recover(c, command, result.code)])
            proposal["commands"].pop(0)
            say.append(await self._record_success(c, command))

        if c.outcome in FINAL_OUTCOMES:
            c.state["status"] = "done"
        else:
            say += await next_step(c.state, await self._decide_context(c))  # The address is fixed; now book the delivery.
        await self._save(c)
        return await self._send(c, say)

    async def _write(self, c: Conversation, command: dict):
        write_back = (await self._tms_for(c.tenant_id)).write_back
        decision_id = f"{c.id}:{c.state['proposal']['number']}"
        return await write_back.execute(c.ndr_id, c.awb, decision_id, command["action"], command["payload"])

    async def _record_success(self, c: Conversation, command: dict) -> dict:
        """The TMS has accepted a write: add it to the timeline and close the case if it was the final outcome."""
        action, payload = command["action"], command["payload"]
        detail = f"{payload['date']} {payload['slot']}" if action == "reattempt" else ""
        by = c.state["proposal"].get("by", "")
        await self._add_event(c.tenant_id, c.ndr_id, WRITE_EVENT[action], detail, by=by)
        say = mark_saved(c.state, command)
        if action in FINAL_OUTCOMES:
            c.outcome = action
            await self._db.query(
                """UPDATE conversations SET outcome = $2, resolved_at = $3, needs_human = NULL, escalated = NULL
                   WHERE id = $1""",
                c.id, action, self._clock.now(),
            )  # fmt: skip
        await self._save(c)
        return say

    async def _recover(self, c: Conversation, command: dict, code: str) -> dict:
        """The TMS said no. Ask for the part it did not accept, or give it to a person."""
        state, action = c.state, command["action"]
        context = await self._decide_context(c)
        if action == "address" and code == "NOT_SERVICEABLE":
            state["draft"].pop("pincode", None)
            await next_step(state, context)
            state["question"] = {"say": "notServiceable", "pincode": command["payload"]["pincode"]}
        elif action == "reattempt":
            state["draft"].pop("date", None)
            state["draft"].pop("slot", None)
            await next_step(state, context)
        else:
            await self._flag(c, f"TMS rejected {action}: {code}")
            state["status"] = "open"
            del state["proposal"]
            await self._save(c)
            return {"say": "handoff"}
        await self._save(c)
        return state["question"]

    async def _opt_out(self, c: Conversation) -> list[str]:
        # Block on our side first, so nothing else goes out even if the TMS is down.
        await self._save_opt_out(c.tenant_id, c.opt_out_scope)
        c.state["status"] = "closed"
        c.state.pop("proposal", None)
        await self._save(c)
        await self._db.query(
            "UPDATE conversations SET outcome = COALESCE(outcome, 'opted_out'), needs_human = NULL WHERE id = $1", c.id
        )
        write_back = (await self._tms_for(c.tenant_id)).write_back
        await write_back.execute(c.ndr_id, c.awb, f"{c.id}:opt-out", "opt-out", {})
        await self._add_event(c.tenant_id, c.ndr_id, "CUSTOMER_OPTED_OUT")
        text = render(c.language, {"say": "optedOut"})
        await self._deliver(c, "agent", text)
        return [text]

    # ------------------------------------------------------------ storage and sending

    async def _send(self, c: Conversation, say: list[dict]) -> list[str]:
        """The only way the agent sends normal messages. Silent after STOP and while a person has the chat."""
        if not say or c.handled_by == "human" or await self._is_opted_out(c.tenant_id, c.opt_out_scope):
            return []
        text = "\n".join(render(c.language, part) for part in say)
        await self._deliver(c, "agent", text)
        return [text]

    async def _deliver(self, c: Conversation, author: str, text: str, by: str = "") -> None:
        await self._db.query(
            "INSERT INTO messages (conversation_id, author, text, by_name, at) VALUES ($1, $2, $3, $4, $5)",
            c.id, author, text, by, self._clock.now(),
        )  # fmt: skip
        await self._touch(c, author)

    async def _touch(self, c: Conversation, author: str) -> None:
        sql = "UPDATE conversations SET last_message_at = $2, last_message_by = $3 WHERE id = $1"
        await self._db.query(sql, c.id, self._clock.now(), author)

    async def _save(self, c: Conversation) -> None:
        await self._db.query(
            "UPDATE conversations SET state = $2, language = $3 WHERE id = $1", c.id, c.state, c.language
        )

    async def _set_removed(self, c: Conversation, removed: bool, by: str = "") -> None:
        at = self._clock.now() if removed else None
        await self._db.query("UPDATE conversations SET removed_at = $2 WHERE id = $1", c.id, at)
        kind = "REMOVED_FROM_QUEUE" if removed else "BACK_IN_QUEUE"
        await self._add_event(c.tenant_id, c.ndr_id, kind, by=by)

    async def _flag(self, c: Conversation, reason: str) -> None:
        await self._db.query("UPDATE conversations SET needs_human = $2 WHERE id = $1", c.id, reason)
        await self._add_event(c.tenant_id, c.ndr_id, "SENT_TO_DESK", reason)

    async def _add_event(
        self, tenant_id: str, ndr_id: str, kind: str, detail: str = "", at: datetime | None = None, by: str = ""
    ) -> None:
        await self._db.query(
            "INSERT INTO events (tenant_id, ndr_id, type, detail, at, by_name) VALUES ($1, $2, $3, $4, $5, $6)",
            tenant_id, ndr_id, kind, detail, at or self._clock.now(), by,
        )  # fmt: skip

    async def _save_opt_out(self, tenant_id: str, scope: str) -> None:
        await self._db.query(
            "INSERT INTO opt_outs (tenant_id, scope, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
            tenant_id, scope, self._clock.now(),
        )  # fmt: skip

    async def _is_opted_out(self, tenant_id: str, scope: str) -> bool:
        return bool(await self._db.query("SELECT 1 FROM opt_outs WHERE tenant_id = $1 AND scope = $2", tenant_id, scope))

    @asynccontextmanager
    async def _in_order(self, key: str):
        """Messages in one conversation are handled one at a time, in order here and across copies of the app."""
        queue = self._queues.setdefault(key, asyncio.Lock())
        async with queue, lock(self._db, key):
            yield
