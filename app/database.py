import asyncio
import json
import ssl
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import uuid4

import asyncpg
import certifi

SCHEMA = Path(__file__).with_name("schema.sql")
# A copy of the app holds a lock for 20 seconds at a time and renews it while it works.
LOCK_HOLD_SECONDS, LOCK_RENEW_SECONDS, LOCK_RETRY_SECONDS = 20, 5, 0.1


class Database:
    """Postgres. Dicts can be passed to JSONB columns and come back as dicts."""

    def __init__(self, url: str):
        self._url = url
        self._pool: asyncpg.Pool | None = None

    async def open(self) -> None:
        url, tls = _split_ssl(self._url)
        self._pool = await asyncpg.create_pool(
            url,
            ssl=tls,
            min_size=0,
            max_size=10,
            max_inactive_connection_lifetime=20,  # Lets a serverless database go to sleep.
            statement_cache_size=0,  # Saved statements can fail behind a connection pooler such as Neon's.
            init=_use_json,
        )

    async def close(self) -> None:
        if self._pool:
            await self._pool.close()

    async def query(self, sql: str, *params) -> list[asyncpg.Record]:
        # asyncpg sends a query in two steps. The transaction makes a pooler keep both on one connection.
        async with self._pool.acquire() as connection, connection.transaction():
            return await connection.fetch(sql, *params)

    async def migrate(self) -> None:
        """
        Runs schema.sql as one statement, all or nothing. The lock makes copies that start together take turns:
        without it Postgres can fail when two create the same table.
        """
        sql = SCHEMA.read_text(encoding="utf-8")
        async with self._pool.acquire() as connection:
            await connection.execute(f"DO $migrate$ BEGIN PERFORM pg_advisory_xact_lock(7201);\n{sql}\nEND $migrate$")


@asynccontextmanager
async def lock(db: Database, name: str):
    """
    Only one copy of the app at a time gets past `async with lock(db, name)`. The lock is renewed while we
    work and expires by itself, so a copy that dies blocks a chat for at most 20 seconds.
    A row and not a Postgres advisory lock: those do not work through Neon's connection pooler.
    """
    holder = str(uuid4())
    while not await db.query(
        f"""INSERT INTO locks (name, holder, expires_at)
            VALUES ($1, $2, now() + make_interval(secs => {LOCK_HOLD_SECONDS}))
            ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
            WHERE locks.expires_at < now() RETURNING name""",
        name, holder,
    ):
        await asyncio.sleep(LOCK_RETRY_SECONDS)

    async def renew():
        while True:
            await asyncio.sleep(LOCK_RENEW_SECONDS)
            with suppress(Exception):  # Tried again in 5 seconds.
                await db.query(
                    f"""UPDATE locks SET expires_at = now() + make_interval(secs => {LOCK_HOLD_SECONDS})
                        WHERE name = $1 AND holder = $2""",
                    name, holder,
                )

    renewing = asyncio.create_task(renew())
    try:
        yield
    finally:
        renewing.cancel()
        with suppress(Exception):  # If this fails, the lock expires by itself.
            await db.query("DELETE FROM locks WHERE name = $1 AND holder = $2", name, holder)


async def _use_json(connection: asyncpg.Connection) -> None:
    async with connection.transaction():
        await connection.set_type_codec(
            "jsonb",
            schema="pg_catalog",
            encoder=lambda value: json.dumps(value, ensure_ascii=False),
            decoder=json.loads,
        )


def _split_ssl(url: str) -> tuple[str, ssl.SSLContext | None]:
    """
    Hosted databases add sslmode=require to the URL. We then also check the server's certificate,
    which asyncpg alone would not do.
    """
    parts = urlsplit(url)
    settings = dict(parse_qsl(parts.query))
    settings.pop("channel_binding", None)  # asyncpg does not know this setting.
    tls = None
    if settings.get("sslmode") in ("require", "verify-ca", "verify-full"):
        del settings["sslmode"]
        tls = ssl.create_default_context(cafile=certifi.where())
    return urlunsplit(parts._replace(query=urlencode(settings))), tls
