import asyncio
from datetime import UTC, datetime


class Clock:
    """Time is passed in, so tests can use a fake clock and run instantly."""

    def now(self) -> datetime:
        return datetime.now(UTC)

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
