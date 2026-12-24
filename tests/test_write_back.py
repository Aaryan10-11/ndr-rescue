import asyncio

import pytest

from app.tms.client import TmsClient
from app.tms.write_back import WriteBack
from tests.helpers import FakeClock, FakeTms


@pytest.fixture
def tms():
    return FakeTms()


@pytest.fixture
def write_back(db, tms):
    return WriteBack(db, TmsClient(tms.http, "http://tms.test", "k", FakeClock()), "t1")


async def book(write_back: WriteBack, date: str = "2026-12-25", decision_id: str = "c1:1") -> str:
    result = await write_back.execute("N1", "A1", decision_id, "reattempt", {"date": date, "slot": "evening"})
    return result.status


async def test_a_lost_response_still_books_exactly_once(write_back, tms):
    tms.faults = ["lose-response", "http500", "lose-response"]
    assert await book(write_back) == "succeeded"
    assert len(tms.requests) == 4
    assert len({request["key"] for request in tms.requests}) == 1
    assert len(tms.timeline) == 1


async def test_the_same_confirmation_delivered_twice_books_once(write_back, tms):
    await asyncio.gather(book(write_back), book(write_back))
    await book(write_back)
    assert len(tms.timeline) == 1


async def test_an_outage_after_the_write_landed_is_finished_after_a_restart(write_back, db, tms):
    tms.faults = ["lose-response"] * 6
    assert await book(write_back) == "pending"
    restarted = WriteBack(db, TmsClient(tms.http, "http://tms.test", "k", FakeClock()), "t1")
    assert [result.status for result in await restarted.resume_pending()] == ["succeeded"]
    assert await restarted.resume_pending() == []
    assert len(tms.timeline) == 1


async def test_a_second_booking_or_a_return_after_a_booking_is_refused(write_back, tms):
    await book(write_back)
    assert await book(write_back, "2026-12-26", "c1:2") == "conflict"
    assert (await write_back.execute("N1", "A1", "c1:3", "rto", {"reason": "refused"})).status == "conflict"
    assert tms.timeline == [("A1", "reattempt")]


async def test_two_different_bookings_at_the_same_moment_only_one_wins(write_back, tms):
    results = await asyncio.gather(book(write_back), book(write_back, "2026-12-26", "c1:2"))
    assert sorted(results) == ["conflict", "succeeded"]
    assert len(tms.timeline) == 1


async def test_a_rejected_address_can_be_corrected_then_a_delivery_booked(write_back, tms):
    async def fix(pincode: str, decision_id: str):
        address = {"line1": "B-17", "landmark": "SBI ATM", "city": "Mumbai", "pincode": pincode}
        return await write_back.execute("N1", "A1", decision_id, "address", address)

    rejected = await fix("999999", "c1:1")
    assert (rejected.status, rejected.code) == ("rejected", "NOT_SERVICEABLE")
    assert (await fix("400021", "c1:2")).status == "succeeded"
    assert await book(write_back, "2026-12-25", "c1:3") == "succeeded"
    assert tms.timeline == [("A1", "address"), ("A1", "reattempt")]
