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


async def test_the_desk_changes_the_address_and_the_payment_before_and_after_booking(open_desk):
    desk = await open_desk("ADDRESS_ISSUE")
    address = {"line1": "9, New Road", "city": "Mumbai", "pincode": "400021"}
    assert (await desk.post(f"{desk.path}/address", address)).status_code == 409
    await desk.post(f"{desk.path}/takeover")
    assert (await desk.post(f"{desk.path}/address", {**address, "pincode": "4000"})).status_code == 400
    assert (await desk.post(f"{desk.path}/address", {**address, "pincode": "999999"})).status_code == 422

    changed = (await desk.post(f"{desk.path}/address", address)).json()
    assert (changed["address"]["line1"], changed["address_changed"], changed["status"]) == ("9, New Road", True, "with_desk")
    await desk.post(f"{desk.path}/outcome", {"action": "reattempt", "date": "2026-12-24", "slot": "evening"})
    paid = (await desk.post(f"{desk.path}/prepaid")).json()
    assert (paid["prepaid"], paid["status"], paid["booked"]["slot"]) == (True, "rescued", "evening")
    assert (await desk.post(f"{desk.path}/prepaid")).status_code == 409
    assert desk.t.tms.writes(desk.ndr["awb"]) == ["address", "reattempt", "payment-mode"]
    # The agent still knows that this delivery is booked.
    await desk.post(f"{desk.path}/handback")
    assert "evening" in (await desk.t.agent.receive(desk.id, "ok"))[0]


async def test_nothing_can_change_after_a_return(open_desk):
    desk = await open_desk()
    await desk.post(f"{desk.path}/takeover")
    await desk.post(f"{desk.path}/outcome", {"action": "rto"})
    assert (await desk.post(f"{desk.path}/prepaid")).status_code == 409
    assert desk.t.tms.writes(desk.ndr["awb"]) == ["rto"]


async def test_a_change_after_booking_survives_an_outage_and_a_refusal_goes_to_the_desk(open_desk):
    desk = await open_desk()
    await desk.post(f"{desk.path}/takeover")
    await desk.post(f"{desk.path}/outcome", {"action": "reattempt", "date": "2026-12-24", "slot": "evening"})
    for pincode, status, reason in (("400021", "rescued", None), ("999999", "with_desk", "NOT_SERVICEABLE")):
        desk.t.tms.faults = ["http500"] * 6
        await desk.post(f"{desk.path}/address", {"line1": "9, New Road", "city": "Mumbai", "pincode": pincode})
        desk.t.tms.faults = []
        await desk.t.jobs.finish_writes()
        after = (await desk.get(desk.path)).json()
        assert (after["status"], after["outcome"]) == (status, "reattempt")
        assert (reason or "") in (after["needs_human"] or "")
        assert (await desk.t.conversation(desk.id))["state"]["status"] == "done"
    assert after["address"]["pincode"] == "400021"


async def test_the_audit_trail_says_who_did_what_and_notes_stay_internal(open_desk):
    desk = await open_desk()
    await desk.t.web.post("/api/login", json={"password": "desk-password", "name": "Fatima शेख"})
    await desk.post(f"{desk.path}/takeover")
    assert (await desk.post(f"{desk.path}/notes", {"text": "  "})).status_code == 400
    assert (await desk.post(f"{desk.path}/notes", {"text": "x" * 501})).status_code == 400
    await desk.post(f"{desk.path}/notes", {"text": "Called, will be home"})
    await desk.post(f"{desk.path}/messages", {"text": "Hello"})
    detail = (await desk.post(f"{desk.path}/outcome", {"action": "rto"})).json()
    assert detail["notes"][0]["text"] == "Called, will be home"
    who = {line["type"]: line["by_name"] for line in detail["timeline"]}
    for kind in ("HUMAN_TOOK_OVER", "NOTE_ADDED", "HUMAN_MESSAGE", "RTO_CONFIRMED"):
        assert who[kind] == "Fatima शेख", kind
    assert who["DELIVERY_FAILED"] == who["AGENT_MESSAGE"] == ""
    public = (await desk.t.web.get(f"/api/chat/{desk.id}")).text
    assert "Fatima" not in public and "Called" not in public


async def test_an_escalation_stops_the_agent_and_comes_first_until_it_ends(open_desk):
    desk = await open_desk()
    newer = make_ndr(name="Kavin Raj")
    desk.t.tms.add(newer)
    desk.t.later(minutes=5)
    await desk.t.jobs.contact(newer)
    assert (await desk.get("/conversations")).json()["rows"][0]["awb"] == newer["awb"]
    assert (await desk.get("/alerts")).json()["queue"] == 0

    assert (await desk.post(f"{desk.path}/escalate", {"reason": "my own words"})).status_code == 400
    assert (await desk.post(f"{desk.path}/escalate", {"reason": "Courier complaint"})).json()["status"] == "escalated"
    assert await desk.t.agent.receive(desk.id, "hello") == []
    assert (await desk.get("/conversations")).json()["rows"][0]["awb"] == desk.ndr["awb"]
    alerts = (await desk.get("/alerts")).json()
    assert (alerts["urgent"], alerts["queue"], alerts["rows"][0]["reason"]) == (1, 1, "Courier complaint")
    assert (await desk.get("/metrics")).json()["desk"] == 1
    assert (await desk.post(f"{desk.path}/escalate", {"reason": None})).json()["status"] == "with_desk"


async def test_the_desk_sets_the_language_the_agent_answers_in(open_desk):
    desk = await open_desk()
    changed = (await desk.post(f"{desk.path}/language", {"language": "hi"})).json()
    assert changed["language"] == "hi"
    assert all(any("ऀ" <= letter <= "ॿ" for letter in reply) for reply in changed["ready_replies"])
    assert (await desk.post(f"{desk.path}/language", {"language": "fr"})).status_code == 400


async def test_a_pincode_is_looked_up_once_and_an_outage_is_not_remembered(open_desk):
    desk = await open_desk()
    desk.t.tms.faults = ["http500"] * 6
    assert (await desk.get("/pincodes/400013")).json() == {"serviceable": "unknown"}
    desk.t.tms.faults = []
    for pincode, answer in (("400013", "yes"), ("400013", "yes"), ("999999", "no")):
        assert (await desk.get(f"/pincodes/{pincode}")).json() == {"serviceable": answer}
    looked_up = [request["path"] for request in desk.t.tms.requests if "pincodes/400013" in request["path"]]
    assert len(looked_up) == 7
    assert (await desk.get("/pincodes/12")).status_code == 400
