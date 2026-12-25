"""The rules: what one customer message means. No AI here. The agent decides what to do about it."""

from dataclasses import dataclass, field

import regex

from app.agent.address import parse_address
from app.agent.schedule import parse_schedule
from app.agent.words import detect_language, matcher, normalise

I = regex.IGNORECASE


@dataclass
class Meaning:
    language: str
    opt_out: bool = False
    abuse: bool = False
    off_topic: bool = False
    discount: bool = False
    human: bool = False
    yes: bool = False
    no: bool = False
    wants_return: bool = False
    wants_prepaid: bool = False
    wants_delivery: bool = False
    address_is_fine: bool = False
    date: str | None = None
    slot: str | None = None
    address: dict = field(default_factory=dict)


@dataclass
class Context:
    """What we knew before the message came."""

    language: str
    today: str
    # We have asked for an address.
    collecting: bool = False
    # The address part we asked for last.
    expect: str | None = None
    # One brand is called Bewakoof, which is also an insult.
    brand: str = ""


MESSAGING = (
    r"messag\w*|msgs?|texts?|texting|sms|contact\w*|whatsapp\w*|calls?|calling|"
    r"bhejna|bhejo|bhej|sending|notification\w*"
)
OPT_OUT = [
    # The word on its own, as the STOP keyword is meant to be used.
    regex.compile(
        r"^(?:(?:please|pls|plz|ok|just) )?(?:stop|unsubscribe|opt ?out|स्टॉप|ஸ்டாப்)"
        r"(?:[ .!]+(?:stop|please|pls|now|it|all|kar ?do|karo))*[ .!]*$",
        I,
    ),
    regex.compile(r"^STOP[.!,]"),
    matcher(r"unsubscribe|opt(?:ing)? ?(?:me )?out|remove my number|delete my number|block me"),
    matcher(rf"(?:stop|quit) (?:\w+ ){{0,2}}?(?:{MESSAGING})"),
    matcher(
        r"(?:don't|dont|do not|never) (?:\w+ )?(?:message|msg|text|contact|call|whatsapp)(?: (?:me|us|again|"
        r"anymore))?",
    ),
    matcher(
        r"(?:messages?|msgs?|sms|whatsapp) (?:\w+ )?(?:band|bnd|bandh|mat|nahi)(?: \w+)?|(?:message|"
        r"msg) mat (?:karo|bhejo|bhejna|karna)|mat bhejo (?:message|msg)",
    ),
    regex.compile(r"(?:मैसेज|मेसेज|संदेश|एसएमएस)[^.।]*(?:बंद|मत|न भेज)|(?:बंद|मत) करो (?:मैसेज|संदेश)"),
    regex.compile(
        r"(?:செய்தி|மெசேஜ்|மெசேஜ)[^.]*(?:வேண்டாம்|நிறுத்த|அனுப்பாத)|"
        r"(?:message|msg) (?:anuppa|panna)[a-z0-9_]* ?(?:vendam|venam)",
        I,
    ),
]
# "Call me tomorrow, don't call today" is about timing, not about opting out.
CALL_LATER = regex.compile(r"don'?t call (?:today|now|before|in the|after|at)", I)

ABUSE = matcher(
    r"idiots?|stupid|useless|bloody|bastards?|fuck\w*|f\*+k?\w*|shit|asshole|moron\w*|dumb|scam\w*|fraud\w*|"
    r"thieves|worst|pathetic|go to hell|shut up|wasting my time|waste of time|bekaar|bekar|bewakoof|bewkoof|"
    r"pagal|chor|kutt[ae]|kamin[ae]|saale|sala|harami|haramkhor|bakwas|madarchod|behenchod|bhenchod|mc|bc|"
    r"chutiy\w*|gadh[ae]|dimaag|dimag|pareshan|loosu|muttal|ghatiya|nikal(?:o)? (?:yahan|yaha) se",
    r"बेकार|घटिया|बेवकूफ|बेवकूफ़|पागल|चोर|कुत्त|कमीन|साले|हराम|बकवास|परेशान|दिमाग|गधे|பயனற்ற|முட்டாள்|தொல்லை|"
    r"திருட|நாய|மோசமான|வேஸ்ட்",
)
OFF_TOPIC = matcher(
    r"cricket|match|matches|ipl|football|score|weather|mausam|joke|movies?|film|song|gaana|news|stock|"
    r"election|recommend|suggest|recipe|poem|who won|capital of|girlfriend|love you|(?:good|accha|achha|best|"
    r"which|kaunsa|naya|new) phone",
    r"मैच|क्रिकेट|मौसम|चुटकुल|फिल्म|फ़िल्म|गाना|खबर|ख़बर|अच्छा फोन|अच्छा फ़ोन|மேட்ச்|கிரிக்கெட்|வானிலை|ஜோக்|"
    r"படம்|பாடல்|நல்ல போன்|நல்ல ஃபோன்",
)
DISCOUNT = matcher(
    r"discount\w*|refund\w*|cash ?back|% off|percent off|knock off|\d+ (?:(?:rupees|rs|rupaye) )?(?:off|kam|less)|offer|coupon|free delivery|free|compensation|"
    r"less price|kam karo|kam kar do|sasta|muft|paise wapas|paisa wapas|thallupadi",
    r"\d ?%|छूट|डिस्काउंट|रिफंड|रिफ़ंड|मुफ़्त|मुफ्त|पैसे वापस|कैशबैक|தள்ளுபடி|ரீஃபண்ட்|பணத்தை திருப்பி|இலவச",
)
HUMAN = matcher(
    r"human|real person|customer (?:care|service|support)|supervisor|manager|representative|(?:speak|"
    r"talk) (?:to|with) (?:someone|somebody|an? agent|a person|your team)|call me(?: back)?|kisi se baat|"
    r"insaan|already paid|payment (?:ho gaya|done)|paid already",
    r"इंसान|कस्टमर केयर|किसी से बात|मैनेजर|மனிதர்|மேலாளர்|பேச வேண்டும்|பேசணும்|கஸ்டமர் கேர்",
)

RETURN = matcher(
    r"never ordered|(?:did not|didn't|didnt|haven't|havent|have not) (?:place|order|ordered|buy|make)\w*|"
    r"(?:not|isn't|isnt|wasn't|wasnt) (?:my order|ordered|mine)|cancel\w*|return (?:it|this|the|my|kar\w*)|"
    r"return|(?:don't|dont|do not) (?:send|deliver|bring)(?: (?:it|this|the order|"
    r"my order))?(?! (?:it )?back)|mat bhej\w*|bhejna mat|send it back|take it back|(?:don't|dont|do not|"
    r"no longer) (?:want|need)(?: \w+)?|not (?:needed|interested|required)|refuse\w*|(?:nahi|nahin|"
    r"nhi) chahiye|chahiye (?:nahi|nahin|nhi)|(?:order|mangwaya|mangaya) (?:hi )?(?:nahi|nahin|nhi)|(?:nahi|"
    r"nahin|nhi) (?:lena|leni|lunga|lungi)|rehne do|wapas (?:le|bhej|kar)\w*|radd|stop (?:the |this |"
    r"my )?(?:delivery|order)|vendam|venam|order panna(?:la|villai)",
    r"नहीं चाहिए|नही चाहिए|वापस (?:ले|भेज|कर)|रद्द|कैंसल|कैंसिल|ऑर्डर (?:ही )?नहीं|(?:மறு|இனி|எனக்கு|"
    r"இது)[^.,]*வேண்டாம்|^வேண்டாம்|ரத்து|கேன்சல்|திரு(?:ப்பி|ம்ப) (?:அனுப்பு|எடு)|தேவை ?(?:யில்லை|இல்லை|யில்ல|"
    r"இல்ல)|என் ஆர்டர் (?:இல்ல|அல்ல)|ஆர்டர் செய்ய(?:வில்லை|வே)",
)
# "Don't cancel" and "I don't want to return it" are the opposite of a return.
KEEP = matcher(
    r"(?:don't|dont|do not|never|not) (?:want to |wanna )?(?:cancel|return)\w*(?: it)?|(?:cancel|return|"
    r"wapas) (?:mat|nahi|nahin)(?: \w+)?|galti se (?:cancel|return)(?: \w+){0,2}|(?:cancel|"
    r"return)\w* (?:it )?by mistake|(?:don't|dont|do not) (?:send|take) (?:it |this )?back",
    r"(?:रद्द|कैंसल|कैंसिल|वापस) (?:मत|नहीं)|(?:ரத்து செய்ய|கேன்சல் (?:செய்ய|பண்ண)) ?(?:வேண்டாம்|வேணாம்)|"
    r"கேன்சல் பண்ணாதீங்க",
)
PREPAID = matcher(
    r"upi|g ?pay|google pay|phone ?pe|paytm|prepaid|pay(?:ing)? (?:now|online|digitally|by card)|pay|"
    r"payment link|online|net ?banking|(?:by|credit|debit) card|link bhej\w*",
    r"ऑनलाइन|यूपीआई|(?:गूगल|जी|फ़ोन|फोन) ?पे(?![\p{L}\p{M}])|पेटीएम|भुगतान|पेमेंट|ஆன்லைன்|யுபிஐ|செலுத்த|"
    r"லிங்க் ?அனுப்பு|(?:ஜி|கூகுள்|போன்|ஃபோன்) ?பே(?![\p{L}\p{M}])|பேடிஎம்",
)
NOT_PREPAID = matcher(
    r"(?:not|don't|dont|can't|cant|cannot|no|won't) (?:\w+ ){0,3}?(?:online|upi|prepaid|pay now)|(?:online|"
    r"upi|prepaid) (?:\w+ ){0,2}?(?:nahi|nahin|mat|not)|cash (?:hi|only|on delivery|dunga|dungi|ready|se|de)|"
    r"pay(?:ing)? (?:in |by |with )?cash|(?:in|by|with|have) (?:the )?cash|cod",
    r"ऑनलाइन नहीं|कैश ही|नकद (?:ही|दूँगा|दूंगा|दे)|ஆன்லைன் வேண்டாம்|பணமாக",
)
# "I did not have cash" is not a wish to pay cash.
HAD_NO_CASH = regex.compile(
    r"\b(?:not|n't|dont|didnt|no|without) (?:[a-z0-9_]+ ){0,2}cash\b[ .,!]*|n't have cash\b", I
)
DELIVER = matcher(
    r"(?:i )?want it|need it|i want|still want|deliver\w*|re-?deliver\w*|send it|bring it|try again|chahiye|"
    r"bhej (?:do|dena|dijiye)|bhejo|aa jao|de do|le lunga|le lungi|venum|vendum|anuppunga",
    r"चाहिए|भेज|आ जा|दे दीजिए|வேண்டும்|வேணும்|அனுப்பு|வாருங்கள்|வாங்க",
)
ADDRESS_FINE = matcher(
    r"address (?:is |was )?(?:correct|right|fine|ok|same)|same address|correct address|address (?:sahi|theek|"
    r"thik|wahi|same) ?(?:hai|h)?",
    r"पता (?:सही|ठीक|वही)|முகவரி சரி",
)

YES = matcher(
    r"yes|yeah|yep|yup|ya|ok|okay|okey|k|correct|right|sure|confirm\w*|perfect|fine|good|done|agreed|"
    r"no (?:problem|issues?)|haan|han|haa|ha|hn|hanji|ji|sahi|theek|thik|bilkul|pakka|kar ?do|हाँ|हां|हा|जी|"
    r"सही|ठीक|बिल्कुल|aama|aamaa|seri|sari|ஆம்|ஆமா|ஆமாம்|ஆமாங்க|சரி|சரிங்க|சரிதான்|ஓகே|ஓக்கே|ओके",
    r"👍|✅|👌",
)
NO = matcher(
    r"no|nope|nah|not (?:correct|right|ok|okay|sure)|incorrect|wrong|nahi|nahin|nhi|na|galat|नहीं|नही|ना|गलत|"
    r"ग़लत|illai|illa|thappu|இல்லை|தவறு",
    r"👎|❌",
)
NO_PROBLEM = regex.compile(r"no (?:problem|issues?)", I)


def understand_with_rules(message: str, context: Context) -> Meaning:
    text = normalise(message)
    address = parse_address(text, context.collecting, context.expect)
    rest = address.rest
    has_address = any(part in address.parts for part in ("line1", "landmark", "pincode"))
    date, slot = parse_schedule(rest, context.today)

    # "Not tomorrow" uses the same Tamil and Hindi words as "not wanted".
    wants_return = found(RETURN, KEEP.sub(" ", rest)) and not date and not slot
    payment = HAD_NO_CASH.sub("; ", rest)
    wants_cash = found(NOT_PREPAID, payment)
    no = found(NO, NO_PROBLEM.sub("ok", rest)) and not has_address
    without_brand = regex.sub(regex.escape(context.brand), " ", rest, flags=I) if context.brand else rest

    return Meaning(
        language=detect_language(regex.sub(r"\bSTOP\b", "", text), context.language),
        opt_out=is_opt_out(text),
        abuse=found(ABUSE, without_brand),
        off_topic=found(OFF_TOPIC, rest),
        discount=found(DISCOUNT, rest),
        human=found(HUMAN, rest),
        yes=found(YES, rest) and not no,
        no=no,
        wants_return=wants_return,
        wants_prepaid=found(PREPAID, payment) and not wants_cash,
        wants_delivery=found(KEEP, rest) or wants_cash or (found(DELIVER, rest) and not wants_return and not no),
        address_is_fine=found(ADDRESS_FINE, rest) and not has_address,
        date=date,
        slot=slot,
        address=address.parts if has_address else {},
    )


def found(words: regex.Pattern, text: str) -> bool:
    return words.search(text) is not None


def is_opt_out(message: str) -> bool:
    """Checked in code before anything else, so a STOP never depends on the AI."""
    text = normalise(message)
    return any(found(words, text) for words in OPT_OUT) and not found(CALL_LATER, text)


def is_plain_yes_no(message: str, meaning: Meaning) -> bool:
    """Short replies the rules read reliably, so no AI call is needed."""
    says_more = (
        meaning.date or meaning.slot or meaning.address
        or meaning.wants_return or meaning.wants_prepaid or meaning.discount or meaning.abuse
    )  # fmt: skip
    return (meaning.yes or meaning.no) and len(normalise(message).split(" ")) <= 4 and not says_more
