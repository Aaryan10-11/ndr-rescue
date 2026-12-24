"""
Runs the app on this computer: `python run_local.py`, then open http://localhost:3000
Settings come from .env. Without DATABASE_URL it starts a private Postgres with its data in .postgres/
"""

import os
from pathlib import Path

import uvicorn
from dotenv import load_dotenv

from scripts import local_db

FOLDER = Path(__file__).parent / ".postgres"


def main() -> None:
    load_dotenv()
    own_database = not os.environ.get("DATABASE_URL")
    if own_database:
        os.environ["DATABASE_URL"] = local_db.start(FOLDER)
    try:
        port = int(os.environ.get("PORT") or 3000)
        uvicorn.run("app.main:app", host="127.0.0.1", port=port, access_log=False)
    finally:
        if own_database:
            local_db.stop(FOLDER)


if __name__ == "__main__":
    main()
