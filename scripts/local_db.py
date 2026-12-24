"""A private Postgres for this project and its tests. It uses the Postgres programs already on this computer."""

import os
import shutil
import socket
import subprocess
from glob import glob
from pathlib import Path


def find_programs() -> Path:
    if found := shutil.which("pg_ctl"):
        return Path(found).parent
    for pattern in ("C:/Program Files/PostgreSQL/*/bin", "/usr/lib/postgresql/*/bin", "/opt/homebrew/opt/postgres*/bin"):
        if folders := sorted(glob(pattern)):
            return Path(folders[-1])
    raise SystemExit("Install Postgres 16 or newer, or set DATABASE_URL (see README.md)")


def start(folder: Path, *settings: str) -> str:
    """Starts Postgres with its data in `folder` and returns its address. Only this computer can connect."""
    programs, data = find_programs(), folder / "data"
    if not data.exists():
        folder.mkdir(parents=True, exist_ok=True)
        command = [programs / "initdb", "-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
    stop(folder)  # In case the last run was cut off.

    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    options = f"-p {port} -c listen_addresses=127.0.0.1 " + " ".join(f"-c {setting}" for setting in settings)
    if os.name != "nt":
        options += " -c unix_socket_directories=''"
    command = [programs / "pg_ctl", "start", "-w", "-D", data, "-l", folder / "log.txt", "-o", options]
    subprocess.run(command, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return f"postgresql://postgres@127.0.0.1:{port}/postgres"


def stop(folder: Path) -> None:
    if (folder / "data" / "postmaster.pid").exists():
        command = [find_programs() / "pg_ctl", "stop", "-w", "-m", "fast", "-D", folder / "data"]
        subprocess.run(command, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
