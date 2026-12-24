"""Everything the ops desk can do. Every route needs a login."""

import datetime
from collections.abc import Awaitable, Callable
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.agent.agent import Agent
from app.agent.dates import date_problem
from app.database import Database
from app.server.console_data import (
    Filters, Reason, get_conversation, get_metrics, list_conversations, list_options,
)  # fmt: skip
from app.tms.clock import Clock


class DeskMessage(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class Outcome(BaseModel):
    action: Literal["reattempt", "rto"]
    date: datetime.date | None = None
    slot: Literal["morning", "afternoon", "evening"] | None = None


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
) -> APIRouter:
    router = APIRouter(prefix="/api/console", dependencies=[Depends(require_login)])

    async def load(conversation_id: str) -> dict:
        conversation = await get_conversation(db, conversation_id)
        if not conversation:
            raise HTTPException(404, "Conversation not found")
        return conversation

    @router.get("/conversations")
    async def list_all(filters: Annotated[Filters, Query()]):
        return {**await list_conversations(db, filters), **await list_options(db)}

    @router.get("/metrics")
    async def metrics():
        return {**await get_metrics(db, whatsapp_inr_per_message), "can_create_test": True}

    @router.get("/conversations/{conversation_id}")
    async def show(conversation_id: str):
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/takeover")
    async def take_over(conversation_id: str):
        await agent.take_over(conversation_id)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/handback")
    async def hand_back(conversation_id: str):
        await agent.hand_back(conversation_id)
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/messages")
    async def send_message(conversation_id: str, body: DeskMessage):
        result = await agent.send_as_human(conversation_id, body.text)
        if result == "opted_out":
            raise HTTPException(409, "This customer opted out. They cannot be messaged.")
        if result == "not_taken_over":
            raise HTTPException(409, "Take over the chat first.")
        return await load(conversation_id)

    @router.post("/conversations/{conversation_id}/outcome")
    async def save_outcome(conversation_id: str, body: Outcome):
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

        result = await agent.save_as_human(conversation_id, command)
        problems = {
            "not_taken_over": "Take over the chat first.",
            "busy": "An earlier answer is still being saved. Try again in a minute.",
            "conflict": "This delivery already has a final outcome. Change it in the TMS to avoid a double booking.",
        }
        if result in problems:
            raise HTTPException(409, problems[result])
        if result.startswith("rejected: "):
            raise HTTPException(422, f"The TMS did not accept this ({result.removeprefix('rejected: ')}).")
        return await load(conversation_id)

    @router.post("/test-failures")
    async def add_test_failure(body: TestFailure):
        """Creates a failed delivery in the sandbox and starts its chat."""
        conversation_id = await create_test_failure(body)
        if not conversation_id:
            raise HTTPException(502, "The TMS did not return the new failure. Try again.")
        return {"id": conversation_id}

    return router
