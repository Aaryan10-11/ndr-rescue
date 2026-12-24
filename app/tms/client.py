import asyncio
import json
import math
import random
from collections.abc import AsyncIterator, Callable
from urllib.parse import quote

import httpx

from app.tms.clock import Clock
from app.tms.errors import TmsRejected, TmsUnavailable
from app.tms.rate_limiter import RateLimiter

MAX_ATTEMPTS = 6
TIMEOUT_SECONDS = 10


class TmsClient:
    """All calls to the TMS go through here: rate limit, retries and errors are handled in one place."""

    def __init__(
        self,
        http: httpx.AsyncClient,
        base_url: str,
        api_key: str,
        clock: Clock,
        log: Callable[[dict], None] = lambda entry: None,
        max_attempts: int = MAX_ATTEMPTS,
    ):
        self._http = http
        self._base_url = base_url.removesuffix("/")
        self._api_key = api_key
        self._clock = clock
        self._log = log  # Receives method, route and status only. Never bodies, keys or AWBs.
        self._max_attempts = max_attempts
        self._limiter = RateLimiter(clock)

    async def list_ndrs(self, status: str = "open") -> AsyncIterator[list[dict]]:
        """
        Reads every page: the first to learn how many there are, then from the last one back to the first. The TMS
        adds new failures at the end, so they come early. Going back also misses nothing when a failure closes and
        the rest move up a place. Events can repeat, so callers must upsert.
        """

        async def read(page: int) -> dict:
            path = f"/v1/ndr?status={status}&page={page}&per_page=50"
            return await self._request("GET", path, route="/v1/ndr", priority="background")

        first = await read(1)
        yield first["data"]
        last = math.ceil(first["total"] / first["per_page"])
        if last > 1:
            for page in range(last, 0, -1):
                yield (await read(page))["data"]

    async def get_ndr(self, awb: str) -> dict | None:
        result = await self._request("GET", f"/v1/ndr?awb={_quote(awb)}", route="/v1/ndr?awb")
        return result["data"][0] if result["data"] else None

    async def get_shipment(self, awb: str, priority: str = "live") -> dict:
        return await self._request("GET", f"/v1/shipments/{_quote(awb)}", route="/v1/shipments/:awb", priority=priority)

    async def get_pincode(self, pincode: str) -> dict:
        return await self._request("GET", f"/v1/pincodes/{_quote(pincode)}", route="/v1/pincodes/:pincode")

    async def create_sandbox_ndr(self, reason_code: str, language: str, customer_name: str) -> dict:
        """Sandbox only: makes a failed delivery to try the agent with."""
        body = {"reason_code": reason_code, "language": language, "customer_name": customer_name}
        return await self._request("POST", "/v1/sandbox/ndr", route="/v1/sandbox/ndr", body=body)

    async def write(self, awb: str, action: str, payload: dict, idempotency_key: str) -> dict:
        """The key is required: without it, a retry could book a delivery twice."""
        return await self._request(
            "POST",
            f"/v1/shipments/{_quote(awb)}/{action}",
            route=f"/v1/shipments/:awb/{action}",
            body=payload,
            idempotency_key=idempotency_key,
        )

    async def _request(
        self,
        method: str,
        path: str,
        *,
        route: str,
        body: dict | None = None,
        idempotency_key: str | None = None,
        priority: str = "live",
    ) -> dict:
        headers = {"authorization": f"Bearer {self._api_key}"}
        if idempotency_key:
            headers["idempotency-key"] = idempotency_key

        problem = ""
        for attempt in range(1, self._max_attempts + 1):
            await self._limiter.acquire(priority)
            started = self._clock.now()
            response = None
            try:
                async with asyncio.timeout(TIMEOUT_SECONDS):
                    response = await self._http.request(method, self._base_url + path, headers=headers, json=body)
                result = str(response.status_code)
            except (httpx.HTTPError, TimeoutError) as error:
                result = type(error).__name__
            ms = round((self._clock.now() - started).total_seconds() * 1000)
            self._log({"method": method, "route": route, "attempt": attempt, "result": result, "ms": ms})

            if response is None:
                problem = result
            else:
                status, data = response.status_code, _parse_json(response)
                if 200 <= status < 300 and data is not None:
                    return data
                if status == 429:
                    self._limiter.pause_for(_retry_after(response))
                    problem = "HTTP 429"
                    continue  # The limiter does the waiting.
                if 400 <= status < 500:
                    error = (data or {}).get("error") or {}
                    raise TmsRejected(status, error.get("code", "UNKNOWN"), error.get("message", "No details"))
                problem = f"HTTP {status}" if data is not None else f"HTTP {status} with an unreadable body"

            if attempt < self._max_attempts:
                await self._back_off(attempt)
        raise TmsUnavailable(self._max_attempts, problem)

    async def _back_off(self, attempt: int) -> None:
        """0.5s, 1s, 2s... up to 8s, randomised so clients do not all retry together."""
        longest = min(0.5 * 2 ** (attempt - 1), 8)
        await self._clock.sleep(random.uniform(longest / 2, longest))


def _quote(text: str) -> str:
    return quote(text, safe="")


def _parse_json(response: httpx.Response) -> dict | None:
    """None when the body is not a JSON object, for example when it was cut off."""
    try:
        data = json.loads(response.content)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _retry_after(response: httpx.Response) -> float:
    try:
        seconds = float(response.headers.get("retry-after", ""))
    except ValueError:
        return 5
    return seconds if 0 < seconds < math.inf else 5
