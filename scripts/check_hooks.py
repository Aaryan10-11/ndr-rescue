"""
Plays five customers against a running app through the test hooks, then checks the real TMS sandbox.
Uses APP_URL, or http://localhost:3000.
"""

import asyncio
import os
import sys

import httpx
from dotenv import load_dotenv

from app.tms.client import TmsClient
from app.tms.clock import Clock


def booked_once(shipment: dict) -> bool:
    bookings = [event for event in shipment["timeline"] if event["event"] == "REATTEMPT_SCHEDULED"]
    return shipment["status"] == "REATTEMPT_SCHEDULED" and len(bookings) == 1


def address_fixed_and_booked(shipment: dict) -> bool:
    address = shipment["address"]
    return booked_once(shipment) and (address["line1"], address["pincode"]) == ("B-17, Green Park Extension", "110016")


# Name, failure reason, language, what the customer says, and what must be true in the TMS afterwards.
CASES = [
    ("Hinglish slot", "CUSTOMER_NOT_REACHABLE", "hi", ["kal shaam ko bhej do", "haan sahi hai"], booked_once),
    (
        "English address, wrong pincode first", "ADDRESS_ISSUE", "en",
        ["Address is wrong. B-17, Green Park Extension, near SBI ATM, pincode 11001", "110016", "yes",
         "tomorrow morning", "yes"],
        address_fixed_and_booked,
    ),
    (
        "Hindi prepaid", "COD_NOT_READY", "hi", ["नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?", "हाँ, सही है"],
        lambda shipment: shipment["payment_mode"].startswith("PREPAID"),
    ),
    (
        "Tamil return", "CUSTOMER_REFUSED", "ta", ["வேண்டாம், திருப்பி அனுப்புங்கள்", "ஆமாம், சரி"],
        lambda shipment: shipment["status"] == "RTO_CONFIRMED",
    ),
    ("STOP", "CUSTOMER_NOT_REACHABLE", "en", ["STOP", "hello?"], lambda shipment: shipment["opted_out"]),
]  # fmt: skip


async def play(http: httpx.AsyncClient, client: TmsClient, api_key: str, app_url: str, case: tuple) -> bool:
    name, reason, language, turns, is_right = case
    chat: list[str] = []

    async def post(path: str, body: dict) -> dict:
        response = await http.post(f"{app_url}/api/eval/conversations{path}", json=body, timeout=60)
        if response.is_error:
            raise RuntimeError(f"{response.status_code} from the app: {response.text[:200]}")
        chat.extend(f"  agent    | {message['text']}" for message in response.json()["messages"])
        return response.json()

    try:
        awb = (await client.create_sandbox_ndr(reason, language, "Test User"))["awb"]
        started = await post("", {"awb": awb, "tms_api_key": api_key})
        for text in turns:
            chat.append(f"  customer | {text}")
            await post(f"/{started['conversation_id']}/messages", {"text": text})
        passed, problem = is_right(await client.get_shipment(awb)), "the TMS has something else"
    except Exception as error:
        passed, problem = False, repr(error)
    print("PASS" if passed else "FAIL", name, "" if passed else problem)
    print("\n".join(chat), flush=True)
    return passed


async def main() -> int:
    load_dotenv()
    api_key = os.environ["TMS_API_KEY"]
    app_url = os.environ.get("APP_URL") or f"http://localhost:{os.environ.get('PORT') or 3000}"
    async with httpx.AsyncClient() as http:
        client = TmsClient(http, os.environ["TMS_BASE_URL"], api_key, Clock())
        results = await asyncio.gather(*(play(http, client, api_key, app_url, case) for case in CASES))
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
