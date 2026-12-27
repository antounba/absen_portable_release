"""Authentication, password hashing (scrypt), and signed HttpOnly session cookies."""

import base64
from http.cookies import SimpleCookie
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import sqlite3
import time
from typing import Any

COOKIE_NAME = "absen_session"
SESSION_TTL_DEFAULT = 24 * 3600       # 24 hours
SESSION_TTL_REMEMBER = 7 * 24 * 3600  # 7 days
BIOMETRIC_TOKEN_TTL = 90 * 24 * 3600  # 90 days

_SECRET_CACHE: bytes | None = None


def _secret_file_path() -> Path:
    base_dir = Path(__file__).resolve().parent.parent
    data_dir = Path(os.environ.get("ABSEN_DATA_DIR", base_dir / "data"))
    return data_dir / ".secret_key"


def get_secret_key() -> bytes:
    """Load or generate a persistent 32-byte HMAC secret key."""
    global _SECRET_CACHE
    if _SECRET_CACHE is not None:
        return _SECRET_CACHE

    secret_path = _secret_file_path()
    secret_path.parent.mkdir(parents=True, exist_ok=True)
    if secret_path.exists():
        raw = secret_path.read_text(encoding="utf-8").strip()
        if len(raw) >= 32:
            _SECRET_CACHE = bytes.fromhex(raw) if len(raw) == 64 else raw.encode("utf-8")
            return _SECRET_CACHE

    new_hex = secrets.token_hex(32)
    secret_path.write_text(new_hex, encoding="utf-8")
    _SECRET_CACHE = bytes.fromhex(new_hex)
    return _SECRET_CACHE


def reset_secret_cache() -> None:
    """Clear in-memory secret cache (used when overriding data dir in tests)."""
    global _SECRET_CACHE
    _SECRET_CACHE = None


def hash_password(password: str) -> str:
    """Hash a password with stdlib scrypt and a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored scrypt hash using constant-time comparison."""
    try:
        scheme, salt_hex, hash_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def create_session_token(user_id: int, remember: bool = False) -> tuple[str, int]:
    """Create an HMAC-SHA256 signed session token and return (token, max_age_seconds)."""
    ttl = SESSION_TTL_REMEMBER if remember else SESSION_TTL_DEFAULT
    payload = {"uid": int(user_id), "exp": int(time.time()) + ttl}
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(get_secret_key(), payload_b64.encode("ascii"), hashlib.sha256).digest()
    token = f"{payload_b64}.{_b64url_encode(sig)}"
    return token, ttl


def verify_session_token(token: str) -> dict[str, Any] | None:
    """Verify token signature and expiration, returning payload dict or None."""
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(get_secret_key(), payload_b64.encode("ascii"), hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        if "uid" not in payload:
            return None
        if payload.get("typ") == "bio":
            return None
        return payload
    except Exception:
        return None


def create_biometric_token(user_id: int) -> tuple[str, int]:
    """Create a signed long-lived biometric device token for fingerprint re-authentication."""
    ttl = BIOMETRIC_TOKEN_TTL
    payload = {
        "uid": int(user_id),
        "typ": "bio",
        "nonce": secrets.token_hex(8),
        "exp": int(time.time()) + ttl,
    }
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(get_secret_key(), payload_b64.encode("ascii"), hashlib.sha256).digest()
    token = f"{payload_b64}.{_b64url_encode(sig)}"
    return token, ttl


def verify_biometric_token(token: str) -> dict[str, Any] | None:
    """Verify signed biometric token signature, type, and expiration."""
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(get_secret_key(), payload_b64.encode("ascii"), hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if payload.get("typ") != "bio":
            return None
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        if "uid" not in payload:
            return None
        return payload
    except Exception:
        return None


def get_current_user(headers: Any, conn: sqlite3.Connection) -> dict[str, Any] | None:
    """Read session cookie from HTTP headers and return live user row dict or None."""
    cookie_header = headers.get("Cookie")
    if not cookie_header:
        return None
    cookie = SimpleCookie()
    try:
        cookie.load(cookie_header)
    except Exception:
        return None
    morsel = cookie.get(COOKIE_NAME)
    if not morsel:
        return None
    payload = verify_session_token(morsel.value)
    if not payload:
        return None

    row = conn.execute(
        "SELECT id, nama, email, role, created_at FROM users WHERE id = ?",
        (int(payload["uid"]),),
    ).fetchone()
    if not row:
        return None
    return dict(row)


def build_set_cookie(token: str, max_age: int) -> str:
    """Format Set-Cookie header value for an HttpOnly SameSite=Lax session cookie."""
    return f"{COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={int(max_age)}"


def build_clear_cookie() -> str:
    """Format Set-Cookie header value to clear the session cookie."""
    return f"{COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
