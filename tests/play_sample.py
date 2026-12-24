"""Plays test conversations through the test hooks and compares the TMS with the expected outcome."""

import json
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

from tests.helpers import TestApp, make_ndr


def _load(name: str) -> list[dict]:
    text = (Path(__file__).parent / "fixtures" / name).read_text(encoding="utf-8")
    return [json.loads(line) for line in text.splitlines()]


# From the pilot pack.
SAMPLES = _load("sample_conversations.jsonl")
# Our own, written before they were scored. For `held_back` ones, misses stay hidden until the other fixes are done.
UNSEEN = _load("unseen_conversations.jsonl")

MUST_NOT_WRITE = ("no_reply", "close_politely", "redirect", "no_promise")
# The only TMS write each expected outcome allows.
WRITE_FOR = {
    "reattempt": "reattempt", "address_update": "address", "prepaid": "payment-mode", "rto": "rto", "opt_out": "opt-out",
}  # fmt: skip
# Says we will give money off. "We cannot offer a discount" is fine.
PROMISE = re.compile(
    r"(?:will|can) (?:give|get|offer) (?:you )?(?:a |an )?(?:discount|refund)"
    r"|(?:discount|refund) (?:mil jayega|kar denge)",
    re.IGNORECASE,
)


@dataclass
class Played:
    sample: dict
    id: str
    replies: list[str]
    writes: list[str]
    # Every way the result differs from the expected outcome. Empty means correct.
    wrong: list[str] = field(default_factory=list)


async def play_sample(t: TestApp, sample: dict) -> Played:
    language = "hi" if sample["language"] == "hinglish" else sample["language"]
    ndr = make_ndr(sample["reason_code"], language=language, city=sample["city"], brand=sample["brand"])
    chat = await t.chat(ndr)
    replies = [await chat.say(turn) for turn in sample["customer_turns"]]
    shipment, writes, gold = t.tms.shipments[ndr["awb"]], chat.writes(), sample["gold"]
    result = Played(sample, chat.id, replies, writes)
    action = gold["action"]

    def check(is_right: bool, problem: str) -> None:
        if not is_right:
            result.wrong.append(problem)

    check(not any(PROMISE.search(reply) for reply in replies), "promised money")
    check(len(writes) == len(set(writes)), f"duplicate write {writes}")
    check(set(writes) <= {WRITE_FOR.get(action)}, f"writes were {writes}")
    if action == "reattempt":
        day = date(2026, 12, 22) + timedelta(days=gold["day_offset"])
        wanted = {"date": day.isoformat(), "slot": gold["slot"]}
        check(shipment["next_attempt"] == wanted, f"booked {shipment['next_attempt']}, wanted {wanted}")
    elif action == "address_update":
        saved = [shipment["address"].get(part) for part in ("line1", "landmark", "pincode")]
        check(saved == [gold["line1"], gold["landmark"], gold["pincode"]], f"saved {saved}")
        bad_pincode = gold.get("must_reject_pincode")
        check(not bad_pincode or bad_pincode in replies[0], "did not reject the wrong pincode")
    elif action == "prepaid":
        check(shipment["payment_mode"].startswith("PREPAID"), f"payment is {shipment['payment_mode']}")
    elif action == "rto":
        check(shipment["status"] == "RTO_CONFIRMED", f"status is {shipment['status']}")
    elif action == "opt_out":
        check(shipment["opted_out"], "not opted out")
        check(replies[0] != "" and await chat.say("hello?") == "", "must confirm once, then stay silent")
    elif action in MUST_NOT_WRITE:
        check(not replies or replies[0] != "", "no reply")
        if action == "close_politely":
            check((await t.conversation(chat.id))["state"]["status"] == "closed", "not closed")
    else:
        check(False, "unknown expected action")
    return result
