import asyncio
from datetime import timedelta

import pytest

from app.tms.client import TmsClient
from app.tms.errors import TmsRejected, TmsUnavailable
from app.tms.rate_limiter import RateLimiter
from tests.helpers import FakeClock, FakeTms, make_ndr

ADDRESS = {"line1": "B-17, Green Park", "landmark": "SBI ATM", "city": "Mumbai", "pincode": "400021"}


def make_client(tms: FakeTms, clock: FakeClock | None = None, log=lambda entry: None) -> TmsClient:
    return TmsClient(tms.http, "http://tms.test", "secret-key", clock or FakeClock(), log)


async def test_reads_all_2000_events_across_pages_through_failures():
    tms = FakeTms([make_ndr() for _ in range(2000)])
    tms.faults = ["http500", "garbled", "lose-response"]
    ids = {ndr["ndr_id"] async for page in make_client(tms).list_ndrs() for ndr in page}
    assert len(ids) == 2000
    assert len(tms.requests) == 44


async def test_finds_new_events_early_and_misses_none_when_others_close_meanwhile():
    ndrs = [make_ndr() for _ in range(160)]
    tms, pages = FakeTms(ndrs), []
    async for page in make_client(tms).list_ndrs():
        pages.append(page)
        if len(pages) == 2:
            for closed in ndrs[:20]:
                del tms.ndrs[closed["awb"]]
    assert ndrs[-1] in pages[1]
    assert len({ndr["ndr_id"] for page in pages for ndr in page}) == 160


async def test_waits_for_retry_after_on_a_429():
    tms, clock = FakeTms(), FakeClock()
    tms.faults = ["http429"]
    begin = clock.now()
    await make_client(tms, clock).write("A1", "opt-out", {}, "k")
    assert clock.now() - begin >= timedelta(seconds=34)


async def test_does_not_retry_a_rejected_request():
    tms = FakeTms()
    with pytest.raises(TmsRejected) as caught:
        await make_client(tms).write("A1", "address", {**ADDRESS, "pincode": "999999"}, "k")
    assert caught.value.code == "NOT_SERVICEABLE"
    assert len(tms.requests) == 1


async def test_gives_up_after_the_maximum_attempts():
    tms = FakeTms()
    tms.faults = ["http500"] * 6
    with pytest.raises(TmsUnavailable):
        await make_client(tms).get_shipment("A1")
    assert len(tms.requests) == 6


async def test_logs_contain_no_address_shipment_number_or_key():
    tms, logs = FakeTms(), []
    tms.faults = ["http500"]
    await make_client(tms, log=logs.append).write("AWB777", "address", ADDRESS, "idem-1")
    assert len(logs) == 2
    for secret in ("Green Park", "SBI", "400021", "AWB777", "secret-key", "idem-1"):
        assert secret not in str(logs)


# ---------------------------------------------------------------- rate limiter


async def test_never_starts_more_than_the_limit_in_any_minute():
    clock, starts = FakeClock(), []
    limiter = RateLimiter(clock)

    async def work():
        await limiter.acquire()
        starts.append(clock.now())

    await asyncio.gather(*(work() for _ in range(95)))
    assert len(starts) == 95
    for t in starts:
        assert len([s for s in starts if t - timedelta(seconds=60) < s <= t]) <= 30


async def test_background_work_leaves_room_for_live_chats():
    clock, background = FakeClock(), []
    limiter, begin = RateLimiter(clock), clock.now()

    async def work():
        await limiter.acquire("background")
        background.append(clock.now())

    async def live():
        await limiter.acquire("live")
        return clock.now()

    *_, live_at = await asyncio.gather(*(work() for _ in range(25)), live())
    assert live_at == begin
    assert len([at for at in background if at - begin < timedelta(seconds=60)]) <= 20


async def test_waits_out_a_server_pause():
    clock = FakeClock()
    limiter, begin = RateLimiter(clock), clock.now()
    limiter.pause_for(34)
    await limiter.acquire()
    assert clock.now() - begin >= timedelta(seconds=34)
