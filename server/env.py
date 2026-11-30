"""Minimal zero-dependency .env loader for AbsenApp Portable."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def load_dotenv(env_path: Path | None = None) -> dict[str, str]:
    """Load key=value pairs from .env without overriding existing os.environ variables."""
    target = Path(env_path) if env_path is not None else BASE_DIR / ".env"
    loaded: dict[str, str] = {}
    if not target.is_file():
        return loaded

    try:
        lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return loaded

    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue

        key, val = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        val = val.strip()

        if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
            val = val[1:-1]
        elif "#" in val:
            # Strip inline comments in unquoted values (e.g. PORT=8080 # server port)
            for idx, ch in enumerate(val):
                if ch == "#" and (idx == 0 or val[idx - 1].isspace()):
                    val = val[:idx].strip()
                    break

        loaded[key] = val
        os.environ.setdefault(key, val)

    return loaded
