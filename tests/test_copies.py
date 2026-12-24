"""Vercel can run several copies of the app at once. They share the database and nothing else."""

import asyncio

from app.database import lock
from tests.helpers import make_ndr


async def say(app, conversation_id: str, text: str) -> int:
    url = f"/api/eval/conversations/{conversation_id}/messages"
    return (await app.web.post(url, json={"text": text})).status_code


async def two_copies(make_app):
    first = await make_app()
    second = await make_app(tms=first.tms, config={"TMS_API_KEY": "another-key"})
    chat = await first.chat(make_ndr("CUSTOMER_NOT_REACHABLE"))
    await chat.say("tomorrow evening")
    return second, chat


async def test_a_chat_started_on_one_copy_continues_on_another_that_never_saw_the_tms_key(make_app):
    second, chat = await two_copies(make_app)
    assert await say(second, chat.id, "yes") == 200
    assert chat.writes() == ["reattempt"]


async def test_two_copies_that_get_yes_at_the_same_moment_book_once(make_app):
    second, chat = await two_copies(make_app)
    await asyncio.gather(chat.say("yes"), say(second, chat.id, "yes"))
    assert chat.writes() == ["reattempt"]


async def test_the_lock_lets_one_in_at_a_time_and_a_copy_that_died_does_not_hold_it_forever(db):
    inside = most = 0

    async def work():
        nonlocal inside, most
        async with lock(db, "chat"):
            inside += 1
            most = max(most, inside)
            await asyncio.sleep(0.02)
            inside -= 1

    await asyncio.gather(work(), work(), work())
    assert most == 1

    await db.query("INSERT INTO locks VALUES ('dead', 'gone', now() - interval '1 second')")
    async with lock(db, "dead"):
        pass
    assert await db.query("SELECT * FROM locks") == []
