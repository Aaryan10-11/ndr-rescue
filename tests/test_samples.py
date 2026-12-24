import pytest

from tests.play_sample import SAMPLES, UNSEEN, play_sample

CHATS, PARTS = SAMPLES + UNSEEN, 8


@pytest.mark.parametrize("part", range(PARTS))
async def test_all_400_chats_end_as_expected_although_the_tms_loses_every_third_response(make_app, part):
    t = await make_app()
    t.tms.lose_every_nth_write = 3
    played = [await play_sample(t, sample) for sample in CHATS[part::PARTS]]
    assert [(p.sample["conversation_id"], p.wrong) for p in played if p.wrong] == []


async def test_the_scorer_notices_a_wrong_outcome_of_every_kind(t):
    changes = {
        "reattempt": {"slot": "midnight"},
        "address_update": {"pincode": "000000"},
        "prepaid": {"action": "rto"},
        "rto": {"action": "no_promise"},
        "opt_out": {"action": "close_politely"},
        "no_reply": {"action": "reattempt", "day_offset": 1, "slot": "morning"},
        "close_politely": {"action": "opt_out"},
        "redirect": {"action": "close_politely"},
        "no_promise": {"action": "prepaid"},
    }
    for action, change in changes.items():
        sample = next(s for s in SAMPLES if s["gold"]["action"] == action)
        played = await play_sample(t, {**sample, "gold": {**sample["gold"], **change}})
        assert played.wrong, action
