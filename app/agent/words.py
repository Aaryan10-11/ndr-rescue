"""Finding words in English, Hinglish, Hindi and Tamil messages, and telling the language."""

import unicodedata

import regex  # Like `re`, but it knows \p{L} (a letter of any script), which Hindi and Tamil need.


def matcher(whole: str, stems: str = "") -> regex.Pattern:
    """
    `whole` words must stand alone. `stems` may appear inside a longer word,
    which Tamil needs because it adds endings to words.
    """
    alone = rf"(?<![\p{{L}}\p{{M}}\p{{N}}])(?:{whole})(?![\p{{L}}\p{{M}}\p{{N}}])"
    pattern = f"{alone}|{stems}" if stems else alone
    return regex.compile(pattern.replace(r"\w", "[a-z0-9_]"), regex.IGNORECASE)


def normalise(text: str) -> str:
    """Same characters for the same text: 0-9 digits, plain quotes, single spaces."""
    text = unicodedata.normalize("NFC", text)
    text = regex.sub(r"[\u200B-\u200D\uFEFF]", "", text)  # Invisible characters.
    text = regex.sub(r"\d", lambda digit: str(int(digit[0])), text)  # Hindi and Tamil digits too.
    text = regex.sub(r"[’‘]", "'", text)
    return regex.sub(r"[^\S\n]+", " ", text).strip()


# Languages are "en", "hinglish", "hi" and "ta".


def _word_list(words: str) -> regex.Pattern:
    return regex.compile(rf"(?<![a-z])({words})(?![a-z])", regex.IGNORECASE)


HINGLISH = _word_list(
    r"hai|hain|nahi|nahin|nhi|mera|meri|mujhe|main|mein|kal|parso|parson|subah|shaam|dopahar|bhej|bhejo|bhejna|"
    r"karo|kardo|karna|kar|haan|han|haa|ji|theek|thik|sahi|galat|ghar|chahiye|kya|kyun|aur|lekin|abhi|baad|baje|"
    r"aao|aana|aaj|paas|wapas|paisa|paise|kaun|kab|bhai|bhaiya|tum|aap|ko|se|pe|tha|thi|raha|rahi|lunga|lungi|"
    r"dunga|mat|band|hoon|hun|hu|wala|liye|toh|bhi|achha|accha|ek|jao|kiya|mangwaya|order nahi"
)
TANGLISH = _word_list(
    r"venum|vendam|venam|naalai|naalaikku|nalaikku|nalaiku|seri|aama|aamaa|illai|illa|pannunga|panna|kaalai|"
    r"maalai|madhiyam|anuppunga|varunga|vaanga|enakku|nandri|innaiku|innaikku|panam|enna|epdi"
)
ENGLISH = _word_list(
    r"the|is|are|was|were|it|this|that|please|want|deliver|delivery|tomorrow|today|yes|correct|not|don't|i|my|"
    r"you|can|will|would|come|send|morning|afternoon|evening|after|what|when|why|how|never|wrong|address|pay|"
    r"cancel|return|thanks|thank|and|to|for|me|have|am"
)


def detect_language(text: str, current: str) -> str:
    """The language of this message, or the current one when there is too little to tell."""
    if regex.search(r"\p{Script=Tamil}", text):
        return "ta"
    if regex.search(r"\p{Script=Devanagari}", text):
        return "hi"

    def count(words: regex.Pattern) -> int:
        return len({word.lower() for word in words.findall(text)})

    tamil, hindi, english = count(TANGLISH), count(HINGLISH), count(ENGLISH)
    if tamil > 0 and tamil >= hindi:
        return "ta"
    if hindi > 0 and hindi * 2 >= english:
        return "hinglish"
    # One English word ("ok", "yes") does not mean the customer changed language.
    if english > 0 and (current == "en" or len(text.split(" ")) > 2):
        return "en"
    return current


NORTH = {"delhi", "lucknow", "patna", "jaipur", "mumbai"}
TAMIL_NADU = {"chennai", "coimbatore"}


def starting_language(preferred: str | None, city: str) -> str:
    """First message only: the TMS language if there is one, otherwise a guess from the city."""
    if preferred in ("hi", "ta", "en", "hinglish"):
        return preferred
    if city.lower() in TAMIL_NADU:
        return "ta"
    return "hinglish" if city.lower() in NORTH else "en"
