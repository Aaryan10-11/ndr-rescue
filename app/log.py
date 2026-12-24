"""Logs are one JSON object per line. They never contain messages, phone numbers, addresses, ids or keys."""

import json
import traceback
from collections.abc import Callable
from datetime import UTC, datetime

Log = Callable[[dict], None]


def print_log(entry: dict) -> None:
    print(json.dumps({"at": datetime.now(UTC).isoformat(timespec="milliseconds"), **entry}), flush=True)


def log_failure(log: Log, error: Exception, **where) -> None:
    """An error message could quote customer data, so only its type and the place in the code are logged."""
    places = [f"{f.filename}:{f.lineno} {f.name}" for f in traceback.extract_tb(error.__traceback__)[-4:]]
    log({**where, "error": type(error).__name__, "at_code": places})
