"""Everything the ops desk can do. Every route needs a login."""

import datetime
from collections.abc import Awaitable, Callable
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field

from app.agent.agent import Agent
from app.agent.dates import date_problem
from app.database import Database
from app.server.console_data import (
    Filters, Reason, get_alerts, get_conversation, get_metrics, list_conversations, list_options,
)  # fmt: skip
from app.server.auth import Visitor
from app.server.guest import GuestIds, get_known_addresses, hide_in_detail, hide_private, short_name
from app.tms.clock import Clock
from app.tms.errors import TmsRejected, TmsUnavailable

GUEST_FAILURES_PER_HOUR = 30
Pincode = Annotated[str, Path(pattern=r"^[1-9][0-9]{5}$")]


class DeskMessage(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class Outcome(BaseModel):
    action: Literal["reattempt", "rto"]
    date: datetime.date | None = None
    slot: Literal["morning", "afternoon", "evening"] | None = None


class Address(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    line1: str = Field(min_length=3, max_length=200)
    landmark: str = Field("", max_length=100)
    city: str = Field(min_length=2, max_length=60)
    pincode: str = Field(pattern=r"^[1-9][0-9]{5}$")


class Note(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    text: str = Field(min_length=1, max_length=500)


class Language(BaseModel):
    language: Literal["en", "hinglish", "hi", "ta"]


class Escalation(BaseModel):
    """Fixed reasons, because they are shown in the audit trail, which holds no free text. None ends it."""

    reason: (
        Literal["Customer wants a call", "Courier complaint", "Address cannot be found", "Payment problem", "Other"] | None
    )


class TestFailure(BaseModel):
    reason_code: Reason
    language: Literal["en", "hi", "ta"]
    customer_name: str = Field(min_length=1, max_length=60)


def console_routes(
    db: Database,
    clock: Clock,
    agent: Agent,
    require_login: Callable,
    whatsapp_inr_per_message: float,
    create_test_failure: Callable[[TestFailure], Awaitable[str | None]],
    look_up_pincode: Callable[[str], Awaitable[dict]],
    guest_ids: GuestIds,
) -> APIRouter:
    router = APIRouter(prefix="/api/console", dependencies=[Depends(require_login)])
    # The desk or a guest. Their name goes into the audit trail.
    User = Annotated[Visitor, Depends(require_login)]

    async def get_real_id(conversation_id: str, user: User) -> str:
        """Guests send the encrypted id they were given. A real id does not work for them, and deleted chats are gone."""
        if not user.guest:
            return conversation_id
        real_id = guest_ids.open(conversation_id)
        if not real_id or (await load(real_id))["status"] == "removed":
            raise HTTPException(404, "Conversation not found")
        return real_id

    ChatId = Annotated[str, Depends(get_real_id)]
    pincodes: dict[str, str] = {}  # Pincodes we already looked up, to save TMS requests.

    async def load(conversation_id: str) -> dict:
        conversation = await get_conversation(db, conversation_id)
        if not conversation:
            raise HTTPException(404, "Conversation not found")
        return conversation

    async def show_chat(conversation_id: str, user: Visitor) -> dict:
        """The answer of every route below: the chat as it is now, without the private details for a guest."""
        detail = await load(conversation_id)
        if not user.guest:
            return detail
        known = (await get_known_addresses(db, [conversation_id]))[conversation_id]
        return {**hide_in_detail(detail, known), "id": guest_ids.hide(conversation_id)}

    def hide_rows(rows: list[dict]) -> list[dict]:
        return [{**row, "id": guest_ids.hide(row["id"]), "name": short_name(row["name"])} for row in rows]

    async def save(conversation_id: str, command: dict, user: Visitor) -> dict:
        """Makes one change in the TMS and turns a refusal into a clear message."""
        result = await agent.save_as_human(conversation_id, command, user.name)
        problems = {
            "not_taken_over": "Take over the chat first.",
            "busy": "An earlier answer is still being saved. Try again in a minute.",
            "conflict": "This delivery already has a final outcome. Change it in the TMS to avoid a double booking.",
        }
        if result in problems:
            raise HTTPException(409, problems[result])
        if result == "rejected: NOT_SERVICEABLE":
            raise HTTPException(422, "Dellivery does not deliver to this pincode.")
        if result.startswith("rejected: "):
            raise HTTPException(422, f"The TMS did not accept this ({result.removeprefix('rejected: ')}).")
        return await show_chat(conversation_id, user)

    @router.get("/alerts")
    async def alerts(user: User):
        found = await get_alerts(db)
        if user.guest:
            found |= {"waiting": hide_rows(found["waiting"]), "rows": hide_rows(found["rows"])}
        return {"person": user.name, "guest": user.guest, **found}

    @router.get("/pincodes/{pincode}")
    async def pincode_check(pincode: Pincode):
        """Returns "yes", "no" or "invalid", or "unknown" when the TMS does not answer."""
        if pincode not in pincodes:
            try:
                found = await look_up_pincode(pincode)
            except TmsUnavailable:
                return {"serviceable": "unknown"}
            except TmsRejected:
                found = {"valid": False}
            pincodes[pincode] = "invalid" if not found["valid"] else "yes" if found["serviceable"] else "no"
        return {"serviceable": pincodes[pincode]}

    @router.get("/conversations")
    async def list_all(filters: Annotated[Filters, Query()], user: User):
        if user.guest and filters.status == "removed":
            raise HTTPException(403, "Guests cannot see deleted chats.")
        found = {**await list_conversations(db, filters), **await list_options(db)}
        if user.guest:
            found["counts"].pop("removed", None)
            known = await get_known_addresses(db, [row["id"] for row in found["rows"]])
            for row in found["rows"]:
                row["last_text"] = row["last_text"] and hide_private(row["last_text"], known[row["id"]], row["last_by"])
            found["rows"] = hide_rows(found["rows"])
        for row in found["rows"]:  # Shortened last, because half an address is harder to recognise.
            row["last_text"] = row["last_text"] and row["last_text"][:120]
        return found

    @router.get("/metrics")
    async def metrics():
        return await get_metrics(db, whatsapp_inr_per_message)

    @router.get("/conversations/{conversation_id}")
    async def show(conversation_id: ChatId, user: User):
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/takeover")
    async def take_over(conversation_id: ChatId, user: User):
        await agent.take_over(conversation_id, user.name)
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/handback")
    async def hand_back(conversation_id: ChatId, user: User):
        await agent.hand_back(conversation_id, user.name)
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/escalate")
    async def escalate(conversation_id: ChatId, body: Escalation, user: User):
        await agent.escalate(conversation_id, body.reason, user.name)
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/remove")
    async def remove(conversation_id: ChatId, user: User):
        await load(conversation_id)  # 404 when it does not exist.
        if not await agent.remove(conversation_id, user.name):
            raise HTTPException(409, "An answer is still being saved in the TMS. Delete it in a minute.")
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/restore")
    async def restore(conversation_id: ChatId, user: User):
        await load(conversation_id)
        await agent.restore(conversation_id, user.name)
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/language")
    async def set_language(conversation_id: ChatId, body: Language, user: User):
        await agent.set_language(conversation_id, body.language, user.name)
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/notes")
    async def add_note(conversation_id: ChatId, body: Note, user: User):
        await load(conversation_id)  # 404 when it does not exist.
        await db.query(
            "INSERT INTO notes (conversation_id, by_name, text, at) VALUES ($1, $2, $3, $4)",
            conversation_id, user.name, body.text, clock.now(),
        )  # fmt: skip
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/address")
    async def change_address(conversation_id: ChatId, body: Address, user: User):
        address = {part: value for part, value in body.model_dump().items() if value}
        return await save(conversation_id, {"action": "address", "payload": address}, user)

    @router.post("/conversations/{conversation_id}/prepaid")
    async def switch_to_prepaid(conversation_id: ChatId, user: User):
        if (await load(conversation_id))["prepaid"]:
            raise HTTPException(409, "This order is already prepaid.")
        return await save(conversation_id, {"action": "payment-mode", "payload": {"mode": "prepaid"}}, user)

    @router.post("/conversations/{conversation_id}/messages")
    async def send_message(conversation_id: ChatId, body: DeskMessage, user: User):
        result = await agent.send_as_human(conversation_id, body.text, user.name)
        if result == "opted_out":
            raise HTTPException(409, "This customer opted out. They cannot be messaged.")
        if result == "not_taken_over":
            raise HTTPException(409, "Take over the chat first.")
        return await show_chat(conversation_id, user)

    @router.post("/conversations/{conversation_id}/outcome")
    async def save_outcome(conversation_id: ChatId, body: Outcome, user: User):
        if body.action == "rto":
            command = {"action": "rto", "payload": {"reason": "Agreed with the NDR desk"}}
        else:
            if not body.date or not body.slot:
                raise HTTPException(400, "Choose a day and a slot.")
            day = body.date.isoformat()
            if date_problem(day, body.slot, clock.now()):
                raise HTTPException(
                    400, "Choose a day within 3 days that is not a Sunday, and a slot that has not passed."
                )
            command = {"action": "reattempt", "payload": {"date": day, "slot": body.slot}}

        return await save(conversation_id, command, user)

    @router.post("/test-failures")
    async def add_test_failure(body: TestFailure, user: User):
        """Creates a failed delivery in the sandbox and starts its chat."""
        if user.guest:
            recent = await db.query(
                "SELECT count(*) AS n FROM events WHERE type = 'TEST_FAILURE_CREATED' AND by_name = $1 AND at > $2",
                user.name, clock.now() - datetime.timedelta(hours=1),
            )  # fmt: skip
            if recent[0]["n"] >= GUEST_FAILURES_PER_HOUR:
                raise HTTPException(429, "Guests have created many test failures. Try again in an hour.")
        conversation_id = await create_test_failure(body)
        if not conversation_id:
            raise HTTPException(502, "The TMS did not return the new failure. Try again.")
        await db.query(
            """INSERT INTO events (tenant_id, ndr_id, type, detail, at, by_name)
               SELECT tenant_id, ndr_id, 'TEST_FAILURE_CREATED', '', $2, $3 FROM conversations WHERE id = $1""",
            conversation_id, clock.now(), user.name,
        )  # fmt: skip
        # With the real id, guests can play the customer in their own test chat and see what they type.
        return {"id": guest_ids.hide(conversation_id) if user.guest else conversation_id, "customer_id": conversation_id}

    return router
