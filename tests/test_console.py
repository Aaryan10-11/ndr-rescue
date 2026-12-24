import pytest

from tests.helpers import TestApp, make_ndr


class Desk:
    """A running app with one chat, and someone logged in to the console."""

    def __init__(self, t: TestApp, ndr: dict, conversation_id: str):
        self.t, self.ndr, self.id = t, ndr, conversation_id
        self.path = f"/conversations/{conversation_id}"

    async def get(self, path: str):
        return await self.t.web.get(f"/api/console{path}")

    async def post(self, path: str, body: dict | None = None):
        return await self.t.web.post(f"/api/console{path}", json=body)


@pytest.fixture
def open_desk(t):
    async def open_desk(reason: str = "COD_NOT_READY") -> Desk:
        ndr = make_ndr(reason)
        t.tms.add(ndr)
        conversation_id = await t.jobs.contact(ndr)
        assert (await t.web.post("/api/login", json={"password": "desk-password"})).status_code == 200
        return Desk(t, ndr, conversation_id)

    return open_desk


async def test_the_console_needs_the_password_and_the_cookie_cannot_be_forged(t):
    for url in ("/api/console/conversations", "/api/console/conversations/x", "/api/console/metrics"):
        assert (await t.web.get(url)).status_code == 401
        for cookie in ("9999999999999.forged", "9999999999999", "x", "."):
            assert (await t.web.get(url, headers={"cookie": f"ndr_console={cookie}"})).status_code == 401
    for _ in range(10):
        assert (await t.web.post("/api/login", json={"password": "guess"})).status_code == 401
    assert (await t.web.post("/api/login", json={"password": "desk-password"})).status_code == 429


async def test_a_login_ends_after_12_hours_or_a_logout(open_desk):
    desk = await open_desk()
    assert (await desk.get("/metrics")).status_code == 200
    desk.t.later(minutes=12 * 60 + 1)
    assert (await desk.get("/metrics")).status_code == 401
    await desk.t.web.post("/api/login", json={"password": "desk-password"})
    assert (await desk.get("/metrics")).status_code == 200
    await desk.t.web.post("/api/logout")
    assert (await desk.get("/metrics")).status_code == 401


async def test_lists_and_filters_conversations(open_desk):
    desk = await open_desk()
    other = make_ndr("ADDRESS_ISSUE", brand="Boat", language="ta", city="Chennai", name="Kavin Raj")
    desk.t.tms.add(other)
    await desk.t.jobs.contact(other)

    async def awbs(query: str) -> list[str]:
        return [row["awb"] for row in (await desk.get(f"/conversations{query}")).json()["rows"]]

    assert len(await awbs("")) == 2
    for query in (
        "?reason=ADDRESS_ISSUE", "?brand=Boat", "?language=ta", "?search=kavin", f"?search={other['awb'].lower()}",
        "?reason=ADDRESS_ISSUE&status=waiting",
    ):  # fmt: skip
        assert await awbs(query) == [other["awb"]], query
    assert await awbs("?status=rescued") == []
    assert await awbs("?search=%25") == []
    assert (await desk.get("/conversations?status=nonsense")).status_code == 400


async def test_the_detail_has_the_whole_timeline_and_a_masked_phone_number(open_desk):
    desk = await open_desk("CUSTOMER_REFUSED")
    await desk.t.agent.receive(desk.id, "cancel it")
    await desk.t.agent.receive(desk.id, "yes")
    response = await desk.get(desk.path)
    kinds = {line["type"] for line in response.json()["timeline"]}
    assert kinds >= {"DELIVERY_FAILED", "AGENT_MESSAGE", "CUSTOMER_MESSAGE", "RTO_CONFIRMED"}
    assert response.json()["status"] == "returned"
    assert desk.ndr["customer"]["phone"] not in response.text


async def test_a_person_takes_over_writes_books_once_and_the_agent_stays_silent(open_desk):
    desk = await open_desk()
    messages, outcome = f"{desk.path}/messages", f"{desk.path}/outcome"
    assert (await desk.post(messages, {"text": "Hello"})).status_code == 409
    assert (await desk.post(outcome, {"action": "rto"})).status_code == 409
    assert (await desk.post(f"{desk.path}/takeover")).json()["status"] == "with_desk"
    assert await desk.t.agent.receive(desk.id, "cancel it") == []
    sent = (await desk.post(messages, {"text": "Hello from the desk"})).json()["messages"][-1]
    assert (sent["author"], sent["text"]) == ("human", "Hello from the desk")

    too_late = {"action": "reattempt", "date": "2030-01-01", "slot": "morning"}
    for body in (too_late, {"action": "reattempt"}, {"action": "reattempt", "date": "2026-13-45", "slot": "morning"}):
        assert (await desk.post(outcome, body)).status_code == 400
    desk.t.tms.faults = ["lose-response"]
    booked = await desk.post(outcome, {"action": "reattempt", "date": "2026-12-24", "slot": "evening"})
    assert (booked.status_code, booked.json()["status"]) == (200, "rescued")
    assert (await desk.post(outcome, {"action": "rto"})).status_code == 409
    assert desk.t.tms.writes(desk.ndr["awb"]) == ["reattempt"]


async def test_a_desk_booking_made_during_an_outage_is_finished_later_without_a_message(open_desk):
    desk = await open_desk()
    await desk.post(f"{desk.path}/takeover")
    desk.t.tms.faults = ["http500"] * 20
    assert (await desk.post(f"{desk.path}/outcome", {"action": "rto"})).status_code == 200
    desk.t.tms.faults = []
    before = (await desk.get(desk.path)).json()
    await desk.t.jobs.finish_writes()
    after = (await desk.get(desk.path)).json()
    assert after["outcome"] == "rto"
    assert after["messages"] == before["messages"]


async def test_the_desk_cannot_message_someone_who_opted_out(open_desk):
    desk = await open_desk()
    await desk.post(f"{desk.path}/takeover")
    await desk.t.agent.receive(desk.id, "STOP")
    assert (await desk.post(f"{desk.path}/messages", {"text": "Hello"})).status_code == 409


async def test_metrics_add_up(open_desk):
    desk = await open_desk("CUSTOMER_REFUSED")
    t, second, third = desk.t, make_ndr(), make_ndr()
    for ndr in (second, third):
        t.tms.add(ndr)
    booked = await t.jobs.contact(second)
    await t.jobs.contact(third)
    await t.agent.receive(desk.id, "cancel it")
    await t.agent.receive(desk.id, "yes")
    await desk.post(f"/conversations/{booked}/takeover")
    t.later(minutes=30)
    outcome = {"action": "reattempt", "date": "2026-12-24", "slot": "evening"}
    await desk.post(f"/conversations/{booked}/outcome", outcome)
    metrics = (await desk.get("/metrics")).json()
    expected = {"failures": 3, "contacted": 3, "resolved": 2, "rescued": 1, "returned": 1, "opted_out": 0, "desk": 0}
    assert {name: metrics[name] for name in expected} == expected
    assert metrics["chat_seconds"] == pytest.approx(900, abs=1)
    # Three messages in the first chat, one in each of the others.
    assert metrics["cost_per_rescue"] == pytest.approx(5 * 0.115)


async def test_the_customer_chat_shows_no_internal_data_and_ignores_a_resent_message(open_desk):
    desk = await open_desk()
    message = {"text": "hello", "client_id": "m1"}
    first = await desk.t.web.post(f"/api/chat/{desk.id}/messages", json=message)
    again = await desk.t.web.post(f"/api/chat/{desk.id}/messages", json=message)
    assert first.json() == again.json()
    assert set(first.json()) == {"brand", "messages"}
    assert desk.ndr["customer"]["phone"] not in first.text
    assert first.headers["referrer-policy"] == "no-referrer"
    assert (await desk.t.web.get("/api/chat/nope")).status_code == 404
