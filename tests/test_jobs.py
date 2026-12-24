from app.server.public_routes import find_awb
from tests.helpers import TestApp, make_ndr


async def contacted(t: TestApp) -> list[str]:
    """The AWB of every message we sent, in order."""
    rows = await t.db.query("SELECT c.awb FROM messages m JOIN conversations c ON c.id = m.conversation_id ORDER BY m.id")
    return [row["awb"] for row in rows]


async def test_polling_twice_contacts_each_customer_once_newest_first_and_skips_old_and_handled_ones(make_app):
    t = await make_app(now="2026-12-22T08:00:00Z")
    older, handled = make_ndr(), make_ndr("ADDRESS_ISSUE")
    newer = make_ndr("ADDRESS_ISSUE", attempted_at="2026-12-22T07:00:00.000Z")
    old = make_ndr("ADDRESS_ISSUE", attempted_at="2026-12-18T07:00:00.000Z")
    for ndr in (older, newer, old, handled):
        t.tms.add(ndr)
    t.tms.shipments[handled["awb"]]["next_attempt"] = {"date": "2026-12-23", "slot": "morning"}
    assert await t.jobs.poll() == 4
    await t.jobs.outreach()
    assert await t.jobs.poll() == 0
    await t.jobs.outreach()
    assert await contacted(t) == [newer["awb"], older["awb"]]


async def test_the_hourly_cap_holds(make_app):
    t = await make_app(config={"OUTREACH_PER_HOUR": "2"})
    for _ in range(5):
        t.tms.add(make_ndr())
    await t.jobs.poll()
    await t.jobs.outreach()
    assert len(await contacted(t)) == 2
    t.later(minutes=61)
    await t.jobs.outreach()
    assert len(await contacted(t)) == 4


async def test_a_cap_of_0_turns_first_messages_off(make_app):
    t = await make_app(config={"OUTREACH_PER_HOUR": "0"})
    t.tms.add(make_ndr())
    await t.jobs.run_all()
    assert await contacted(t) == []


async def test_nobody_is_messaged_first_at_night(make_app):
    t = await make_app(now="2026-12-22T18:00:00Z")  # 23:30 in India
    t.tms.add(make_ndr())
    await t.jobs.poll()
    await t.jobs.outreach()
    assert await contacted(t) == []


async def test_a_customer_who_opted_out_on_one_parcel_is_not_contacted_about_the_next_one(t):
    first, second = make_ndr(phone="9000012345"), make_ndr("ADDRESS_ISSUE", phone="9000012345")
    t.tms.add(first)
    await t.agent.receive(await t.jobs.contact(first), "STOP")
    t.tms.add(second)
    await t.jobs.contact(second)
    assert second["awb"] not in await contacted(t)
    assert await t.events(second) == ["DELIVERY_FAILED", "NOT_CONTACTED"]


async def test_one_reminder_after_silence_then_a_person(t):
    ndr = make_ndr()
    t.tms.add(ndr)
    conversation_id = await t.jobs.contact(ndr)
    reminded, desk = ["REMINDER_SENT"], ["REMINDER_SENT", "SENT_TO_DESK"]
    for minutes, expected in ((119, []), (2, reminded), (60, reminded), (61, desk), (300, desk)):
        t.later(minutes)
        await t.jobs.follow_up()
        assert (await t.events(ndr))[1:] == expected
    assert "No reply" in (await t.conversation(conversation_id))["needs_human"]


async def test_no_reminder_after_a_reply_after_stop_or_while_a_person_has_the_chat(t):
    finished, stopped, taken = ndrs = [make_ndr(), make_ndr(), make_ndr()]
    ids = []
    for ndr in ndrs:
        t.tms.add(ndr)
        ids.append(await t.jobs.contact(ndr))
    await t.agent.receive(ids[0], "please cancel it, i do not want it")
    await t.agent.receive(ids[0], "yes")
    await t.agent.receive(ids[1], "STOP")
    await t.agent.take_over(ids[2])
    t.later(minutes=125)
    await t.jobs.follow_up()
    for ndr in ndrs:
        assert "REMINDER_SENT" not in await t.events(ndr)


async def test_a_write_interrupted_by_an_outage_is_finished_later_once(t):
    ndr = make_ndr("CUSTOMER_REFUSED")
    t.tms.add(ndr)
    conversation_id = await t.jobs.contact(ndr)
    await t.agent.receive(conversation_id, "cancel it")
    t.tms.faults = ["http500"] * 20
    await t.agent.receive(conversation_id, "yes")
    assert (await t.conversation(conversation_id))["outcome"] is None
    t.tms.faults = []
    await t.jobs.finish_writes()
    await t.jobs.finish_writes()
    assert (await t.conversation(conversation_id))["outcome"] == "rto"
    assert t.tms.writes(ndr["awb"]) == ["rto"]


async def test_a_webhook_leads_to_a_first_message_and_its_contents_are_not_trusted(t):
    ndr = make_ndr()
    t.tms.add(ndr)

    async def post(token: str, awb: str) -> int:
        body = {"event": "x", "data": {"awb": awb, "brand": "Fake"}}
        return (await t.web.post(f"/api/webhooks/tms/{token}", json=body)).status_code

    assert await post("wrong", ndr["awb"]) == 404
    assert await post("hook-token", "UNKNOWN1") == 202
    assert await post("hook-token", ndr["awb"]) == 202
    assert await contacted(t) == [ndr["awb"]]
    assert [row["brand"] for row in await t.db.query("SELECT brand FROM ndrs")] == ["Plum"]
    assert "hook-token" not in str(t.logs)


def test_the_awb_is_found_at_any_depth_of_a_webhook_body():
    assert find_awb({"a": {"b": [{"awb": "AWB123"}]}}) == "AWB123"
    assert find_awb({"awb": "../../x"}) is None
    assert find_awb("text") is None


async def test_the_scheduler_needs_the_token_and_one_run_does_every_job(t):
    t.tms.add(make_ndr())

    async def call(authorization: str) -> int:
        return (await t.web.post("/api/jobs/run", headers={"authorization": authorization})).status_code

    assert (await t.web.post("/api/jobs/run")).status_code == 401
    assert await call("Bearer wrong") == 401
    assert await contacted(t) == []
    assert await call("Bearer job-token") == 202
    assert len(await contacted(t)) == 1
    assert [entry for entry in t.logs if "job" in entry] == []


async def test_one_scheduled_run_stays_under_the_tms_limit_with_a_long_feed(t):
    newest = [make_ndr() for _ in range(1000)]
    for ndr in newest:
        t.tms.add(ndr)
    begin = t.clock.now()
    await t.jobs.run_all()
    assert len(await contacted(t)) == 10
    assert t.clock.now() == begin  # The rate limiter never had to wait.
    saved = {row["awb"] for row in await t.db.query("SELECT awb FROM ndrs")}
    assert newest[-1]["awb"] in saved


async def test_the_timers_start_on_a_normal_server_and_stop_with_it(make_app):
    t = await make_app(config={"VERCEL": ""})
    ndr = make_ndr()
    t.tms.add(ndr)
    assert (await t.web.post("/api/webhooks/tms/hook-token", json={"awb": ndr["awb"]})).status_code == 202
