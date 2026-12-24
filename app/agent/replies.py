"""
Turns what the agent wants to say into text. A "say" is a dict such as {"say": "booked", "date": ..., "slot": ...}.
Its name is the name of a sentence in texts.py; the other values fill the gaps in that sentence.
"""

from app.agent.dates import weekday
from app.agent.texts import TEXTS


def format_when(language: str, date: str, slot: str | None = None) -> str:
    """For example "Friday, 25 Dec, evening"."""
    texts = TEXTS[language]
    _, month, day = (int(part) for part in date.split("-"))
    when = f"{texts['days'][weekday(date)]}, {day} {texts['months'][month - 1]}"
    return f"{when}, {texts['slots'][slot]}" if slot else when


def render(language: str, say: dict) -> str:
    texts, name = TEXTS[language], say["say"]
    when = format_when(language, say["date"], say.get("slot")) if say.get("date") else ""

    if name == "opening":
        hello = texts["hello"].format(name=say["name"], brand=say["brand"], item=say["item"])
        question = texts["opening"][say["reason"]].format(amount=say["amount"])
        return f"{hello} {question}\n{texts['stopHint']}"

    if name == "dateProblem":
        return f"{texts['problem'][say['problem']]} {texts['nearest'].format(when=when)}"

    if name == "confirm":
        lines = [texts["confirmHead"]]
        if say.get("address"):
            lines.append(texts["lineAddress"].format(address=say["address"]))
        if say.get("prepaid"):
            lines.append(texts["linePrepaid"])
        if when:
            lines.append(texts["lineWhen"].format(when=when))
        return "\n".join([*lines, texts["confirmTail"]])

    return texts[name].format(when=when, pincode=say.get("pincode"))
