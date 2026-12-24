import base64
import hashlib
import os
from collections.abc import Callable
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.database import Database
from app.tms.client import TmsClient
from app.tms.write_back import WriteBack


@dataclass
class Tms:
    client: TmsClient
    write_back: WriteBack


class Tenants:
    """
    One TMS connection per API key. The pilot has one key; each tester brings their own.
    One connection per key also means one shared rate limiter per key.
    """

    def __init__(self, db: Database, make_client: Callable[[str], TmsClient], app_secret: str):
        self._db = db
        self._make_client = make_client
        self._app_secret = app_secret
        self._connections: dict[str, Tms] = {}

    @staticmethod
    def id_for(api_key: str) -> str:
        """A hash, so the key itself never appears in our tables or logs."""
        return hashlib.sha256(f"tenant:{api_key}".encode()).hexdigest()[:24]

    def connect(self, api_key: str) -> Tms:
        tenant_id = self.id_for(api_key)
        if tenant_id not in self._connections:
            client = self._make_client(api_key)
            self._connections[tenant_id] = Tms(client, WriteBack(self._db, client, tenant_id))
        return self._connections[tenant_id]

    def forget(self, api_key: str) -> None:
        """Forgets a key the TMS did not accept."""
        self._connections.pop(self.id_for(api_key), None)

    async def remember(self, api_key: str) -> None:
        """Keeps a working tester key, encrypted, so their chat survives a restart."""
        await self._db.query(
            "INSERT INTO tenant_keys (tenant_id, sealed_key) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            self.id_for(api_key), seal(api_key, self._app_secret),
        )  # fmt: skip

    async def restore(self) -> None:
        """Loads all remembered keys."""
        for row in await self._db.query("SELECT sealed_key FROM tenant_keys"):
            api_key = unseal(row["sealed_key"], self._app_secret)
            if api_key:
                self.connect(api_key)

    async def find(self, tenant_id: str) -> Tms:
        if tenant_id not in self._connections:
            await self.restore()  # Another copy of the app may have received this key.
        if tenant_id not in self._connections:
            raise LookupError("No TMS key for this tenant")
        return self._connections[tenant_id]

    def ids(self) -> list[str]:
        return list(self._connections)


# A sealed key is 12 random bytes, a 16-byte tag that detects changes, then the encrypted text.


def seal(text: str, secret: str) -> str:
    nonce = os.urandom(12)
    encrypted = _cipher(secret).encrypt(nonce, text.encode(), None)  # The tag is at the end.
    return base64.b64encode(nonce + encrypted[-16:] + encrypted[:-16]).decode()


def unseal(sealed: str, secret: str) -> str | None:
    """Returns None if the secret changed or the text was altered."""
    try:
        data = base64.b64decode(sealed)
        return _cipher(secret).decrypt(data[:12], data[28:] + data[12:28], None).decode()
    except (ValueError, InvalidTag):
        return None


def _cipher(secret: str) -> AESGCM:
    return AESGCM(hashlib.sha256(secret.encode()).digest())
