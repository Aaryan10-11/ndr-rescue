"""Removes personal data before text leaves our server for the AI provider."""

import regex

from app.agent.address import PHONE, parse_address
from app.agent.words import matcher, normalise


def mask_personal_data(message: str, name: str, line1: str) -> str:
    """`name` and `line1` are what we already know about the customer."""
    text = normalise(message)
    text = regex.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "[EMAIL]", text)
    text = regex.sub(r"[\w.-]{2,}@[a-z]{2,}", "[UPI]", text, flags=regex.IGNORECASE)
    text = PHONE.sub("[PHONE]", text)

    # Longest first, so a short piece cannot break up a longer one.
    for span in sorted([line1, *parse_address(text).spans], key=len, reverse=True):
        if len(span) > 2:
            text = regex.sub(regex.escape(span), "[ADDRESS]", text, flags=regex.IGNORECASE)
    for part in name.split():
        if len(part) > 2:
            text = matcher(regex.escape(part)).sub("[NAME]", text)
    # Anything numeric that is left and long enough to identify someone.
    return regex.sub(r"\d(?:[ -]?\d){3,}", "[NUMBER]", text)
