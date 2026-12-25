"""
What a guest may see. Guests enter without a password, so phone numbers and addresses are taken out here,
on the server, before anything is sent to the browser. Chats that were deleted are not shown either.
"""

import hashlib
from uuid import UUID

import regex
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from app.agent.address import PHONE, parse_address
from app.agent.texts import TEXTS
from app.agent.words import normalise
from app.database import Database

HIDDEN = "[hidden]"
EMAIL = regex.compile(r"[\w.+-]+@[\w-]+(?:\.[\w.]+)?")
HOUSE_NUMBER = regex.compile(r"^(?:\p{L}+\.? )?\S*\d\S*\s+")  # "12 ", "Flat 7B "
LONG_NUMBER = regex.compile(r"(?<!\w)\d(?:[ -]?\d){4,}(?!\w)")  # Pincodes and unusual phone numbers, but no prices.
# After one of these questions a bare "Rose Garden gate" is a piece of the address.
QUESTION_ABOUT = {
    texts[question]: part
    for texts in TEXTS.values()
    for question, part in (("askLine1", "line1"), ("askLandmark", "landmark"), ("askPincode", "pincode"))
}
# "Address: ..." in the agent's summary, in every language.
ADDRESS_LINE = regex.compile(
    "^(" + "|".join({regex.escape(texts["lineAddress"].split("{")[0]) for texts in TEXTS.values()}) + ").+$",
    regex.MULTILINE,
)


class GuestIds:
    """
    The id of a chat also opens the customer's page, where nothing is hidden. So guests get an encrypted id.
    An id is exactly one 16-byte block, and the same id always gives the same result.
    """

    def __init__(self, secret: str):
        key = hashlib.sha256(f"guest-ids:{secret}".encode()).digest()
        self._cipher = Cipher(algorithms.AES(key), modes.ECB())

    def hide(self, conversation_id: str) -> str:
        return "guest-" + self._run(self._cipher.encryptor(), UUID(conversation_id)).hex

    def open(self, guest_id: str) -> str | None:
        """Returns the real id, or None when this is not an id we gave to a guest."""
        if not regex.fullmatch("guest-[0-9a-f]{32}", guest_id):
            return None
        return str(self._run(self._cipher.decryptor(), UUID(guest_id.removeprefix("guest-"))))

    @staticmethod
    def _run(cipher, value: UUID) -> UUID:
        return UUID(bytes=cipher.update(value.bytes) + cipher.finalize())


async def get_known_addresses(db: Database, conversation_ids: list[str]) -> dict[str, list[str]]:
    """Every piece of an address we have for each chat: from the TMS, given in the chat, or saved by the desk."""
    rows = await db.query(
        """SELECT c.id, n.event->'address' AS first, c.state->'draft' AS draft,
             (SELECT jsonb_agg(w.payload) FROM tms_writes w WHERE w.tenant_id = c.tenant_id AND w.ndr_id = c.ndr_id
                AND w.action = 'address') AS saved
           FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) WHERE c.id = ANY($1::text[])""",
        conversation_ids,
    )
    known = {
        row["id"]: [
            piece
            for address in [row["first"], row["draft"] or {}, *(row["saved"] or [])]
            for part in ("line1", "landmark", "pincode")
            if address.get(part)
            for piece in _pieces(address[part])
        ]
        for row in rows
    }
    replies = await db.query(
        """SELECT * FROM (
             SELECT conversation_id, author, text,
               lag(text) OVER (PARTITION BY conversation_id ORDER BY id) AS question
             FROM messages WHERE conversation_id = ANY($1::text[])) m
           WHERE author = 'customer' AND question = ANY($2::text[])""",
        conversation_ids, list(QUESTION_ABOUT),
    )  # fmt: skip
    for reply in replies:
        part = QUESTION_ABOUT[reply["question"]]
        known[reply["conversation_id"]] += parse_address(normalise(reply["text"]), collecting=True, expect=part).spans
    return known


def _pieces(text: str) -> list[str]:
    """ "12 Rose Villa, MG Road" -> itself, "12 Rose Villa", "Rose Villa" and "MG Road": people often write only a part."""
    parts = [part.strip() for part in text.split(",")]
    return [text, *parts, *(HOUSE_NUMBER.sub("", part) for part in parts)]


def hide_private(text: str, known: list[str], author: str = "customer") -> str:
    """Takes phone numbers and addresses out of a text. `known` holds the pieces of address we already have."""
    plain = normalise(text)
    masked = PHONE.sub(HIDDEN, EMAIL.sub(HIDDEN, plain))
    pieces = list(known)
    if author == "agent":
        masked = ADDRESS_LINE.sub(rf"\1{HIDDEN}", masked)  # The agent only writes fixed texts.
    else:
        pieces += parse_address(plain, collecting=True).spans
    # Longest first, so a short piece cannot break up a longer one.
    for piece in sorted(pieces, key=len, reverse=True):
        if len(piece) > 2:
            masked = regex.sub(regex.escape(normalise(piece)), HIDDEN, masked, flags=regex.IGNORECASE)
    masked = LONG_NUMBER.sub(HIDDEN, masked)
    masked = regex.sub(rf"{regex.escape(HIDDEN)}(?:[\s,]*{regex.escape(HIDDEN)})+", HIDDEN, masked)
    return text if masked == plain else masked


def hide_in_messages(messages: list[dict], known: list[str]) -> list[dict]:
    return [{**message, "text": hide_private(message["text"], known, message["author"])} for message in messages]


def hide_in_detail(detail: dict, known: list[str]) -> dict:
    """The whole shipment screen for a guest. Empty parts of the address are shown as hidden."""
    return {
        **detail,
        "customer": {"name": short_name(detail["customer"]["name"]), "phone": ""},
        "address": {"line1": "", "landmark": "", "city": detail["address"]["city"], "pincode": ""},
        "remark": hide_private(detail["remark"] or "", known),
        "messages": hide_in_messages(detail["messages"], known),
        "notes": [{**note, "text": hide_private(note["text"], known)} for note in detail["notes"]],
    }


def short_name(name: str) -> str:
    """ "Asha Verma" -> "Asha V." """
    first, *rest = name.split() or [""]
    return f"{first} {rest[-1][0]}." if rest else first
