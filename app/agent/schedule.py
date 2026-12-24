"""Reads a delivery day and time of day from a message."""

import regex

from app.agent.dates import SLOTS, add_days, weekday
from app.agent.words import matcher

NEGATIVE = matcher(
    r"not|no|never|cannot|cant|wont|don't|dont|can't|won't|isn't|avoid|busy|unavailable|nahi|nahin|nhi|nai|"
    r"mat|नहीं|मत|ना|illai|illa|vendam|venam",
    r"வேண்டாம்|முடியாது|இல்லை|out of (?:town|station)",
)
PAST = matcher(r"was|were|yesterday|missed|tha|thi|thaa|gaya|gayi|aaya|aaye|था|थी|थे|गया|आया|आए", r"நேற்று")

SLOT_WORDS = {
    "morning": matcher(
        r"before (?:noon|lunch)|(?:dopahar|lunch) se pehle|morning|subah|subha|savere|सुबह|सवेरे|kaalai|kalai",
        r"காலை",
    ),
    "afternoon": matcher(
        r"(?:after|post) lunch|lunch ke baad|afternoon|noon|dopahar|dophar|dupahar|दोपहर|madhiyam|mathiyam",
        r"மதிய|பிற்பகல்",
    ),
    "evening": matcher(
        r"evening|eve|shaam|(?:sham|shyam)(?! (?:nagar|vihar|colony|marg|kunj|road|street|gali|bhavan|"
        r"apartments?|residency|enclave|lal|sundar))|sa+yan(?:galam|dh?iram|th?iram)|शाम|रात|night|tonight|"
        r"raat|maalai|malai",
        r"மாலை|இரவு|சாயங்கால|சாயந்திர|சாயந்தர",
    ),
}
ANY_SLOT = matcher(
    r"any ?time|whenever|kabhi bhi|kisi bhi (?:time|samay)|कभी भी|किसी भी समय|eppo venalum",
    r"எப்போது வேண்டுமானாலும்|எந்த நேரமும்",
)

# Monday first, like weekday() in dates.py.
WEEKDAYS = [
    matcher(r"monday|mon|somvar|somwar|सोमवार", r"திங்கள்|திங்கட்"),
    matcher(r"tuesday|tue|tues|mangalvar|mangalwar|मंगलवार", r"செவ்வாய்"),
    matcher(r"wednesday|wed|budhvar|budhwar|बुधवार", r"புதன்"),
    matcher(r"thursday|thu|thurs|guruvar|guruwar|veervar|गुरुवार|वीरवार", r"வியாழ"),
    matcher(r"friday|fri|shukravar|shukrawar|शुक्रवार", r"வெள்ளி"),
    matcher(r"saturday|sat|sh?ani[vw]aa?r|शनिवार", r"சனி"),
    matcher(r"sunday|ravivar|raviwar|itvaar|itwar|रविवार|इतवार", r"ஞாயிறு|ஞாயிற்று"),
]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
COUNT = {
    "one": 1, "two": 2, "three": 3, "four": 4, "ek": 1, "do": 2, "teen": 3, "char": 4,
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4,
}  # fmt: skip

DAY_AFTER = matcher(
    r"day after(?: tomorrow| tmrw)?|overmorrow|parso|parson|parsoon|परसों|परसो|na+lai(?:k?ku)? maru ?na+l",
    r"நாளை ?மறு|நாளைக்கு ?மறு|மறுநாள்|நாளன்னைக்கு",
)
TOMORROW = matcher(
    r"tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|2moro|kal|kl|कल|na+lai(?:k?ku)?|na+laikku",
    r"நாளை",
)
TODAY = matcher(r"today|tonight|aaj|आज|indru|innaik?ku", r"இன்று|இன்றே|இன்னைக்கு")

IN_DAYS = regex.compile(
    r"(\d|[\p{L}\p{M}]+) (?:days?|din|दिन|நாள்|நாட்கள்)"
    r"(?: later| from now| baad| ke baad| के बाद| बाद|களில்|கழித்து)?",
    regex.IGNORECASE,
)
MONTH = "|".join(MONTHS)
NAMED_DATE = regex.compile(  # "24 Dec" or "Dec 24"
    rf"(\d{{1,2}})(?:st|nd|rd|th)? ?(?:of )?({MONTH})[a-z]*|({MONTH})[a-z]* (\d{{1,2}})(?:st|nd|rd|th)?(?!\d)",
    regex.IGNORECASE,
)
NUMERIC_DATE = regex.compile(r"(?<!\d)(\d{1,2})[/-](\d{1,2})(?!\d)")  # "24/12"
DAY_ONLY = regex.compile(  # "24 tarikh" or "24th"
    r"(?<!\d)(\d{1,2})(?:(?:st|nd|rd|th)? ?(?:tarikh|tareekh|तारीख|தேதி|ஆம் தேதி)"
    r"|(?:st|nd|rd|th)(?= ko| morning| afternoon| evening|$))",
    regex.IGNORECASE,
)
KAL = regex.compile(r"(?<!\p{L})kal(?!\p{L})|कल", regex.IGNORECASE)  # Means tomorrow or yesterday.

CLOCK_TIME = regex.compile(  # "7 pm", "7 baje"
    r"(?<!\d)(\d{1,2})(?:[:.]\d\d)? ?(am|pm|a\.m|p\.m|baje|बजे|மணி|o'?clock)", regex.IGNORECASE
)
AROUND_TIME = regex.compile(  # "after 7". The empty group means: no am or pm.
    r"\b(?:after|before|by|around|at) (\d{1,2})(?!\d|\/|-|st|nd|rd|th)()", regex.IGNORECASE
)
AFTER_TIME = regex.compile(r"after \d|ke baad|के बाद|பிறகு|மேல்", regex.IGNORECASE)

DAY_WORD = (
    "kal|aaj|parso|subah|shaam|sham|dopahar|raat|कल|आज|परसों|सुबह|शाम|दोपहर|"
    "naalaikku|naalai|நாளை|இன்று|காலை|மாலை"
)
RULED_OUT = regex.compile(
    rf"((?<!\p{{L}})(?:{DAY_WORD}) (?:ko |को )?(?:nahi|nahin|nhi|नहीं|vendam|illa|வேண்டாம்|இல்லை)) (?=\S)",
    regex.IGNORECASE,
)
GREETING = regex.compile(r"good (?:morning|afternoon|evening|night)", regex.IGNORECASE)
NEW_WISH = regex.compile(
    r"(?<!(?:not|don't|dont|never|can't|won't)(?: \S+)?) (?=(?:come|deliver|bring|send it)\b)", regex.IGNORECASE
)
CLAUSE_END = regex.compile(
    r"[,;!?।\n]|\.(?!\d)|(?<!\p{L})(?:but|instead|lekin|magar|लेकिन|मगर)(?!\p{L})|ஆனால்", regex.IGNORECASE
)
LEADING_NO = regex.compile(r"^(?:no|nahi|nahin|नहीं|actually) (?=\S)", regex.IGNORECASE)


def parse_schedule(text: str, today: str) -> tuple[str | None, str | None]:
    """
    Returns the date and the slot, None for what is not mentioned. Days the customer rules out ("not tomorrow")
    are skipped. "Kal subah nahi, shaam ko" keeps tomorrow and takes the evening.
    """
    date = slot = refused_date = refused_slot = None
    for clause in _split_clauses(text):
        clause_date, clause_slot = _find_date(clause, today), _find_slot(clause)
        if NEGATIVE.search(clause):
            if clause_date or clause_slot:
                refused_date, refused_slot = clause_date, clause_slot
            continue
        date = clause_date or date
        slot = clause_slot or slot
    if slot and not date and refused_date and refused_slot:
        date = refused_date
    return date, slot


def _split_clauses(text: str) -> list[str]:
    text = GREETING.sub(" ", text)
    # "not home tomorrow come on Saturday" -> two clauses, but "do not come" stays whole.
    text = NEW_WISH.sub(", ", text)
    # "kal nahi parso" -> "kal nahi, parso".
    text = RULED_OUT.sub(r"\1, ", text)
    clauses = [LEADING_NO.sub("", clause.strip()) for clause in CLAUSE_END.split(text)]
    return [clause for clause in clauses if clause]


def _find_date(clause: str, today: str) -> str | None:
    in_days = IN_DAYS.search(clause)
    if in_days:
        number = in_days[1].lower()
        count = int(number) if number.isdigit() else COUNT.get(number)
        if count:
            return add_days(today, count)
    if DAY_AFTER.search(clause):
        return add_days(today, 2)
    if TOMORROW.search(clause) and not (PAST.search(clause) and KAL.search(clause)):
        return add_days(today, 1)
    if TODAY.search(clause):
        return today

    day, month = _find_day_and_month(clause)
    if day and 1 <= day <= 31:
        for days in range(366):
            date = add_days(today, days)
            if int(date[8:]) == day and (not month or int(date[5:7]) == month):
                return date

    for number, name in enumerate(WEEKDAYS):
        if name.search(clause):
            return add_days(today, (number - weekday(today)) % 7)
    return None


def _find_day_and_month(clause: str) -> tuple[int | None, int | None]:
    if named := NAMED_DATE.search(clause):
        return int(named[1] or named[4]), MONTHS.index((named[2] or named[3]).lower()) + 1
    if numeric := NUMERIC_DATE.search(clause):
        return int(numeric[1]), int(numeric[2])
    if day_only := DAY_ONLY.search(clause):
        return int(day_only[1]), None
    return None, None


def _find_slot(clause: str) -> str | None:
    for slot, words in SLOT_WORDS.items():
        if words.search(clause):
            return slot
    time = CLOCK_TIME.search(clause) or AROUND_TIME.search(clause)
    if not time:
        return SLOTS[0] if ANY_SLOT.search(clause) else None

    hour, half = int(time[1]), time[2].lower()
    is_am, is_pm = half.startswith("a"), half.startswith("p")
    # "7 baje ke baad" or "after 7" means after work, not breakfast.
    if hour in (7, 8) and not is_am and AFTER_TIME.search(clause):
        return "evening"
    if (is_pm and hour < 12) or (not is_pm and not is_am and hour < 7):
        hour += 12
    if hour > 23:
        return None
    return "morning" if hour < 12 else "afternoon" if hour < 16 else "evening"
