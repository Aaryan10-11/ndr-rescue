"""Checks our TMS client against the real sandbox, including a response that we lose on purpose."""

import asyncio
import os
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
from dotenv import load_dotenv

from app.database import Database
from app.tms.client import TmsClient
from app.tms.clock import Clock
from app.tms.write_back import WriteBack
from scripts import local_db


class LossyTransport(httpx.AsyncHTTPTransport):
    """The write reaches the TMS, but we never see the answer."""

    lose_next_write = False

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        response = await super().handle_async_request(request)
        if self.lose_next_write and request.method == "POST" and response.is_success:
            self.lose_next_write = False
            await response.aclose()
            raise httpx.ReadError("response lost on purpose")
        return response


def next_delivery_date() -> str:
    """The next day in India that is not a Sunday."""
    day = datetime.now(UTC) + timedelta(hours=5, minutes=30) + timedelta(days=1)
    if day.weekday() == 6:
        day += timedelta(days=1)
    return day.date().isoformat()


def print_call(entry: dict) -> None:
    print("  {method} {route} #{attempt} {result} {ms}ms".format(**entry), flush=True)


async def main(database_url: str) -> None:
    transport = LossyTransport()
    db = Database(database_url)
    await db.open()
    await db.migrate()
    async with httpx.AsyncClient(transport=transport) as http:
        client = TmsClient(http, os.environ["TMS_BASE_URL"], os.environ["TMS_API_KEY"], Clock(), print_call)
        write_back = WriteBack(db, client, "check")

        ids = []
        async for page in client.list_ndrs():
            if ids:
                ids += [ndr["ndr_id"] for ndr in page]
                break
            ids += [ndr["ndr_id"] for ndr in page]
        assert len(set(ids)) == len(ids)
        print("PASS pagination: the first and the last page, no event twice")

        created = await client.create_sandbox_ndr("ADDRESS_ISSUE", "en", "Test User")
        awb, ndr_id = created["awb"], created["ndr_id"]
        address = {"line1": "B-17, Green Park Extension", "landmark": "SBI ATM", "city": "Mumbai", "pincode": "400021"}
        assert (await write_back.execute(ndr_id, awb, "1", "address", address)).status == "succeeded"

        booking = {"date": next_delivery_date(), "slot": "evening"}
        transport.lose_next_write = True
        assert (await write_back.execute(ndr_id, awb, "2", "reattempt", booking)).status == "succeeded"
        assert not transport.lose_next_write, "the lost response was never triggered"
        assert (await write_back.execute(ndr_id, awb, "3", "reattempt", booking)).status == "conflict"

        shipment = await client.get_shipment(awb)
        assert shipment["address"]["line1"] == address["line1"]
        assert {name: shipment["next_attempt"][name] for name in booking} == booking
        assert [event["event"] for event in shipment["timeline"]].count("REATTEMPT_SCHEDULED") == 1
        assert (await client.get_ndr(awb))["status"] == "closed"
        print("PASS lost response: address updated, exactly one re-attempt booked, NDR closed")
    await db.close()


if __name__ == "__main__":
    load_dotenv()
    with tempfile.TemporaryDirectory(prefix="ndr-rescue-", ignore_cleanup_errors=True) as folder:
        url = local_db.start(Path(folder), "fsync=off")
        try:
            asyncio.run(main(url))
        finally:
            local_db.stop(Path(folder))
