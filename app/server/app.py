"""Builds the whole app from its parts."""

import asyncio
import logging
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.agent.agent import Agent
from app.ai.claude import ClaudeInterpreter
from app.config import Config
from app.database import Database
from app.jobs import Jobs
from app.log import Log, print_log
from app.server.auth import Auth
from app.server.console_routes import TestFailure, console_routes
from app.server.eval_routes import eval_routes
from app.server.guest import GuestIds
from app.server.public_routes import Background, chat_routes, jobs_route, webhook_route
from app.server.safety import add_safety
from app.tenants import Tenants
from app.tms.client import TmsClient
from app.tms.clock import Clock

# The built web pages. `npm run build` creates them.
PAGES = Path(__file__).parents[2] / "pages"
# httpx logs full addresses, which contain shipment numbers.
logging.getLogger("httpx").setLevel(logging.WARNING)


@dataclass
class Parts:
    """The parts of a running app, so tests can look inside."""

    db: Database
    agent: Agent
    jobs: Jobs
    tenants: Tenants


def create_app(
    config: Config,
    *,
    clock: Clock | None = None,
    http: httpx.AsyncClient | None = None,
    ai: ClaudeInterpreter | None = None,
    log: Log = print_log,
) -> FastAPI:
    """Tests pass their own clock, TMS connection, AI and log."""
    clock = clock or Clock()
    http = http or httpx.AsyncClient()
    if config.anthropic_api_key and not ai:
        ai = ClaudeInterpreter(config.anthropic_api_key, config.usd_to_inr)

    def make_client(api_key: str) -> TmsClient:
        return TmsClient(http, config.tms_base_url, api_key, clock, log)

    db = Database(config.database_url)
    tenants = Tenants(db, make_client, config.app_secret)
    pilot = tenants.connect(config.tms_api_key)
    agent = Agent(db, clock, tenants.find, ai)
    jobs = Jobs(db, clock, agent, tenants, tenants.id_for(config.tms_api_key), config, log)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        """Runs once when the app starts, and after `yield` when it stops."""
        await db.open()
        await db.migrate()
        await tenants.restore()
        timers = []
        if not config.on_vercel:  # There, a scheduler calls /api/jobs/run instead.
            timers = [
                asyncio.create_task(jobs.repeat("poll", config.poll_minutes, jobs.poll)),
                asyncio.create_task(jobs.repeat("outreach", 1, jobs.outreach)),
                asyncio.create_task(jobs.repeat("finish-writes", 1, jobs.finish_writes)),
                asyncio.create_task(jobs.repeat("follow-up", 1, jobs.follow_up)),
            ]
        log({"started": True, "ai": bool(ai), "eval_hooks": config.eval_hooks})
        yield
        for timer in timers:
            timer.cancel()
        await asyncio.gather(*timers, return_exceptions=True)
        await http.aclose()
        await db.close()

    async def create_test_failure(wanted: TestFailure) -> str | None:
        created = await pilot.client.create_sandbox_ndr(**wanted.model_dump())
        ndr = await pilot.client.get_ndr(created["awb"])
        return await jobs.contact(ndr, "live") if ndr else None

    app = FastAPI(lifespan=lifespan, openapi_url=None)  # No public list of our routes.
    app.state.parts = Parts(db, agent, jobs, tenants)
    add_safety(app, log)

    @app.get("/healthz")
    async def health():
        await db.query("SELECT 1")
        return {"ok": True, "ai": bool(ai)}

    background = Background(config.on_vercel, log)
    auth = Auth(config.console_password, config.app_secret, clock, config.guest_access)
    guest_ids = GuestIds(config.app_secret)
    app.include_router(auth.routes())
    app.include_router(
        console_routes(
            db, clock, agent, auth.require_login, config.whatsapp_inr_per_message, create_test_failure,
            pilot.client.get_pincode, guest_ids,
        )  # fmt: skip
    )
    app.include_router(chat_routes(db, agent, guest_ids))
    if config.eval_hooks:
        app.include_router(eval_routes(agent, tenants))
    if config.webhook_token:
        app.include_router(webhook_route(config.webhook_token, jobs, background))
    if config.jobs_token:
        app.include_router(jobs_route(config.jobs_token, jobs, background))

    if PAGES.exists():

        @app.get("/chat/{conversation_id}")
        async def chat_page(conversation_id: str):
            return FileResponse(PAGES / "index.html")

        app.mount("/", StaticFiles(directory=PAGES, html=True))
    return app
