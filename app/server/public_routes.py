"""Routes without a login: the customer's chat, the TMS webhook and the scheduler's call."""

import asyncio
import hmac
from collections.abc import Coroutine
from typing import Any

import regex
from fastapi import APIRouter, Body, Header, HTTPException
from pydantic import BaseModel, Field

from app.agent.agent import Agent
from app.database import Database
from app.jobs import Jobs
from app.log import Log, log_failure
from app.server.console_data import get_messages
from app.server.guest import GuestIds, get_known_addresses, hide_in_messages

# cron-job.org stops waiting after 30 seconds.
JOBS_WAIT_SECONDS, WEBHOOK_WAIT_SECONDS = 25, 10


class CustomerMessage(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    # Makes a resend after a lost connection harmless.
    client_id: str = Field(min_length=1, max_length=64)


def chat_routes(db: Database, agent: Agent, guest_ids: GuestIds) -> APIRouter:
    """
    The customer's side of the chat. The unguessable id in the link is the only access they need.
    A link from a console guest holds an encrypted id. It opens the same chat with the private details hidden.
    """
    router = APIRouter(prefix="/api/chat")

    async def load(conversation_id: str):
        conversation = await agent.load(guest_ids.open(conversation_id) or conversation_id)
        if not conversation:
            raise HTTPException(404, "This chat link is not valid")
        return conversation

    @router.get("/{conversation_id}")
    async def show(conversation_id: str):
        conversation = await load(conversation_id)
        messages = await get_messages(db, conversation.id)
        if guest_ids.open(conversation_id):
            messages = hide_in_messages(messages, (await get_known_addresses(db, [conversation.id]))[conversation.id])
        for message in messages:
            del message["by_name"]  # Customers do not see the names of the staff.
            if message["author"] != "customer":
                message["author"] = "company"
        return {"brand": conversation.event["brand"], "messages": messages}

    @router.post("/{conversation_id}/messages")
    async def say(conversation_id: str, body: CustomerMessage):
        conversation = await load(conversation_id)
        await agent.receive(conversation.id, body.text, body.client_id)
        return await show(conversation_id)

    return router


def webhook_route(token: str, jobs: Jobs, background: "Background") -> APIRouter:
    router = APIRouter()

    @router.post("/api/webhooks/tms/{sent_token}", status_code=202)
    async def tms_webhook(sent_token: str, body: Any = Body(None)):
        if not _same(sent_token, token):
            raise HTTPException(404, "Not found")
        awb = find_awb(body)
        if awb:  # If this fails, the next poll finds the same event.
            await background.run("webhook", jobs.on_webhook(awb), WEBHOOK_WAIT_SECONDS)
        return {"ok": True}

    return router


def jobs_route(token: str, jobs: Jobs, background: "Background") -> APIRouter:
    router = APIRouter()

    @router.post("/api/jobs/run", status_code=202)
    async def run_jobs(authorization: str = Header("")):
        if not _same(authorization, f"Bearer {token}"):
            raise HTTPException(401, "Wrong token")
        await background.run("scheduled", jobs.run_all(), JOBS_WAIT_SECONDS)
        return {"ok": True}

    return router


class Background:
    """
    Work that goes on after the answer. Vercel freezes the app once it has answered, so there we wait for
    the work first, up to a limit. Work that is cut off is safe: every job continues where it stopped.
    """

    def __init__(self, on_vercel: bool, log: Log):
        self._on_vercel = on_vercel
        self._log = log
        self._tasks: set[asyncio.Task] = set()  # Python drops a task that nobody holds on to.

    async def run(self, name: str, work: Coroutine, wait_seconds: float) -> None:
        task = asyncio.create_task(self._safely(name, work))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        if self._on_vercel:
            await asyncio.wait({task}, timeout=wait_seconds)

    async def _safely(self, name: str, work: Coroutine) -> None:
        try:
            await work
        except Exception as error:
            log_failure(self._log, error, job=name)


def find_awb(body: Any, depth: int = 0) -> str | None:
    """The webhook format is not documented, so we only look for an AWB and read the rest from the TMS."""
    if depth > 3 or not isinstance(body, dict | list):
        return None
    if isinstance(body, dict):
        awb = body.get("awb")
        if isinstance(awb, str) and regex.fullmatch(r"[A-Za-z0-9_-]{4,64}", awb):
            return awb
        body = list(body.values())
    for value in body:
        found = find_awb(value, depth + 1)
        if found:
            return found
    return None


def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())
