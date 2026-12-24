"""The two test hooks from the brief. Turned on with EVAL_HOOKS=true."""

import asyncio

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.agent.agent import Agent
from app.tenants import Tenants
from app.tms.errors import TmsRejected, TmsUnavailable


class StartBody(BaseModel):
    awb: str = Field(min_length=1, max_length=64)
    tms_api_key: str = Field(min_length=1, max_length=256)


class MessageBody(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


def eval_routes(agent: Agent, tenants: Tenants) -> APIRouter:
    router = APIRouter(prefix="/api/eval/conversations")

    @router.post("")
    async def start(body: StartBody):
        client = tenants.connect(body.tms_api_key).client
        try:
            ndr, shipment = await asyncio.gather(client.get_ndr(body.awb), client.get_shipment(body.awb))
        except TmsRejected as error:
            if error.status in (401, 403):
                tenants.forget(body.tms_api_key)
                raise HTTPException(401, "The TMS did not accept this key")
            raise HTTPException(404 if error.status == 404 else 422, "The TMS did not accept this AWB")
        except TmsUnavailable:
            raise HTTPException(503, "The TMS is not responding, try again")

        if not ndr:
            raise HTTPException(404, "No NDR for this AWB")
        tenant_id = tenants.id_for(body.tms_api_key)
        if ndr.get("status") == "closed" and not await agent.has_conversation(tenant_id, ndr["ndr_id"]):
            raise HTTPException(409, "This NDR is already closed")
        await tenants.remember(body.tms_api_key)
        # The feed keeps the original address; the shipment has the current one.
        ndr = {**ndr, "address": shipment["address"]}
        # Test NDRs all share one phone number, so STOP covers one shipment here.
        conversation_id, messages = await agent.start(tenant_id, ndr, shipment, f"awb:{body.awb}")
        return {"conversation_id": conversation_id, "messages": _as_messages(messages)}

    @router.post("/{conversation_id}/messages")
    async def say(conversation_id: str, body: MessageBody):
        if not await agent.load(conversation_id):
            raise HTTPException(404, "Conversation not found")
        return {"messages": _as_messages(await agent.receive(conversation_id, body.text))}

    return router


def _as_messages(texts: list[str]) -> list[dict]:
    return [{"text": text} for text in texts]
