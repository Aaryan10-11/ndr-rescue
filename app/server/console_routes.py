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
from app.tms.clock import Clock
from app.tms.errors import TmsRejected, TmsUnavailable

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
) -> APIRouter:
    router = APIRouter(prefix="/api/console", dependencies=[Depends(require_login)])
    # The name the person typed at login. It goes into the audit trail.
    Person = Annotated[str, Depends(require_login)]
    pincodes: dict[str, str] = {}  # Pincodes we already looked up, to save TMS requests.

    async def load(conversation_id: str) -> dict:
        conversation = await get_conversation(db, conversation_id)
        if not conversation:
            raise HTTPException(404, "Conversation not found")
        return conversation

    async def save(conversation_id: str, command: dict, by: str) -> dict:
        """Makes one change in the TMS and turns a refusal into a clear message."""
        result = await agent.save_as_human(conversation_id, command, by)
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
        return await load(conversation_id)

    @router.get("/alerts")
    async def alerts(person: Person):
        return {"person": person, **await get_alerts(db)}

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
    async def list_all(filters: Annotated[Filters, Query()]):
        return {**await list_conversations(db, filters), **await list_options(db)}

    @router.get("/metrics")
    async def metrics():
        return await get_metrics(db, whatsapp_inr_per_message)

    @router.get("/conversations/{conversation_id}")
    async def show(conversation_id: str):
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/takeover")
    async def take_over(conversation_id: str, person: Person):
        await agent.take_over(conversation_id, person)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/handback")
    async def hand_back(conversation_id: str, person: Person):
        await agent.hand_back(conversation_id, person)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/escalate")
    async def escalate(conversation_id: str, body: Escalation, person: Person):
        await agent.escalate(conversation_id, body.reason, person)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/language")
    async def set_language(conversation_id: str, body: Language, person: Person):
        await agent.set_language(conversation_id, body.language, person)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/notes")
    async def add_note(conversation_id: str, body: Note, person: Person):
        await load(conversation_id)  # 404 when it does not exist.
        await db.query(
            "INSERT INTO notes (conversation_id, by_name, text, at) VALUES ($1, $2, $3, $4)",
            conversation_id, person, body.text, clock.now(),
        )  # fmt: skip
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/address")
    async def change_address(conversation_id: str, body: Address, person: Person):
        address = {part: value for part, value in body.model_dump().items() if value}
        return await save(conversation_id, {"action": "address", "payload": address}, person)

    @router.post("/conversations/{conversation_id}/prepaid")
    async def switch_to_prepaid(conversation_id: str, person: Person):
        if (await load(conversation_id))["prepaid"]:
            raise HTTPException(409, "This order is already prepaid.")
        return await save(conversation_id, {"action": "payment-mode", "payload": {"mode": "prepaid"}}, person)

    @router.post("/conversations/{conversation_id}/messages")
    async def send_message(conversation_id: str, body: DeskMessage, person: Person):
        result = await agent.send_as_human(conversation_id, body.text, person)
        if result == "opted_out":
            raise HTTPException(409, "This customer opted out. They cannot be messaged.")
        if result == "not_taken_over":
            raise HTTPException(409, "Take over the chat first.")
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/outcome")
    async def save_outcome(conversation_id: str, body: Outcome, person: Person):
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

        return await save(conversation_id, command, person)

    @router.post("/test-failures")
    async def add_test_failure(body: TestFailure):
        """Creates a failed delivery in the sandbox and starts its chat."""
        conversation_id = await create_test_failure(body)
        if not conversation_id:
            raise HTTPException(502, "The TMS did not return the new failure. Try again.")
        return {"id": conversation_id}

    return router
