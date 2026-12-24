"""
Decides what to do after each customer message. No database and no network, only the state and the meaning.

The state is a dict saved with the conversation:
  status     "open", "confirming" (we asked for a yes), "saving" (writing to the TMS), "done" or "closed"
  topic      what a plain "yes" or "no" is about: "delivery" (when should we come?), "address",
             "payment" (pay online?) or "keep" (do you still want it?)
  draft      what the customer told us so far: date, slot, line1, landmark, pincode, city, prepaid, returnReason
  question   the last question asked, so it can be repeated after a detour
  expect     the address part we just asked for
  proposal   what the customer is confirming: {"number", "commands"}. The number makes the idempotency key.
  proposals  how many proposals we made
  misses     how many messages in a row we did not understand
  booked     the date and slot that were booked

A command is one change in the TMS: {"action": "reattempt", "payload": {"date": ..., "slot": ...}}.
"""

from collections.abc import Awaitable, Callable
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime

from app.agent.address import city_for_pincode
from app.agent.dates import date_problem, nearest_date
from app.agent.understand import Meaning

NOT_WANTED = "Customer does not want the order"
ADDRESS_PARTS = ("line1", "landmark", "pincode", "city")

TOPIC = {
    "CUSTOMER_NOT_REACHABLE": "delivery",
    "FUTURE_DELIVERY_REQUESTED": "delivery",
    "ADDRESS_ISSUE": "address",
    "CUSTOMER_REFUSED": "keep",
    "COD_NOT_READY": "payment",
}
FIRST_QUESTION = {
    "delivery": {"say": "askWhen"},
    "address": {"say": "askAddress"},
    "keep": {"say": "askKeepOrReturn"},
    "payment": {"say": "askWhen"},
}


@dataclass
class Decision:
    state: dict
    say: list[dict]
    # The customer said yes: send state["proposal"] to the TMS.
    execute: bool = False
    # Why a person should look at this.
    needs_human: str | None = None


@dataclass
class DecideContext:
    now: datetime
    city: str
    # Returns "ok", "invalid" or "not_serviceable".
    check_pincode: Callable[[str], Awaitable[str]]


def start_state(reason: str) -> dict:
    topic = TOPIC[reason]
    return {
        "status": "open", "topic": topic, "draft": {}, "question": FIRST_QUESTION[topic], "proposals": 0, "misses": 0,
    }  # fmt: skip


async def decide(previous: dict, m: Meaning, context: DecideContext) -> Decision:
    state = deepcopy(previous)
    has_details = bool(m.date or m.slot or m.address or m.wants_return or m.wants_prepaid)

    if state["status"] == "done":
        return _after_outcome(state, m, has_details)
    if m.human:
        return Decision(state, [{"say": "handoff"}], needs_human="Customer asked for a person")
    if m.abuse and not has_details:
        already_closed = state["status"] == "closed"
        state["status"] = "closed"
        state.pop("proposal", None)
        return Decision(state, [] if already_closed else [{"say": "closePolitely"}])
    if state["status"] == "closed":
        state["status"] = "open"

    notes = []
    if m.discount:
        notes = [{"say": "noPromise"}]
    elif m.off_topic and not has_details:
        notes = [{"say": "offTopic"}]

    confirming = state.get("proposal") if state["status"] == "confirming" else None
    confirming_return = bool(confirming) and confirming["commands"][0]["action"] == "rto"
    plain_yes = m.yes and not has_details
    # The customer insists on a return we already asked about: that is a yes too.
    insists_on_return = confirming_return and m.wants_return
    if confirming and not m.discount and (plain_yes or insists_on_return):
        return Decision(state, [], execute=True)

    if has_details:
        _apply_details(state, m)
    elif m.no and not m.discount and not m.off_topic:
        _answer_no(state)
    elif (m.yes or m.wants_delivery or m.address_is_fine) and not m.off_topic:
        # "I still want it" cancels a return, but does not confirm a date.
        if confirming and not confirming_return:
            return Decision(state, [*notes, state["question"]])
        _answer_yes(state, m)
    elif notes:
        return Decision(state, [*notes, state["question"]])
    else:
        return _not_understood(state)

    state["misses"] = 0
    question = await next_step(state, context)
    # "Yes, tomorrow evening" when we just proposed tomorrow evening.
    proposal = state.get("proposal")
    if confirming and m.yes and not m.discount and proposal and proposal["commands"] == confirming["commands"]:
        state["proposal"] = confirming
        state["proposals"] = previous["proposals"]
        return Decision(state, [], execute=True)
    return Decision(state, [*notes, *question])


def _after_outcome(state: dict, m: Meaning, has_details: bool) -> Decision:
    """The delivery or the return is already booked. Any change goes to the desk."""
    booked = state.get("booked")
    if booked:
        same_time = (not m.date or m.date == booked["date"]) and (not m.slot or m.slot == booked["slot"])
        wants_change = m.wants_return or not same_time or (m.no and not m.yes)
    else:
        wants_change = m.date or m.slot or m.wants_delivery
    if wants_change or m.human or m.address or m.wants_prepaid:
        reason = "Customer wants a change after the outcome was saved"
        return Decision(state, [{"say": "changeToDesk"}], needs_human=reason)
    if m.abuse and not has_details:
        return Decision(state, [{"say": "closePolitely"}])
    status = {"say": "alreadyBooked", **booked} if booked else {"say": "alreadyReturned"}
    return Decision(state, [{"say": "noPromise"}, status] if m.discount else [status])


def _not_understood(state: dict) -> Decision:
    state["misses"] += 1
    if state["misses"] < 3:
        return Decision(state, [{"say": "unclear"}, state["question"]])
    state["misses"] = 0
    return Decision(state, [{"say": "handoff"}], needs_human="Agent could not understand the customer")


def _apply_details(state: dict, m: Meaning) -> None:
    draft = state["draft"]
    if m.wants_return and not (m.date or m.slot or m.address):
        draft["returnReason"] = NOT_WANTED
        return
    _forget(draft, "returnReason")
    if m.date:
        draft["date"] = m.date
    if m.slot:
        draft["slot"] = m.slot
    if m.wants_prepaid:
        draft["prepaid"] = True
    if m.address:
        state["topic"] = "address"
        draft.update(m.address)
    elif (m.date or m.slot) and state["topic"] != "address":
        state["topic"] = "delivery"


def _answer_no(state: dict) -> None:
    draft, topic = state["draft"], state["topic"]
    if state["status"] == "confirming":
        # "No" to a summary: ask again for the main thing in it.
        if "returnReason" in draft:
            state["topic"] = "delivery"
        elif topic == "address":
            _forget(draft, *ADDRESS_PARTS)
        else:
            _forget(draft, "date", "slot")
        _forget(draft, "returnReason", "prepaid")
    elif topic == "keep":
        draft["returnReason"] = NOT_WANTED
    elif topic == "payment":
        state["topic"] = "delivery"
    elif topic == "delivery":
        state["topic"] = "keep"
        _forget(draft, "date", "slot")


def _answer_yes(state: dict, m: Meaning) -> None:
    _forget(state["draft"], "returnReason")
    if state["topic"] == "payment" and m.yes:
        state["draft"]["prepaid"] = True
    elif state["topic"] != "address" or m.address_is_fine:
        state["topic"] = "delivery"


async def next_step(state: dict, context: DecideContext) -> list[dict]:
    """Looks at what we know and either asks for the next missing thing or asks for a confirmation."""
    draft = state["draft"]
    _forget(state, "proposal", "expect")
    state["status"] = "open"

    if draft.get("returnReason"):
        command = {"action": "rto", "payload": {"reason": draft["returnReason"]}}
        return _propose(state, [command], {"say": "confirmReturn"})

    commands = []
    summary = {"say": "confirm"}
    if state["topic"] == "address":
        question = await _missing_address_part(state, context)
        if question:
            return _ask(state, question)
        city = city_for_pincode(draft["pincode"]) or draft.get("city") or context.city
        address = {"line1": draft["line1"], "landmark": draft["landmark"], "city": city, "pincode": draft["pincode"]}
        commands.append({"action": "address", "payload": address})
        summary["address"] = f"{address['line1']}, {address['landmark']}, {city} {address['pincode']}"
    if draft.get("prepaid"):
        commands.append({"action": "payment-mode", "payload": {"mode": "prepaid"}})
        summary["prepaid"] = True

    notes = []
    if draft.get("date"):
        problem = date_problem(draft["date"], draft.get("slot"), context.now)
        if problem:
            draft["date"] = nearest_date(draft["date"], draft.get("slot"), context.now)
            notes = [{"say": "dateProblem", "problem": problem, "date": draft["date"]}]

    date, slot = draft.get("date"), draft.get("slot")
    if date and slot:
        commands.append({"action": "reattempt", "payload": {"date": date, "slot": slot}})
        summary |= {"date": date, "slot": slot}
    if commands:
        return notes + _propose(state, commands, summary)
    if date:
        return notes + _ask(state, {"say": "askSlot", "date": date})
    if slot:
        return _ask(state, {"say": "askDate"})
    return _ask(state, FIRST_QUESTION[state["topic"]])


async def _missing_address_part(state: dict, context: DecideContext) -> dict | None:
    """The question to ask, or None when the address is complete."""
    draft = state["draft"]
    pincode = draft.get("pincode")
    if pincode:
        result = await context.check_pincode(pincode)
        if result != "ok":
            _forget(draft, "pincode")
            state["expect"] = "pincode"
            return {"say": "badPincode" if result == "invalid" else "notServiceable", "pincode": pincode}
    if not (draft.get("line1") or draft.get("landmark") or pincode):
        return {"say": "askAddress"}
    for part, question in (("line1", "askLine1"), ("landmark", "askLandmark"), ("pincode", "askPincode")):
        if not draft.get(part):
            state["expect"] = part
            return {"say": question}
    return None


def _ask(state: dict, question: dict) -> list[dict]:
    state["question"] = question
    return [question]


def _propose(state: dict, commands: list[dict], question: dict) -> list[dict]:
    state["status"] = "confirming"
    state["proposals"] += 1
    state["proposal"] = {"number": state["proposals"], "commands": commands}
    return _ask(state, question)


def mark_saved(state: dict, command: dict) -> dict:
    """After one confirmed command is saved, forget it so only the rest is asked for. Returns what to say."""
    action, payload = command["action"], command["payload"]
    if action == "address":
        _forget(state["draft"], *ADDRESS_PARTS)
        state["topic"] = "delivery"
        return {"say": "addressSaved"}
    if action == "payment-mode":
        _forget(state["draft"], "prepaid")
        state["topic"] = "delivery"
        return {"say": "prepaidSaved"}
    state["status"] = "done"
    if action == "reattempt":
        state["booked"] = {"date": payload["date"], "slot": payload["slot"]}
        return {"say": "booked", **state["booked"]}
    return {"say": "returnBooked"}


def _forget(values: dict, *names: str) -> None:
    for name in names:
        values.pop(name, None)
