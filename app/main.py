"""The start of the app. Locally, `python run_local.py` runs it; on a host, `uvicorn app.main:app`."""

import os

from app.config import read_config
from app.server.app import create_app

app = create_app(read_config(os.environ))
