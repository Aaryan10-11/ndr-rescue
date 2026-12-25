import asyncio

import pytest

from app.ai.claude import AiResult
from tests.helpers import FakeAi, make_ndr

NO_REPLY = "CUSTOMER_NOT_REACHABLE"

# ---------------------------------------------------------------- booking


async def test_nothing_is_written_until_the_customer_confirms(t):
    c = await t.chat(make_ndr(NO_REPLY))
    await c.say("tomorrow evening please")
    assert c.writes() == []
    assert "evening" in await c.say("yes")
    assert c.writes() == ["reattempt"]


async def test_a_lost_response_books_once_and_the_customer_sees_a_normal_reply(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    await c.say("tomorrow evening please")
    t.tms.faults = ["lose-response", "http500", "lose-response"]
    assert "evening" in await c.say("yes")
    assert c.writes() == ["reattempt"]
    assert await t.events(ndr) == ["DELIVERY_FAILED", "REATTEMPT_SCHEDULED"]


async def test_three_yes_messages_at_the_same_moment_book_once(t):
    c = await t.chat(make_ndr(NO_REPLY))
    await c.say("tomorrow evening please")
    await asyncio.gather(c.say("yes"), c.say("yes"), c.say("ok"))
    assert c.writes() == ["reattempt"]


async def test_a_change_after_booking_goes_to_the_desk_instead_of_booking_twice(t):
    c = await t.chat(make_ndr(NO_REPLY))
    for text in ("tomorrow evening", "yes", "sorry, make it Friday morning", "yes"):
        await c.say(text)
    assert c.writes() == ["reattempt"]
    assert "change" in (await t.conversation(c.id))["needs_human"]


async def test_a_tms_outage_is_explained_then_finished_once_when_the_tms_is_back(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    await c.say("tomorrow evening")
    t.tms.faults = ["lose-response"] * 6
    await c.say("yes")
    assert (await t.conversation(c.id))["outcome"] is None
    assert "evening" in (await t.agent.finish_saving(c.id))[0]
    assert await t.agent.finish_saving(c.id) == []
    assert c.writes() == ["reattempt"]
    assert await t.events(ndr) == ["DELIVERY_FAILED", "TMS_WRITE_DELAYED", "REATTEMPT_SCHEDULED"]


async def test_sunday_is_never_booked_the_next_day_is_offered_and_confirmed(make_app):
    friday = await make_app(now="2026-12-25T05:00:00Z")
    ndr = make_ndr("FUTURE_DELIVERY_REQUESTED")
    c = await friday.chat(ndr)
    assert "sunday" in (await c.say("sunday morning")).lower()
    assert c.writes() == []
    await c.say("yes")
    assert friday.tms.shipments[ndr["awb"]]["next_attempt"] == {"date": "2026-12-28", "slot": "morning"}


async def test_changing_your_mind_before_confirming_books_only_the_last_choice(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    for text in ("kal subah", "nahi, parso shaam", "haan"):
        await c.say(text)
    assert t.tms.shipments[ndr["awb"]]["next_attempt"] == {"date": "2026-12-24", "slot": "evening"}


# ---------------------------------------------------------------- address


async def test_address_pieces_are_collected_checked_and_then_a_slot_is_booked(t):
    ndr = make_ndr("ADDRESS_ISSUE")
    c = await t.chat(ndr)
    for text in ("address galat hai", "B-17, Green Park Extension", "near SBI ATM"):
        await c.say(text)
    assert "11001" in await c.say("11001")
    await c.say("110016")
    assert c.writes() == []
    await c.say("haan")
    address = t.tms.shipments[ndr["awb"]]["address"]
    assert (address["line1"], address["landmark"], address["pincode"]) == (
        "B-17, Green Park Extension", "SBI ATM", "110016",
    )  # fmt: skip
    await c.say("kal shaam")
    await c.say("haan")
    assert c.writes() == ["address", "reattempt"]


async def test_a_yes_that_repeats_the_same_time_is_enough(t):
    c = await t.chat(make_ndr("ADDRESS_ISSUE"))
    await c.say("Flat 302, Shanti Apartments, near SBI ATM, 400021")
    await c.say("tomorrow evening")
    await c.say("yes, tomorrow evening")
    assert c.writes() == ["address", "reattempt"]


async def test_an_unserved_pincode_is_never_written(t):
    c = await t.chat(make_ndr("ADDRESS_ISSUE"))
    assert "999999" in await c.say("It is Flat 9, Lake View, near City Mall, pincode 999999")
    assert c.writes() == []


# ---------------------------------------------------------------- STOP


async def test_stop_gets_one_confirmation_then_silence_in_every_direction(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    assert await c.say("STOP") != ""
    assert await c.say("why did you message me") == ""
    assert await t.agent.remind(c.id) == []
    await t.agent.take_over(c.id)
    assert await t.agent.send_as_human(c.id, "hello") == "opted_out"
    assert t.tms.shipments[ndr["awb"]]["opted_out"]


async def test_stop_works_while_the_tms_is_down_and_during_a_takeover(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    await t.agent.take_over(c.id)
    t.tms.faults = ["http500"] * 6
    assert await c.say("stop messaging me") != ""
    assert await c.say("hello") == ""
    await t.jobs.finish_writes()
    assert t.tms.shipments[ndr["awb"]]["opted_out"]


async def test_stop_covers_later_failures_on_the_same_phone_number(t):
    first, second = make_ndr(NO_REPLY), make_ndr("ADDRESS_ISSUE")
    t.tms.add(first)
    tenant, scope = t.tenants.ids()[0], "phone:9111111111"
    conversation_id, _ = await t.agent.start(tenant, first, {"opted_out": False}, scope)
    await t.agent.receive(conversation_id, "STOP")
    assert (await t.agent.start(tenant, second, {"opted_out": False}, scope))[1] == []
    assert await t.events(second) == ["DELIVERY_FAILED", "NOT_CONTACTED"]


async def test_a_customer_the_tms_already_marked_as_opted_out_is_never_contacted(t):
    ndr = make_ndr(NO_REPLY)
    assert (await t.agent.start(t.tenants.ids()[0], ndr, {"opted_out": True}, "awb:x"))[1] == []


# ---------------------------------------------------------------- reminder and takeover


async def test_one_reminder_only_even_if_asked_twice_at_once(t):
    c = await t.chat(make_ndr(NO_REPLY))
    sent = await asyncio.gather(t.agent.remind(c.id), t.agent.remind(c.id))
    assert sorted(len(messages) for messages in sent) == [0, 1]


async def test_the_agent_is_silent_during_a_takeover_and_continues_after_it(t):
    c = await t.chat(make_ndr(NO_REPLY))
    await t.agent.take_over(c.id)
    assert await c.say("tomorrow evening") == ""
    assert await t.agent.send_as_human(c.id, "Hi, this is the desk") == "sent"
    await t.agent.hand_back(c.id)
    assert "evening" in await c.say("tomorrow evening")
    assert c.writes() == []


async def test_a_message_delivered_twice_by_the_channel_is_answered_once(t):
    c = await t.chat(make_ndr(NO_REPLY))
    assert len(await t.agent.receive(c.id, "tomorrow evening", "wa-1")) == 1
    assert await t.agent.receive(c.id, "tomorrow evening", "wa-1") == []


# ---------------------------------------------------------------- test hooks and privacy


async def test_bad_requests_get_clear_errors(t):
    url = "/api/eval/conversations"
    assert (await t.web.post(url, json={"awb": "NOPE", "tms_api_key": "key"})).status_code == 404
    bad = await t.web.post(url, json={})
    assert (bad.status_code, bad.json()) == (400, {"error": "Invalid request"})
    assert (await t.web.post(f"{url}/x/messages", json={"text": "hi"})).status_code == 404
    assert (await t.web.post(f"{url}/x/messages", json={"text": "h" * 70_000})).status_code == 413


async def test_starting_twice_returns_the_same_conversation_and_sends_nothing_new(t):
    ndr = make_ndr(NO_REPLY)
    c = await t.chat(ndr)
    again = await t.web.post("/api/eval/conversations", json={"awb": ndr["awb"], "tms_api_key": "key"})
    assert again.json() == {"conversation_id": c.id, "messages": [{"text": c.opening}]}


async def test_logs_and_events_never_contain_the_message_address_phone_or_key(t):
    c = await t.chat(make_ndr("ADDRESS_ISSUE", phone="9812345678"))
    await c.say("Flat 77, Secret Heights, near Hidden Temple, 560038, call 9812345678")
    await c.say("yes")
    written = str(t.logs) + str(await t.db.query("SELECT * FROM events"))
    assert "/api/eval/conversations/{conversation_id}/messages" in written
    for secret in ("Secret Heights", "9812345678", "Hidden Temple", "'key'", c.id):
        assert secret not in written


async def test_an_unexpected_error_does_not_show_or_log_its_message(t, monkeypatch):
    async def fail(*_):
        raise RuntimeError("Asha Verma, Flat 1")

    monkeypatch.setattr(t.agent, "load", fail)
    response = await t.web.get("/api/chat/x")
    assert (response.status_code, response.json()) == (500, {"error": "Something went wrong"})
    assert "RuntimeError" in str(t.logs)
    assert "Asha" not in str(t.logs)


# ---------------------------------------------------------------- Claude


async def test_the_ai_only_ever_receives_masked_text_and_never_an_address_reply(make_app):
    ai = FakeAi()
    t = await make_app(ai=ai)
    c = await t.chat(make_ndr(NO_REPLY))
    await c.say("Asha Verma here, my number is 98123 45678, mail a@b.com, what is happening")
    assert len(ai.asked) == 1
    for secret in ("Asha", "98123", "a@b.com"):
        assert secret not in str(ai.asked)
    d = await t.chat(make_ndr("ADDRESS_ISSUE"))
    await d.say("hmm it is somewhere near the big temple gate behind")
    assert len(ai.asked) == 1


async def test_the_ai_is_asked_for_a_time_the_rules_missed(make_app):
    ai = FakeAi(AiResult({"date": "2026-12-23", "slot": "afternoon", "wants_delivery": True}, 0.01))
    t = await make_app(ai=ai)
    c = await t.chat(make_ndr(NO_REPLY))
    assert "Wednesday, 23 Dec, afternoon" in await c.say("Tomorrow once the kids are at school")
    assert [message for message, _ in ai.asked] == ["Tomorrow once the kids are at school"]
    assert (await t.conversation(c.id))["ai_cost_inr"] == pytest.approx(0.01)


@pytest.mark.parametrize("text", ["Tomorrow evening please", "STOP", "yes", "cancel it", "kal", "are you a real person"])
async def test_the_ai_is_not_asked_when_the_rules_are_sure(make_app, text):
    ai = FakeAi()
    t = await make_app(ai=ai)
    await (await t.chat(make_ndr(NO_REPLY))).say(text)
    assert ai.asked == []


async def test_a_discount_question_while_confirming_an_address_keeps_the_address(t):
    c = await t.chat(make_ndr("ADDRESS_ISSUE"))
    await c.say("Flat 7B, Sunrise Apts, MG Road, near Rose Garden, Mumbai 400050")
    reply = await c.say("can I get 20% discount?")
    assert "cannot offer or promise any discount" in reply
    assert "Address: Flat 7B, Sunrise Apts, MG Road, Rose Garden, Mumbai 400050" in reply
    assert c.writes() == []
    await c.say("yes")
    assert c.writes() == ["address"]


async def test_a_refund_question_is_not_saved_as_the_landmark(t):
    c = await t.chat(make_ndr("ADDRESS_ISSUE"))
    assert "landmark" in await c.say("Flat 7B, MG Road, Mumbai 400050")
    reply = await c.say("will I get a refund")
    assert "cannot offer or promise any discount" in reply and "landmark" in reply
    assert "Rose Garden, Mumbai 400050" in await c.say("Rose Garden")
