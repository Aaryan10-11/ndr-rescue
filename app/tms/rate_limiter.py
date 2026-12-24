from app.tms.clock import Clock


class RateLimiter:
    """
    At most `limit` calls start in any `window` seconds. Live chats go first:
    background work, such as polling, can never use the reserved calls.
    """

    def __init__(self, clock: Clock, limit: int = 30, window: float = 60, reserved_for_live: int = 10):
        if reserved_for_live >= limit:
            raise ValueError("reserved_for_live must be below limit")
        self._clock = clock
        self._limit = limit
        self._window = window
        self._reserved = reserved_for_live
        self._starts: list[float] = []  # When the recent calls started.
        self._blocked_until = 0.0
        self._live_waiting = 0

    async def acquire(self, priority: str = "live") -> None:
        """Returns when the call may start."""
        live = priority == "live"
        self._live_waiting += live
        try:
            while (wait := self._wait_time(live)) > 0:
                # Look again at least once a second: a 429 can make the wait longer.
                await self._clock.sleep(min(wait, 1))
            self._starts.append(self._now())
        finally:
            self._live_waiting -= live

    def pause_for(self, seconds: float) -> None:
        """The server sent a 429, so nothing may start until its wait is over."""
        self._blocked_until = max(self._blocked_until, self._now() + seconds)

    def _wait_time(self, live: bool) -> float:
        now = self._now()
        if now < self._blocked_until:
            return self._blocked_until - now
        if not live and self._live_waiting:
            return 0.1
        self._starts = [start for start in self._starts if start > now - self._window]
        allowed = self._limit if live else self._limit - self._reserved
        if len(self._starts) < allowed:
            return 0
        # Wait until enough old calls leave the window to drop below `allowed`.
        must_expire = self._starts[-allowed]
        return must_expire + self._window - now + 0.001

    def _now(self) -> float:
        return self._clock.now().timestamp()
