import hashlib
import json
from dataclasses import dataclass

from app.database import Database
from app.tms.client import TmsClient
from app.tms.errors import TmsRejected, TmsUnavailable


@dataclass
class WriteResult:
    """
    succeeded: the TMS did it, `state` is the shipment now.
    rejected:  the TMS said no, `code` says why.
    pending:   saved but not confirmed. `resume_pending` will finish it.
    conflict:  this NDR already has a different final outcome. Send it to the desk.
    """

    status: str
    state: dict | None = None
    code: str | None = None


class WriteBack:
    """Makes changes in the TMS, each one exactly once."""

    def __init__(self, db: Database, client: TmsClient, tenant_id: str):
        self._db = db
        self._client = client
        self._tenant_id = tenant_id

    async def execute(self, ndr_id: str, awb: str, decision_id: str, action: str, payload: dict) -> WriteResult:
        """`decision_id` is the customer's confirmation. The same confirmation always gives the same key."""
        key = self._idempotency_key(ndr_id, awb, decision_id, action, payload)
        # Save first. ON CONFLICT covers both the same key and a second final outcome.
        await self._db.query(
            """INSERT INTO tms_writes (tenant_id, ndr_id, awb, action, payload, idempotency_key)
               VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING""",
            self._tenant_id, ndr_id, awb, action, payload, key,
        )
        rows = await self._db.query("SELECT * FROM tms_writes WHERE idempotency_key = $1", key)
        return await self._send(rows[0]) if rows else WriteResult("conflict")

    async def resume_pending(self) -> list[WriteResult]:
        """Finishes writes left behind by a crash or a long TMS outage."""
        rows = await self._db.query(
            "SELECT * FROM tms_writes WHERE tenant_id = $1 AND status = 'pending' ORDER BY id", self._tenant_id
        )
        return [await self._send(row) for row in rows]

    async def _send(self, row) -> WriteResult:
        if row["status"] == "succeeded":
            return WriteResult("succeeded", state=row["response"])
        if row["status"] == "rejected":
            return WriteResult("rejected", code=row["error"])

        try:
            state = await self._client.write(row["awb"], row["action"], row["payload"], row["idempotency_key"])
        except TmsRejected as error:
            await self._finish(row["id"], "rejected", error=error.code)
            return WriteResult("rejected", code=error.code)
        except TmsUnavailable as error:
            await self._finish(row["id"], "pending", error=error.last_problem)
            return WriteResult("pending")

        if not _was_applied(row["action"], row["payload"], state):
            # A 200 that does not match our request. Stay pending so nothing else gets booked.
            await self._finish(row["id"], "pending", error="RESPONSE_MISMATCH")
            return WriteResult("pending")
        await self._finish(row["id"], "succeeded", response=state)
        return WriteResult("succeeded", state=state)

    async def _finish(self, row_id: int, status: str, response: dict | None = None, error: str | None = None) -> None:
        # Never move a row out of a finished state if two sends of the same write overlap.
        await self._db.query(
            """UPDATE tms_writes SET status = $2, response = $3, error = $4, updated_at = now()
               WHERE id = $1 AND status = 'pending'""",
            row_id, status, response, error,
        )

    def _idempotency_key(self, ndr_id: str, awb: str, decision_id: str, action: str, payload: dict) -> str:
        """The payload is included because the TMS ignores a changed body sent with an old key."""
        parts = [self._tenant_id, ndr_id, awb, decision_id, action, sorted(payload.items())]
        text = json.dumps(parts, separators=(",", ":"), ensure_ascii=False)
        return hashlib.sha256(text.encode()).hexdigest()


def _was_applied(action: str, payload: dict, state: dict) -> bool:
    """Checks that the TMS did what we asked, not just that it returned 200."""
    if action == "reattempt":
        booked = state["next_attempt"] or {}
        return booked.get("date") == payload["date"] and booked.get("slot") == payload["slot"]
    if action == "address":
        return all(state["address"][field] == payload[field] for field in ("pincode", "line1"))
    if action == "payment-mode":
        return state["payment_mode"].startswith("PREPAID")
    if action == "rto":
        return state["status"] == "RTO_CONFIRMED"
    return state["opted_out"]  # opt-out
