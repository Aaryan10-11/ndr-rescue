"""Starts one Postgres for the whole test run. Every test then gets its own database, copied from a template."""

import asyncio
import os
import shutil
import tempfile
from pathlib import Path

import asyncpg
import pytest

from app.database import Database
from scripts import local_db
from tests.helpers import TestApp, make_config

STARTED = pytest.StashKey[Path]()


async def _make_template(url: str) -> None:
    connection = await asyncpg.connect(url)
    await connection.execute("DROP DATABASE IF EXISTS template_ndr")
    await connection.execute("CREATE DATABASE template_ndr")
    await connection.close()
    db = Database(url.rsplit("/", 1)[0] + "/template_ndr")
    await db.open()
    await db.migrate()
    await db.migrate()  # Running it again must be harmless.
    await db.close()


def pytest_configure(config):
    if hasattr(config, "workerinput"):
        return  # The main process has done this already.
    if not os.environ.get("TEST_DATABASE_URL"):
        folder = Path(tempfile.mkdtemp(prefix="ndr-rescue-"))
        config.stash[STARTED] = folder
        os.environ["TEST_DATABASE_URL"] = local_db.start(folder, "fsync=off", "max_connections=300")
    asyncio.run(_make_template(os.environ["TEST_DATABASE_URL"]))


def pytest_unconfigure(config):
    if folder := config.stash.get(STARTED, None):
        local_db.stop(folder)
        shutil.rmtree(folder, ignore_errors=True)


@pytest.fixture
async def database_url():
    """The address of an empty database with our tables."""
    server = os.environ["TEST_DATABASE_URL"]
    name = f"test_{os.urandom(6).hex()}"
    connection = await asyncpg.connect(server)
    await connection.execute(f"CREATE DATABASE {name} TEMPLATE template_ndr STRATEGY file_copy")
    yield server.rsplit("/", 1)[0] + f"/{name}"
    await connection.execute(f"DROP DATABASE {name} WITH (FORCE)")
    await connection.close()


@pytest.fixture
async def db(database_url):
    db = Database(database_url)
    await db.open()
    yield db
    await db.close()


@pytest.fixture
async def make_app(database_url):
    """Call it to start the whole app with a fake TMS. A second call makes a second copy on the same database."""
    running = []

    async def make(**options) -> TestApp:
        app = TestApp(make_config(database_url, **options.pop("config", {})), **options)
        await app.start()
        running.append(app)
        return app

    yield make
    for app in running:
        await app.stop()


@pytest.fixture
async def t(make_app):
    return await make_app()
