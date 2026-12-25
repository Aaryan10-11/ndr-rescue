"""Work that no customer message starts: finding failures, first messages, reminders and finishing writes."""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta

from app.agent.agent import Agent
from app.agent.dates import india_hour
from app.config import Config
from app.database import Database
from app.log import Log, log_failure
from app.tenants import Tenants
from app.tms.clock import Clock
from app.tms.errors import TmsRejected

# The scheduler that calls us on Vercel waits 30 seconds, and the TMS allows 20 background calls a minute.
PAGES_PER_RUN = 8
CHATS_PER_RUN = 10

# Our message was the last one, and the chat still needs an answer.
QUIET = """outcome IS NULL AND removed_at IS NULL AND handled_by = 'agent' AND needs_human IS NULL AND last_message_by <> 'customer'
           AND state->>'status' IN ('open', 'confirming')"""


class Jobs:
    def __init__(
        self, db: Database, clock: Clock, agent: Agent, tenants: Tenants, pilot_id: str, config: Config, log: Log
    ):
        self._db = db
        self._clock = clock
        self._agent = agent
        self._tenants = tenants
        self._pilot_id = pilot_id
        self._config = config
        self._log = log
        self._reaching_out = asyncio.Lock()

    async def run_all(self) -> None:
        """Every job once, for a host without timers. One failing job does not stop the others."""

        async def find_and_contact():
            await self._safely("poll", lambda: self.poll(PAGES_PER_RUN))
            await self._safely("outreach", lambda: self.outreach(CHATS_PER_RUN))

        await asyncio.gather(
            self._safely("finish-writes", self.finish_writes),
            self._safely("follow-up", self.follow_up),
            find_and_contact(),
        )

    async def repeat(self, name: str, minutes: float, job: Callable[[], Awaitable]) -> None:
        """Runs a job again and again, never twice at once, until it is cancelled."""
        while True:
            await self._safely(name, job)
            await asyncio.sleep(minutes * 60)

    async def _safely(self, name: str, job: Callable[[], Awaitable]) -> None:
        """A failure is logged, and the next run still happens."""
        try:
            await job()
        except Exception as error:
            log_failure(self._log, error, job=name)

    async def poll(self, max_pages: int | None = None) -> int:
        """
        Saves the failures in the feed and returns how many are new. The webhook drops events, so this
        is what finds them all. The newest pages come first, so a limited run still sees the new ones.
        """
        client = (await self._tenants.find(self._pilot_id)).client
        added = pages = 0
        async for page in client.list_ndrs():
            for ndr in page:
                added += await self._agent.save_ndr(self._pilot_id, ndr)
            pages += 1
            if pages == max_pages:
                break
        return added

    async def outreach(self, max_chats: int | None = None) -> int:
        """Writes to customers we have not contacted, newest failure first. Returns how many we looked at."""
        if self._reaching_out.locked():
            return 0  # Already running, and it takes the newest failure first too.
        async with self._reaching_out:
            done = 0
            while done != max_chats and self._is_daytime():
                recent = await self._db.query(
                    "SELECT count(*) AS n FROM conversations WHERE tenant_id = $1 AND created_at > $2",
                    self._pilot_id, self._ago(60),
                )  # fmt: skip
                if recent[0]["n"] >= self._config.outreach_per_hour:
                    break
                rows = await self._db.query(
                    """SELECT n.event FROM ndrs n LEFT JOIN conversations c USING (tenant_id, ndr_id)
                       WHERE n.tenant_id = $1 AND c.id IS NULL AND NOT n.skipped AND n.attempted_at > $2
                       ORDER BY n.attempted_at DESC LIMIT 1""",
                    self._pilot_id, self._ago(self._config.outreach_max_age_hours * 60),
                )  # fmt: skip
                if not rows:
                    break
                await self.contact(rows[0]["event"])
                done += 1
            return done

    async def contact(self, ndr: dict, priority: str = "background") -> str | None:
        """
        Sends the first message and returns the conversation id. Checks the shipment first: the customer
        may have opted out, or the desk may have fixed it already. Then it returns None.
        """
        await self._agent.save_ndr(self._pilot_id, ndr)
        client = (await self._tenants.find(self._pilot_id)).client
        try:
            shipment = await client.get_shipment(ndr["awb"], priority)
        except TmsRejected:
            shipment = None  # An outage raises TmsUnavailable instead, and the next run tries again.

        if shipment and not shipment["next_attempt"] and not shipment["status"].startswith(("RTO", "DELIVERED")):
            by_phone = self._config.opt_out_by == "phone"
            scope = f"phone:{ndr['customer']['phone']}" if by_phone else f"awb:{ndr['awb']}"
            conversation_id, _ = await self._agent.start(self._pilot_id, ndr, shipment, scope)
            return conversation_id

        await self._db.query(
            "UPDATE ndrs SET skipped = TRUE WHERE tenant_id = $1 AND ndr_id = $2", self._pilot_id, ndr["ndr_id"]
        )
        return None

    async def on_webhook(self, awb: str) -> None:
        """A webhook only tells us where to look. The facts always come from the TMS itself."""
        client = (await self._tenants.find(self._pilot_id)).client
        ndr = await client.get_ndr(awb)
        if ndr and ndr.get("status") != "closed":
            await self._agent.save_ndr(self._pilot_id, ndr)
            await self.outreach(max_chats=1)  # Still under the hourly cap.

    async def finish_writes(self) -> None:
        """Finishes TMS writes that an outage or a restart interrupted."""
        rows = await self._db.query("SELECT id, tenant_id FROM conversations WHERE state->>'status' = 'saving'")
        await self._tenants.restore()  # Keys that another copy of the app received.
        connected = self._tenants.ids()
        for row in rows:
            if row["tenant_id"] in connected:
                await self._agent.finish_saving(row["id"])
        for tenant_id in connected:
            await (await self._tenants.find(tenant_id)).write_back.resume_pending()

    async def follow_up(self) -> None:
        """One reminder, then a person."""
        late = await self._db.query(
            f"SELECT id FROM conversations WHERE {QUIET} AND reminded_at IS NOT NULL AND last_message_at < $1",
            self._ago(self._config.desk_minutes),
        )
        for row in late:
            await self._agent.give_to_desk(row["id"], "No reply after one reminder")

        if not self._is_daytime():
            return
        due = await self._db.query(
            f"SELECT id FROM conversations WHERE {QUIET} AND reminded_at IS NULL AND last_message_at < $1",
            self._ago(self._config.reminder_minutes),
        )
        for row in due:
            await self._agent.remind(row["id"])

    def _is_daytime(self) -> bool:
        """We only start messages between 9:00 and 21:00 in India. Replies are sent at any time."""
        return 9 <= india_hour(self._clock.now()) < 21

    def _ago(self, minutes: float) -> datetime:
        return self._clock.now() - timedelta(minutes=minutes)
