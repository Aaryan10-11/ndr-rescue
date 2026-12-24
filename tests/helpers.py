import asyncio
import copy
import json
from datetime import UTC, date, datetime, timedelta
from itertools import count

import httpx

from app.config import Config, read_config
from app.server.app import create_app

START = "2026-12-22T05:00:00Z"  # A Tuesday, 10:30 in India.


def make_config(database_url: str = "-", **changes) -> Config:
    settings = {
        "DATABASE_URL": database_url,
        "TMS_BASE_URL": "http://tms.test",
        "TMS_API_KEY": "key",
        "CONSOLE_PASSWORD": "desk-password",
        "APP_SECRET": "test-secret",
        "WEBHOOK_TOKEN": "hook-token",
        "JOBS_TOKEN": "job-token",
        "EVAL_HOOKS": "true",
        "VERCEL": "1",  # No timers: a test starts the jobs itself.
    }
    return read_config({**settings, **changes})


class FakeClock:
    """Sleeping moves time forward instantly, after letting work that is already due run first."""

    def __init__(self, now: str = START):
        self.time = datetime.fromisoformat(now)

    def now(self) -> datetime:
        return self.time

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(0)
        self.time += timedelta(seconds=seconds)


class FakeTms:
    """In-memory TMS copying the behaviour in docs/tms-findings.md, with faults on demand."""

    def __init__(self, ndrs: list[dict] = ()):
        # What goes wrong with the next requests: "http500", "http429", "garbled" or "lose-response".
        self.faults: list[str] = []
        # Loses the response to every nth write that succeeded, like the test TMS.
        self.lose_every_nth_write = 0
        self.requests: list[dict] = []
        self.timeline: list[tuple[str, str]] = []
        self.shipments: dict[str, dict] = {}
        self.ndrs: dict[str, dict] = {}
        self._writes = 0
        self._answers: dict[str, dict] = {}  # By idempotency key.
        self.http = httpx.AsyncClient(transport=httpx.MockTransport(self._respond))
        for ndr in ndrs:
            self.add(ndr)

    def add(self, ndr: dict) -> None:
        """Adds a failed delivery that can be looked up by AWB."""
        self.ndrs[ndr["awb"]] = ndr
        self.shipments[ndr["awb"]] = _new_shipment(ndr["awb"], ndr["address"])

    def writes(self, awb: str) -> list[str]:
        return [action for written_awb, action in self.timeline if written_awb == awb]

    def _respond(self, request: httpx.Request) -> httpx.Response:
        self.requests.append({"path": request.url.raw_path.decode(), "key": request.headers.get("idempotency-key")})
        fault = self.faults.pop(0) if self.faults else None
        if fault == "http500":
            return httpx.Response(500, json={"error": {"code": "INTERNAL", "message": "Upstream timeout"}})
        if fault == "http429":
            return httpx.Response(429, json={"error": {"code": "RATE_LIMITED"}}, headers={"retry-after": "34"})
        response = self._handle(request)
        if request.method == "POST" and self.lose_every_nth_write:
            self._writes += 1
            if self._writes % self.lose_every_nth_write == 0:
                fault = "lose-response"
        if fault == "lose-response":
            raise httpx.ReadError("socket closed")
        return httpx.Response(200, text='{"awb":') if fault == "garbled" else response

    def _handle(self, request: httpx.Request) -> httpx.Response:
        path, params = request.url.path, request.url.params
        if path == "/v1/ndr" and "awb" in params:
            ndr = self.ndrs.get(params["awb"])
            return httpx.Response(200, json={"data": [ndr] if ndr else [], "next_page": None})
        if path == "/v1/ndr":
            everything, end = list(self.ndrs.values()), int(params["page"]) * 50
            page = {"data": everything[end - 50 : end], "per_page": 50, "total": len(everything)}
            return httpx.Response(200, json=page)
        if path.startswith("/v1/pincodes/"):
            pincode = path.split("/")[3]
            valid = len(pincode) == 6 and pincode.isdigit() and pincode[0] != "0"
            return httpx.Response(200, json={"pincode": pincode, "valid": valid, "serviceable": pincode != "999999"})

        awb = path.split("/")[3]
        if request.method == "GET":
            if awb in self.shipments:
                return httpx.Response(200, json=self.shipments[awb])
            return httpx.Response(404, json={"error": {"code": "NOT_FOUND", "message": "No such shipment"}})
        return self._write(awb, path.split("/")[4], json.loads(request.content), request.headers["idempotency-key"])

    def _write(self, awb: str, action: str, body: dict, key: str) -> httpx.Response:
        if key in self._answers:
            return httpx.Response(200, json=self._answers[key])
        if "date" in body and date.fromisoformat(body["date"]).weekday() == 6:
            return httpx.Response(422, json={"error": {"code": "SUNDAY", "message": "No"}})
        if body.get("pincode") == "999999":
            return httpx.Response(422, json={"error": {"code": "NOT_SERVICEABLE", "message": "No"}})

        shipment = self.shipments.setdefault(awb, _new_shipment(awb, {"pincode": "400013"}))
        if action == "reattempt":
            shipment |= {"status": "REATTEMPT_SCHEDULED", "next_attempt": body}
        elif action == "rto":
            shipment |= {"status": "RTO_CONFIRMED", "next_attempt": None}
        elif action == "address":
            shipment["address"] = body
        elif action == "payment-mode":
            shipment["payment_mode"] = "PREPAID_PENDING"
        elif action == "opt-out":
            shipment["opted_out"] = True
        self.timeline.append((awb, action))
        self._answers[key] = copy.deepcopy(shipment)
        return httpx.Response(200, json=shipment)


def _new_shipment(awb: str, address: dict) -> dict:
    return {
        "awb": awb, "status": "NDR", "payment_mode": "COD", "next_attempt": None, "opted_out": False, "address": address,
    }  # fmt: skip


class FakeAi:
    """Answers every question with `meaning`, or with nothing, and remembers what it was asked."""

    def __init__(self, result=None):
        self.result = result
        self.asked: list[tuple[str, str]] = []

    async def interpret(self, message: str, question: str, today: str):
        self.asked.append((message, question))
        return self.result


class TestApp:
    """The real app with a fake TMS and a fake clock."""

    __test__ = False  # Not a test, although its name starts with Test.

    def __init__(self, config: Config, now: str = START, ai=None, tms: FakeTms | None = None):
        self.clock, self.tms, self.logs = FakeClock(now), tms or FakeTms(), []
        self.app = create_app(config, clock=self.clock, http=self.tms.http, ai=ai, log=self.logs.append)
        self.web = httpx.AsyncClient(transport=httpx.ASGITransport(self.app), base_url="https://app.test")
        parts = self.app.state.parts
        self.db, self.agent, self.jobs, self.tenants = parts.db, parts.agent, parts.jobs, parts.tenants

    async def start(self) -> None:
        self._lifespan = self.app.router.lifespan_context(self.app)
        await self._lifespan.__aenter__()

    async def stop(self) -> None:
        await self.web.aclose()
        await self._lifespan.__aexit__(None, None, None)

    def later(self, minutes: float) -> None:
        self.clock.time += timedelta(minutes=minutes)

    async def chat(self, ndr: dict) -> "Chat":
        """Starts a chat through the test hook."""
        self.tms.add(ndr)
        started = await self.web.post("/api/eval/conversations", json={"awb": ndr["awb"], "tms_api_key": "key"})
        started.raise_for_status()
        return Chat(self, ndr, started.json())

    async def conversation(self, conversation_id: str):
        return (await self.db.query("SELECT * FROM conversations WHERE id = $1", conversation_id))[0]

    async def events(self, ndr: dict) -> list[str]:
        rows = await self.db.query("SELECT type FROM events WHERE ndr_id = $1 ORDER BY id", ndr["ndr_id"])
        return [row["type"] for row in rows]


class Chat:
    def __init__(self, t: TestApp, ndr: dict, started: dict):
        self._t, self._awb = t, ndr["awb"]
        self.id = started["conversation_id"]
        self.opening = started["messages"][0]["text"] if started["messages"] else None

    async def say(self, text: str) -> str:
        response = await self._t.web.post(f"/api/eval/conversations/{self.id}/messages", json={"text": text})
        response.raise_for_status()
        return "\n".join(message["text"] for message in response.json()["messages"])

    def writes(self) -> list[str]:
        return self._t.tms.writes(self._awb)


_numbers = count(1)


def make_ndr(reason: str = "COD_NOT_READY", *, name="Asha Verma", language="en", city="Mumbai", brand="Plum",
             phone=None, attempted_at="2026-12-22T05:00:00.000Z") -> dict:  # fmt: skip
    n = next(_numbers)
    return {
        "ndr_id": f"NDR{n}", "awb": f"AWB{n}", "brand": brand, "reason_code": reason, "courier_remark": "",
        "attempt_no": 1, "attempted_at": attempted_at, "payment_mode": "COD", "cod_amount": 899,
        "customer": {"name": name, "phone": phone or f"90000{n:05}", "preferred_language": language},
        "address": {"line1": "Flat 1, Old Lane", "city": city, "pincode": "400013"},
        "items": [{"sku": "S1", "name": "Face Wash", "qty": 1}],
    }  # fmt: skip
