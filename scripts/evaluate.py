"""
Scores the 300 pilot conversations and prints what the messages cost. It runs offline: a fake TMS that
loses the response to every third write, and no Claude calls. It only counts how often we would ask Claude.

    python -m scripts.evaluate                 the 300 pilot conversations
    python -m scripts.evaluate --unseen        our own 100 (add --all to also read the held-back misses)
    python -m scripts.evaluate --live          really asks Claude; needs ANTHROPIC_API_KEY and costs a little
"""

import argparse
import asyncio
import os
import statistics
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from dotenv import load_dotenv

from app.ai.claude import AiResult, ClaudeInterpreter
from scripts import local_db
from tests.helpers import TestApp, make_config
from tests.play_sample import SAMPLES, UNSEEN, Played, play_sample


class CountingAi:
    """Remembers every question. Without --live the answer is always "I do not know"."""

    def __init__(self, claude: ClaudeInterpreter | None):
        self._claude = claude
        self.asked: list[tuple[str, AiResult | None, float]] = []

    async def interpret(self, message: str, question: str, today: str) -> AiResult | None:
        begin = time.monotonic()
        result = await self._claude.interpret(message, question, today) if self._claude else None
        self.asked.append((message, result, time.monotonic() - begin))
        return result


async def main(options: argparse.Namespace, database_url: str) -> int:
    samples = UNSEEN if options.unseen else SAMPLES
    config = make_config(database_url)
    ai = CountingAi(ClaudeInterpreter(os.environ["ANTHROPIC_API_KEY"], config.usd_to_inr) if options.live else None)
    t = TestApp(config, ai=ai)
    await t.start()
    t.tms.lose_every_nth_write = 3
    played = [await play_sample(t, sample) for sample in samples]

    # Two quiet hours: one reminder. Two more: the desk. The last run proves there is no second reminder.
    for _ in range(3):
        t.later(minutes=121)
        await t.jobs.follow_up()
    sent = {}  # Messages we sent, by conversation.
    for p in played:
        sql = "SELECT count(*) AS n FROM messages WHERE conversation_id = $1 AND author = 'agent'"
        sent[p.id] = (await t.db.query(sql, p.id))[0]["n"]
        needs_human = (await t.conversation(p.id))["needs_human"]
        if p.sample["gold"]["action"] == "no_reply" and (sent[p.id] != 2 or not needs_human):
            p.wrong.append(f"expected one reminder, then the desk; sent {sent[p.id]}")
    await t.stop()

    print_table("All", played, sent, lambda p: "All")
    print_table("Expected outcome", played, sent, lambda p: p.sample["gold"]["action"])
    print_table("Language", played, sent, lambda p: p.sample["language"])
    print_table("Failure reason", played, sent, lambda p: p.sample["reason_code"])
    if options.unseen:
        print_table("Part", played, sent, lambda p: "Held back" if p.sample.get("held_back") else "Used for fixes")
    print_costs(played, sent, ai, config.whatsapp_inr_per_message, options.live)

    wrong = [p for p in played if p.wrong]
    print(f"\nWrong: {len(wrong)}")
    for p in wrong:
        s = p.sample
        if options.all or not s.get("held_back"):
            print(s["conversation_id"], s["gold"]["action"], p.wrong, s["customer_turns"], p.replies, sep=" | ")
    return 1 if wrong else 0


def print_table(title: str, played: list[Played], sent: dict[str, int], group: Callable[[Played], str]) -> None:
    print(f"\n| {title} | Correct | Accuracy | Messages per chat |\n|---|---|---|---|")
    for name in sorted({group(p) for p in played}):
        rows = [p for p in played if group(p) == name]
        correct = sum(not p.wrong for p in rows)
        messages = sum(sent[p.id] for p in rows) / len(rows)
        print(f"| {name} | {correct} of {len(rows)} | {correct / len(rows):.1%} | {messages:.2f} |")


def print_costs(played: list[Played], sent: dict[str, int], ai: CountingAi, rate: float, live: bool) -> None:
    def cost(rows: list[Played]) -> float:
        return sum(sent[p.id] for p in rows) * rate

    booked = [p for p in played if "reattempt" in p.writes]
    fixed = [p for p in played if {"reattempt", "address", "payment-mode"} & set(p.writes)]
    silent = [p for p in played if p.sample["gold"]["action"] == "no_reply"]
    total = cost(played)
    print(f"\nMessages sent: {sum(sent.values())} at {rate} = ₹{total:.2f}")
    print(f"Booked re-attempts: {len(booked)}, all costs ÷ booked: ₹{total / len(booked):.2f}")
    print(f"Booked, address fixed or prepaid: {len(fixed)}, all costs ÷ fixed: ₹{total / len(fixed):.2f}")
    if silent:
        per_booked, per_silent = cost(booked) / len(booked), cost(silent) / len(silent)
        print(f"A booked chat costs {per_booked:.3f}, a silent one {per_silent:.3f}")
        for share in (0.5, 0.35, 0.2, 0.1, 0.05):
            per_rescue = per_booked + per_silent * (1 - share) / share
            print(f"If {share:.0%} are rescued and the rest stay silent: ₹{per_rescue:.2f}")
        print(f"₹10 is reached at {per_silent / (10 - per_booked + per_silent):.1%} rescued")

    turns = sum(len(p.sample["customer_turns"]) for p in played)
    print(f"Customer messages: {turns}, {'asked' if live else 'would have asked'} Claude: {len(ai.asked)}")
    if live and ai.asked:
        claude = sum(result.cost_inr for _, result, _ in ai.asked if result)
        waits = [seconds for _, _, seconds in ai.asked]
        failed = sum(result is None for _, result, _ in ai.asked)
        print(f"Claude: ₹{claude:.3f}, ₹{claude / len(ai.asked):.4f} per question, {failed} without an answer")
        print(f"Wait: {statistics.median(waits):.1f} s typical, {max(waits):.1f} s longest")
        print(f"Messages and Claude ÷ booked: ₹{(total + claude) / len(booked):.2f}")
        for message, result, _ in ai.asked:
            print(f"  {message} => {result.meaning if result else 'NO ANSWER'}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("--unseen", "--all", "--live"):
        parser.add_argument(name, action="store_true")
    chosen = parser.parse_args()
    load_dotenv()
    if chosen.live and not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("Put ANTHROPIC_API_KEY in .env first")
    with tempfile.TemporaryDirectory(prefix="ndr-rescue-", ignore_cleanup_errors=True) as folder:
        url = local_db.start(Path(folder), "fsync=off")
        try:
            exit_code = asyncio.run(main(chosen, url))
        finally:
            local_db.stop(Path(folder))
    sys.exit(exit_code)
