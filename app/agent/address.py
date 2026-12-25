"""Finds an address in a message: house and street, landmark, pincode and city."""

from dataclasses import dataclass, field

import regex

from app.agent.schedule import parse_schedule
from app.agent.words import matcher

I = regex.IGNORECASE


@dataclass
class ParsedAddress:
    # The parts we found, out of "line1", "landmark", "pincode" and "city".
    parts: dict = field(default_factory=dict)
    # The message without the address, so "Flat 5" is never read as 5 o'clock.
    rest: str = ""
    # The exact pieces of text to hide from the AI provider.
    spans: list[str] = field(default_factory=list)


NO_LANDMARK = "Not provided"
PHONE = regex.compile(r"(?<!\d)(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)")

MARKER = matcher(
    r"flat|house|h ?no|plot|door|d ?no|block|tower|wing|villa|apartments?|apts?|society|sector|street|road|rd|"
    r"lane|gali|galli|nagar|colony|cross|phase|layout|enclave|vihar|extension|extn|chowk|marg|mohalla|"
    r"residency|heights|building|bldg|makaan|makan|quarters?|salai|theru",
    r"मकान|फ्लैट|फ़्लैट|गली|सेक्टर|रोड|नगर|कॉलोनी|प्लॉट|मंज़िल|தெரு|நகர்|வீடு|வீட்டு எண்|பிளாட்|சாலை|குறுக்கு",
)
LEAD_IN = regex.compile(
    r"^(?:(?:one is|it'?s?|is|my|the|our|full|complete|new|correct|right|actual|address|addr|delivery|deliver|"
    r"change|update|updated|to|please|sorry|yes|haan|this|sahi|poora|pura|naya|mera|hamara|yeh|ye|pata|hai|"
    r"galat|wrong|not|yahan|at|पता|सही|पूरा|नया|मेरा|है|यह|गलत|ग़लत|முகவரி|சரியான|என்|புதிய|தவறு)"
    r"(?![\p{L}\p{M}\p{N}'])|no(?! ?\d)(?!\p{L})|[:\-\s])+",
    I,
)
CITIES = {
    "mumbai": "Mumbai", "bombay": "Mumbai", "delhi": "Delhi", "new delhi": "Delhi", "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru", "pune": "Pune", "lucknow": "Lucknow", "patna": "Patna", "jaipur": "Jaipur",
    "hyderabad": "Hyderabad", "chennai": "Chennai", "madras": "Chennai", "coimbatore": "Coimbatore",
}  # fmt: skip
CITY_BY_PIN = {
    "400": "Mumbai", "110": "Delhi", "560": "Bengaluru", "411": "Pune", "226": "Lucknow", "800": "Patna",
    "302": "Jaipur", "500": "Hyderabad", "600": "Chennai", "641": "Coimbatore",
}  # fmt: skip

# "Please note it down" after an address is not part of the address.
FILLER = matcher(r"(?:likh|note kar) (?:lo|lijiye|do)|note (?:it|this)(?: down)?|लिख (?:लो|लीजिए)")
INTENT = matcher(
    r"yes|no|ok|okay|haan|nahi|cancel|return|wait|stop|don't|dont|kya|why|what|who|हाँ|हां|नहीं|रद्द",
    r"ஆம்|இல்லை|ரத்து|\?",
)

# "Can I get 20% discount?" has a number, but it is no address. "RS Puram" is a place, so "rs" needs an amount.
MONEY = matcher(
    r"rs\.? ?\d+|\d+ ?rs(?= (?:off|kam|less|do|de)|$)|rupees?|rupaye|percent|off|cash|cash ?back|discount\w*|refund\w*|"
    r"coupon|free delivery|muft|sasta|thallupadi",
    r"%|₹|रुपय|रुपए|छूट|प्रतिशत|डिस्काउंट|रिफंड|रिफ़ंड|मुफ़्त|मुफ्त|पैसे वापस|कैशबैक|"
    r"ரூபாய்|தள்ளுபடி|சதவீத|ரீஃபண்ட்|பணத்தை திருப்பி|இலவச",
)

ABBREVIATION = regex.compile(r"\b(h|d|no|st|rd|opp|apt|dr|mr|mrs|nr|bldg|pvt)\.\s*", I)
PIN_LABEL = r"(?:pin ?code|pin|postal code|zip|पिन ?कोड|पिन|பின் ?கோடு|பின்)(?: ?(?:number|no|is|hai|है|:|-))*"
LABELLED_PIN = regex.compile(rf"{PIN_LABEL} ?(\d[\d ]{{1,7}}\d)(?!\d)", I)
SIX_DIGITS = regex.compile(r"(?<![\d/-])(\d{3} \d{3}|\d{6})(?![\d/])")
# "200 rupees" and "₹200" are prices, not wrong pincodes.
NOT_A_PRICE_BEFORE, NOT_A_PRICE_AFTER = r"(?<!(?:₹|\brs\.?) ?)", r"(?! ?(?:%|rs|rupe|rupa|percent|रुप|ரூபா))"
FIVE_OR_SEVEN_DIGITS = regex.compile(
    rf"(?<![\d/-]){NOT_A_PRICE_BEFORE}(\d{{5}}|\d{{7}})(?![\d/]){NOT_A_PRICE_AFTER}", I
)
ANY_NUMBER = regex.compile(rf"(?<!\d){NOT_A_PRICE_BEFORE}(\d{{3,8}})(?!\d){NOT_A_PRICE_AFTER}", I)
LABEL_LEFT_OVER = regex.compile(rf"{PIN_LABEL}(?=\s*(?:,|$))", I)

NO_LANDMARK_WORDS = regex.compile(
    r"no landmark|landmark (?:nahi|nahin|nhi|none|not)(?: hai)?|(?:कोई )?लैंडमार्क नहीं(?: है)?|கிடையாது", I
)
NAMED_LANDMARK = regex.compile(
    r"(?:landmark|लैंडमार्क|லேண்ட்மார்க்)(?: ?(?:is|hai|है|:|-))* ?([^,.;।\n]+)", I
)
LANDMARK_THEN_PLACE = regex.compile(  # "SBI ATM ke paas"
    r"(?P<name>[^,.;।\n]+?) (?:"
    r"(?:ke (?:paas|pass|pas|bagal|nazdeek|najdik)(?: (?:mein|me))?(?!\p{L})"
    r"|के (?:पास|बगल|नज़दीक|नजदीक)(?: में)?|அருகில்|பக்கத்தில்)"
    r"|(?P<opposite>ke (?:samne|saamne)|के सामने|எதிரில்)"
    r"|(?P<behind>ke (?:peeche|piche|pichhe)|के पीछे|பின்னால்))",
    I,
)
PLACE_THEN_LANDMARK = regex.compile(  # "near SBI ATM"
    r"(?<!\p{L})(near(?: to|by)?|next to|beside|close to|opposite|opp|behind|in front of) ([^,.;।\n]+)", I
)
LANDMARK_END = regex.compile(r"(?<!\p{L})(?:please|deliver|come|tomorrow|today|thanks|kal|aaj)(?!\p{L})", I)
SENTENCE_END = regex.compile(r"[;।!?\n]|\.(?!\d)")


def parse_address(text: str, collecting: bool = False, expect: str | None = None) -> ParsedAddress:
    """
    `collecting`: we have asked for an address, so unlabelled text is probably part of one.
    `expect`: the part we just asked for, "line1", "landmark" or "pincode".
    """
    found = ParsedAddress()
    found.spans += PHONE.findall(text)
    text = PHONE.sub(" ", text)
    text = ABBREVIATION.sub(r"\1 ", text)

    text = _take_pincode(text, found, collecting, expect)
    looks_like_address = MARKER.search(text) and regex.search(r"\d", text)
    if not (collecting or found.parts or looks_like_address or "landmark" in text.lower()):
        found.rest = text
        return found
    text = _take_landmark(text, found)
    found.rest = _take_street_and_city(text, found, collecting)
    _take_bare_reply(found, expect)
    return found


def city_for_pincode(pincode: str) -> str | None:
    return CITY_BY_PIN.get(pincode[:3])


# Each step below saves what it finds in `found` and returns the text that is left.


def _take_pincode(text: str, found: ParsedAddress, collecting: bool, expect: str | None) -> str:
    """Wrong lengths are kept, so we can tell the customer about them."""
    pin = LABELLED_PIN.search(text) or SIX_DIGITS.search(text)
    if not pin and collecting:
        pin = FIVE_OR_SEVEN_DIGITS.search(text)
    if not pin and expect == "pincode":
        pin = ANY_NUMBER.search(text)
    if not pin:
        return text
    found.parts["pincode"] = pin[1].replace(" ", "")
    found.spans.append(pin[1])
    return LABEL_LEFT_OVER.sub("", text.replace(pin[0], ",", 1), count=1)


def _take_landmark(text: str, found: ParsedAddress) -> str:
    if NO_LANDMARK_WORDS.search(text):
        found.parts["landmark"] = NO_LANDMARK
        return NO_LANDMARK_WORDS.sub(",", text, count=1)

    prefix = ""
    if match := NAMED_LANDMARK.search(text):
        whole = match[0]
        name = regex.sub(r"^near ", "", match[1], flags=I)
    elif match := LANDMARK_THEN_PLACE.search(text):
        # "Flat 302 Shanti Apts SBI ATM ke paas" without commas: the landmark follows the last number.
        name = regex.sub(r"^.*\d\S*\s+", "", match["name"])
        name = LEAD_IN.sub("", name)
        whole = match[0][len(match["name"]) - len(name) :]
        prefix = "Opposite " if match["opposite"] else "Behind " if match["behind"] else ""
    elif match := PLACE_THEN_LANDMARK.search(text):
        whole, name = match[0], match[2]
        place = match[1].lower()
        prefix = "Opposite " if place.startswith(("opp", "in front")) else "Behind " if place == "behind" else ""
    else:
        return text

    name = _clean(LANDMARK_END.split(name)[0])
    if not name:
        return text
    found.parts["landmark"] = prefix + name
    found.spans.append(name)
    return text.replace(whole, ",", 1)


def _take_street_and_city(text: str, found: ParsedAddress, collecting: bool) -> str:
    """The street goes from the first part with a house number to the end of that list."""
    rest = []
    for sentence in SENTENCE_END.split(text):
        street = []
        for raw in sentence.split(","):
            part = _clean(LEAD_IN.sub("", _clean(raw)))
            if not part:
                if _clean(raw):
                    rest.append(raw)
                continue
            if part.lower() in CITIES:
                found.parts["city"] = CITIES[part.lower()]
                continue
            # Dates and discounts have numbers too, but they are not a street.
            other_topic = _is_about_time(part) or _is_about_money(part)
            has_number, marked = regex.search(r"\d", part), MARKER.search(part)
            starts = has_number and (marked or collecting) and not other_topic
            continues = (
                street
                and not other_topic
                and not INTENT.search(part)
                and not FILLER.search(part)
                and len(part.split(" ")) <= 6
            )
            if starts or continues:
                street.append(part)
            else:
                rest.append(raw)
        line = ", ".join(street)
        if len(line) > len(found.parts.get("line1", "")):
            found.parts["line1"] = line
            found.spans += street
    return ", ".join(rest).strip()


def _take_bare_reply(found: ParsedAddress, expect: str | None) -> None:
    """A bare reply to "what is the landmark?" or "what is the house number?"."""
    reply = _clean(LEAD_IN.sub("", found.rest))
    if not reply or expect not in ("landmark", "line1") or found.parts.get(expect):
        return
    if _is_about_time(reply) or _is_about_money(reply) or INTENT.search(reply):
        return
    if expect == "line1" and len(reply.split(" ")) == 1:
        return
    found.parts[expect] = reply
    found.spans.append(reply)
    found.rest = ""


def _is_about_time(text: str) -> bool:
    text = regex.sub(r"\d+[/-]\d+", "", text)
    any_day = "2026-01-01"  # We only want to know if there is a date, not which one.
    return any(parse_schedule(text, any_day))


def _is_about_money(text: str) -> bool:
    """ "20% discount", but not "Shop 4, Off Hill Road"."""
    return bool(MONEY.search(text)) and not MARKER.search(text)


def _clean(text: str) -> str:
    text = regex.sub(r"\s+", " ", text)
    return regex.sub(r"^[\s,:;.\-]+|[\s,:;.\-]+$", "", text)
