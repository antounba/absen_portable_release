"""HTTP request handler for static UI assets and REST JSON/CSV endpoints."""

import calendar
import csv
from datetime import date, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
import io
import json
import mimetypes
import os
from pathlib import Path
import re
import socket
import sqlite3
import tempfile
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .auth import (
    build_clear_cookie,
    build_set_cookie,
    create_biometric_token,
    create_session_token,
    get_current_user,
    hash_password,
    verify_biometric_token,
    verify_password,
)
from . import db as db_mod
from .importer import import_mysql_sql
from . import updater as updater_mod

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

NAMA_BULAN = [
    "",
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
]

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PIN_RE = re.compile(r"^\d{4,8}$")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def detect_lan_ip() -> str:
    """Detect the local LAN IPv4 address for mobile access."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        return ip or "127.0.0.1"
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def _parse_int(val: Any, default: int, min_val: int | None = None, max_val: int | None = None) -> int:
    try:
        num = int(val)
    except (TypeError, ValueError):
        return default
    if min_val is not None and num < min_val:
        return default
    if max_val is not None and num > max_val:
        return default
    return num


def _classify_payment_status(hak: int, bayar: int, kotor: int = 0, potongan: int = 0) -> str:
    """Classify payroll payment state into kosong, belum_dibayar, dicicil, lunas, or lebih_bayar."""
    if kotor == 0 and potongan == 0 and hak == 0 and bayar == 0:
        return "kosong"
    if hak <= 0 and bayar == 0:
        return "lunas"
    if bayar == 0 and hak > 0:
        return "belum_dibayar"
    if bayar > 0 and hak - bayar > 0:
        return "dicicil"
    if hak - bayar == 0:
        return "lunas"
    return "lebih_bayar"


class AbsenRequestHandler(BaseHTTPRequestHandler):
    """Unified static + REST API request handler."""

    protocol_version = "HTTP/1.1"
    server_version = "AbsenPortable/2.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Suppress noisy default stderr request logging unless debug env is set
        if os.environ.get("ABSEN_DEBUG"):
            super().log_message(format, *args)

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------
    def _send_security_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Cache-Control", "no-store")

    def _send_json(
        self,
        payload: dict[str, Any],
        status: int = 200,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._send_security_headers()
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def _send_bytes(
        self,
        data: bytes,
        content_type: str,
        status: int = 200,
        extra_headers: list[tuple[str, str]] | None = None,
        cache_control: str = "no-cache",
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Cache-Control", cache_control)
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _read_body(self, max_bytes: int = 20 * 1024 * 1024) -> bytes:
        length = _parse_int(self.headers.get("Content-Length"), 0, 0, max_bytes)
        if length <= 0:
            return b""
        return self.rfile.read(length)

    def _read_json(self) -> dict[str, Any]:
        raw = self._read_body()
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _require_auth(self, conn: sqlite3.Connection, admin_only: bool = False) -> dict[str, Any] | None:
        user = get_current_user(self.headers, conn)
        if not user:
            self._send_json({"status": "error", "message": "Sesi login tidak valid atau telah berakhir."}, 401)
            return None
        if admin_only and str(user["role"]).lower() != "admin":
            self._send_json({"status": "error", "message": "Akses ditolak. Fitur ini khusus Admin."}, 403)
            return None
        return user

    # ------------------------------------------------------------------
    # HTTP verbs
    # ------------------------------------------------------------------
    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path.startswith("/api/"):
            self._dispatch_api("GET", path, query)
        else:
            self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._dispatch_api("POST", parsed.path, parse_qs(parsed.query))
        else:
            self._send_json({"status": "error", "message": "Endpoint tidak ditemukan."}, 404)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._dispatch_api("PUT", parsed.path, parse_qs(parsed.query))
        else:
            self._send_json({"status": "error", "message": "Endpoint tidak ditemukan."}, 404)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._dispatch_api("DELETE", parsed.path, parse_qs(parsed.query))
        else:
            self._send_json({"status": "error", "message": "Endpoint tidak ditemukan."}, 404)

    # ------------------------------------------------------------------
    # Static file serving
    # ------------------------------------------------------------------
    def _serve_static(self, raw_path: str) -> None:
        rel = unquote(raw_path).lstrip("/")
        if not rel or rel == "index.html":
            target = STATIC_DIR / "index.html"
        else:
            candidate = (STATIC_DIR / rel).resolve()
            static_root = STATIC_DIR.resolve()
            if not str(candidate).startswith(str(static_root)) or not candidate.is_file():
                # Fallback to SPA entry for clean paths
                target = STATIC_DIR / "index.html"
            else:
                target = candidate

        if not target.is_file():
            self._send_bytes(b"Static assets not found.", "text/plain; charset=utf-8", 404)
            return

        ctype, _ = mimetypes.guess_type(str(target))
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype = f"{ctype}; charset=utf-8"

        raw_bytes = target.read_bytes()
        app_ver = updater_mod.get_local_version()

        if target.name == "index.html":
            html_text = raw_bytes.decode("utf-8", errors="replace")
            html_text = html_text.replace('href="/css/style.css"', f'href="/css/style.css?v={app_ver}"')
            html_text = html_text.replace('src="/js/app.js"', f'src="/js/app.js?v={app_ver}"')
            raw_bytes = html_text.encode("utf-8")
        elif target.suffix.lower() == ".js":
            js_text = raw_bytes.decode("utf-8", errors="replace")
            js_text = re.sub(
                r'(from\s+["\'])(\.{1,2}/[^"\']+?\.js)(["\'])',
                lambda m: f"{m.group(1)}{m.group(2)}?v={app_ver}{m.group(3)}",
                js_text,
            )
            raw_bytes = js_text.encode("utf-8")

        self._send_bytes(
            raw_bytes,
            ctype,
            200,
            extra_headers=[
                ("Pragma", "no-cache"),
                ("Expires", "0"),
                ("CDN-Cache-Control", "no-store"),
            ],
            cache_control="no-store, no-cache, must-revalidate, max-age=0",
        )

    # ------------------------------------------------------------------
    # API Router
    # ------------------------------------------------------------------
    def _dispatch_api(self, method: str, path: str, query: dict[str, list[str]]) -> None:
        conn = db_mod.get_conn()
        try:
            # Public endpoints
            if method == "GET" and path == "/api/health":
                self._send_json(
                    {
                        "status": "success",
                        "app": "AbsenApp Portable",
                        "version": updater_mod.get_local_version(),
                        "sqlite": sqlite3.sqlite_version,
                    }
                )
                return

            if method == "GET" and path == "/api/apk/latest":
                force = str(query.get("force", ["0"])[0] or "0") == "1"
                info = updater_mod.check_apk_release(force=force)
                self._send_json({"status": "success", **info})
                return

            if method == "GET" and path == "/api/apk/download":
                self._handle_apk_download()
                return

            if method == "POST" and path == "/api/auth/login":
                self._handle_login(conn)
                return

            if method == "POST" and path == "/api/auth/login-pin":
                self._handle_login_pin(conn)
                return

            if method == "POST" and path == "/api/auth/biometric-login":
                self._handle_login_biometric(conn)
                return

            if method == "POST" and path == "/api/auth/biometric-enroll":
                user = self._require_auth(conn)
                if not user:
                    return
                bio_token, bio_ttl = create_biometric_token(int(user["id"]))
                self._send_json(
                    {
                        "status": "success",
                        "biometric_token": bio_token,
                        "expires_in": bio_ttl,
                        "user": user,
                    }
                )
                return

            if method == "POST" and path == "/api/auth/register":
                self._handle_register(conn)
                return

            if method == "POST" and path == "/api/auth/logout":
                self._send_json(
                    {"status": "success", "message": "Berhasil keluar."},
                    200,
                    [("Set-Cookie", build_clear_cookie())],
                )
                return

            if method == "GET" and path == "/api/auth/me":
                user = get_current_user(self.headers, conn)
                if not user:
                    self._send_json({"status": "error", "authenticated": False}, 401)
                else:
                    self._send_json({"status": "success", "authenticated": True, "user": user})
                return

            # Server info (authenticated)
            if method == "GET" and path == "/api/server-info":
                if not self._require_auth(conn):
                    return
                port = self.server.server_address[1]
                lan_ip = detect_lan_ip()
                db_size = round(db_mod.DB_PATH.stat().st_size / 1024, 2) if db_mod.DB_PATH.exists() else 0
                self._send_json(
                    {
                        "status": "success",
                        "lan_ip": lan_ip,
                        "port": port,
                        "lan_url": f"http://{lan_ip}:{port}",
                        "local_url": f"http://localhost:{port}",
                        "db_size_kb": db_size,
                    }
                )
                return

            # Dashboard
            if method == "GET" and path == "/api/dashboard":
                if not self._require_auth(conn):
                    return
                self._handle_dashboard(conn, query)
                return

            # Karyawan CRUD
            if path == "/api/karyawan":
                if not self._require_auth(conn):
                    return
                if method == "GET":
                    self._handle_karyawan_list(conn, query)
                elif method == "POST":
                    self._handle_karyawan_create(conn)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            if path.startswith("/api/karyawan/"):
                if not self._require_auth(conn):
                    return
                kid = _parse_int(path.split("/api/karyawan/", 1)[1], 0)
                if kid <= 0:
                    self._send_json({"status": "error", "message": "ID karyawan tidak valid."}, 400)
                    return
                if method == "PUT":
                    self._handle_karyawan_update(conn, kid)
                elif method == "DELETE":
                    self._handle_karyawan_delete(conn, kid)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            # Absensi
            if path == "/api/absen":
                if not self._require_auth(conn):
                    return
                if method == "GET":
                    self._handle_absen_get(conn, query)
                elif method == "POST":
                    self._handle_absen_save(conn)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            if method == "POST" and path == "/api/absen/bulk":
                if not self._require_auth(conn):
                    return
                self._handle_absen_bulk(conn)
                return

            # Tarif
            if path == "/api/tarif":
                if not self._require_auth(conn):
                    return
                if method == "GET":
                    self._handle_tarif_get(conn, query)
                elif method == "POST":
                    self._handle_tarif_save(conn, query)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            # Pembayaran gaji
            if method == "POST" and path == "/api/bayar":
                if not self._require_auth(conn):
                    return
                self._handle_bayar_create(conn)
                return

            if method == "DELETE" and path.startswith("/api/bayar/"):
                if not self._require_auth(conn):
                    return
                pid = _parse_int(path.split("/api/bayar/", 1)[1], 0)
                if pid <= 0:
                    self._send_json({"status": "error", "message": "ID pembayaran tidak valid."}, 400)
                    return
                self._handle_bayar_delete(conn, pid)
                return

            # Potongan gaji
            if path == "/api/potongan":
                if not self._require_auth(conn):
                    return
                if method == "GET":
                    self._handle_potongan_list(conn, query)
                elif method == "POST":
                    self._handle_potongan_create(conn)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            if method == "DELETE" and path.startswith("/api/potongan/"):
                if not self._require_auth(conn):
                    return
                pid = _parse_int(path.split("/api/potongan/", 1)[1], 0)
                if pid <= 0:
                    self._send_json({"status": "error", "message": "ID potongan tidak valid."}, 400)
                    return
                self._handle_potongan_delete(conn, pid)
                return

            # Rekap & CSV
            if method == "GET" and path == "/api/rekap":
                if not self._require_auth(conn):
                    return
                self._handle_rekap(conn, query)
                return

            if method == "GET" and path == "/api/rekap/export.csv":
                if not self._require_auth(conn):
                    return
                self._handle_rekap_csv(conn, query)
                return

            if method == "GET" and path == "/api/rekap/periode":
                if not self._require_auth(conn):
                    return
                self._handle_rekap_periode(conn, query)
                return

            if method == "GET" and path == "/api/rekap/periode/export.csv":
                if not self._require_auth(conn):
                    return
                self._handle_rekap_periode_csv(conn, query)
                return

            # Users (Admin only)
            if path == "/api/users":
                admin = self._require_auth(conn, admin_only=True)
                if not admin:
                    return
                if method == "GET":
                    self._handle_users_list(conn)
                elif method == "POST":
                    self._handle_users_create(conn)
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            if path.startswith("/api/users/"):
                admin = self._require_auth(conn, admin_only=True)
                if not admin:
                    return
                rest = path.split("/api/users/", 1)[1]
                if rest.endswith("/reset-password") and method == "POST":
                    uid = _parse_int(rest.removesuffix("/reset-password"), 0)
                    if uid <= 0:
                        self._send_json({"status": "error", "message": "ID user tidak valid."}, 400)
                        return
                    self._handle_users_reset_password(conn, uid)
                    return

                uid = _parse_int(rest, 0)
                if uid <= 0:
                    self._send_json({"status": "error", "message": "ID user tidak valid."}, 400)
                    return
                if method == "PUT":
                    self._handle_users_update(conn, uid)
                elif method == "DELETE":
                    self._handle_users_delete(conn, uid, admin["id"])
                else:
                    self._send_json({"status": "error", "message": "Metode tidak didukung."}, 405)
                return

            # Backup & Restore & Import (Admin only)
            if path.startswith("/api/backup/"):
                admin = self._require_auth(conn, admin_only=True)
                if not admin:
                    return
                self._handle_backup_routes(method, path, query, conn, admin)
                return

            # GitHub Self-Updater (Admin only)
            if path.startswith("/api/update/"):
                admin = self._require_auth(conn, admin_only=True)
                if not admin:
                    return
                self._handle_update_routes(method, path, query)
                return

            self._send_json({"status": "error", "message": "Endpoint API tidak ditemukan."}, 404)
        except Exception as exc:
            self._send_json({"status": "error", "message": f"Kesalahan server: {exc}"}, 500)
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Endpoint Implementations
    # ------------------------------------------------------------------
    def _handle_login(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        email = str(data.get("email") or data.get("username") or "").strip().lower()
        password = str(data.get("password") or "")
        remember = bool(data.get("remember", False))
        enroll_bio = bool(data.get("enroll_biometric", False))

        if not email or not password:
            self._send_json({"status": "error", "message": "Email dan password wajib diisi."}, 400)
            return

        user = conn.execute(
            "SELECT id, nama, email, password_hash, role FROM users WHERE email = ?",
            (email,),
        ).fetchone()
        if not user or not verify_password(password, user["password_hash"]):
            self._send_json({"status": "error", "message": "Email atau password salah."}, 401)
            return

        token, ttl = create_session_token(user["id"], remember=remember)
        payload: dict[str, Any] = {
            "status": "success",
            "message": "Login berhasil.",
            "user": {
                "id": user["id"],
                "nama": user["nama"],
                "email": user["email"],
                "role": user["role"],
            },
        }
        if enroll_bio:
            bio_token, _ = create_biometric_token(int(user["id"]))
            payload["biometric_token"] = bio_token
        self._send_json(payload, 200, [("Set-Cookie", build_set_cookie(token, ttl))])

    def _handle_login_pin(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        pin = str(data.get("pin") or "").strip()
        remember = bool(data.get("remember", False))
        enroll_bio = bool(data.get("enroll_biometric", False))

        if not PIN_RE.match(pin):
            self._send_json({"status": "error", "message": "PIN harus berupa 4–8 digit angka."}, 400)
            return

        users = conn.execute(
            "SELECT id, nama, email, role, pin_hash FROM users WHERE pin_hash != '' ORDER BY id ASC"
        ).fetchall()

        matched = None
        for u in users:
            if verify_password(pin, u["pin_hash"]):
                matched = u
                break

        if not matched:
            self._send_json({"status": "error", "message": "PIN salah atau belum terdaftar."}, 401)
            return

        token, ttl = create_session_token(matched["id"], remember=remember)
        payload: dict[str, Any] = {
            "status": "success",
            "message": "Login PIN berhasil.",
            "user": {
                "id": matched["id"],
                "nama": matched["nama"],
                "email": matched["email"],
                "role": matched["role"],
            },
        }
        if enroll_bio:
            bio_token, _ = create_biometric_token(int(matched["id"]))
            payload["biometric_token"] = bio_token
        self._send_json(payload, 200, [("Set-Cookie", build_set_cookie(token, ttl))])

    def _handle_login_biometric(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        bio_token = str(data.get("biometric_token") or "").strip()
        remember = bool(data.get("remember", True))

        claims = verify_biometric_token(bio_token)
        if not claims:
            self._send_json(
                {"status": "error", "message": "Sesi sidik jari kedaluwarsa. Silakan login dengan PIN atau Email."},
                401,
            )
            return

        user = conn.execute(
            "SELECT id, nama, email, role FROM users WHERE id = ?",
            (int(claims["uid"]),),
        ).fetchone()
        if not user:
            self._send_json({"status": "error", "message": "Akun tidak ditemukan."}, 401)
            return

        token, ttl = create_session_token(int(user["id"]), remember=remember)
        new_bio_token, _ = create_biometric_token(int(user["id"]))
        self._send_json(
            {
                "status": "success",
                "message": "Login sidik jari berhasil.",
                "biometric_token": new_bio_token,
                "user": {
                    "id": user["id"],
                    "nama": user["nama"],
                    "email": user["email"],
                    "role": user["role"],
                },
            },
            200,
            [("Set-Cookie", build_set_cookie(token, ttl))],
        )

    def _handle_register(self, conn: sqlite3.Connection) -> None:
        self._send_json(
            {"status": "error", "message": "Pendaftaran publik dinonaktifkan. Hubungi Admin untuk membuat akun."},
            403,
        )

    def _handle_dashboard(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)
        today_str = today.strftime("%Y-%m-%d")
        month_prefix = f"{tahun:04d}-{bulan:02d}-%"

        total_karyawan = conn.execute("SELECT COUNT(*) AS cnt FROM karyawan WHERE aktif = 1").fetchone()["cnt"]
        absen_hari_ini = conn.execute(
            "SELECT COUNT(DISTINCT karyawan_id) AS cnt FROM absensi WHERE tanggal = ?",
            (today_str,),
        ).fetchone()["cnt"]

        tarif, tarif_source = db_mod.get_effective_tarif(conn, bulan, tahun)

        karyawan_rows = conn.execute(
            "SELECT id, nama FROM karyawan WHERE aktif = 1 ORDER BY nama ASC"
        ).fetchall()

        absen_counts: dict[int, dict[str, int]] = {}
        for row in conn.execute(
            """
            SELECT karyawan_id, kode, COUNT(*) AS jumlah
            FROM absensi
            WHERE tanggal LIKE ?
            GROUP BY karyawan_id, kode
            """,
            (month_prefix,),
        ).fetchall():
            absen_counts.setdefault(int(row["karyawan_id"]), {})[row["kode"]] = int(row["jumlah"])

        paid_totals: dict[int, int] = {}
        for row in conn.execute(
            """
            SELECT karyawan_id, COALESCE(SUM(nominal_bayar), 0) AS total
            FROM pembayaran_gaji_log
            WHERE bulan = ? AND tahun = ?
            GROUP BY karyawan_id
            """,
            (bulan, tahun),
        ).fetchall():
            paid_totals[int(row["karyawan_id"])] = int(row["total"])

        potongan_totals: dict[int, int] = {}
        for row in conn.execute(
            """
            SELECT karyawan_id, COALESCE(SUM(nominal), 0) AS total
            FROM potongan_gaji
            WHERE bulan = ? AND tahun = ?
            GROUP BY karyawan_id
            """,
            (bulan, tahun),
        ).fetchall():
            potongan_totals[int(row["karyawan_id"])] = int(row["total"])

        karyawan_status: list[dict[str, Any]] = []
        total_kotor_global = 0
        total_potongan_global = 0
        total_hak_global = 0
        total_terbayar_global = 0

        for k in karyawan_rows:
            kid = int(k["id"])
            counts = absen_counts.get(kid, {})
            v_cnt = counts.get("V", 0)
            j_cnt = counts.get("J", 0)
            t_cnt = counts.get("T", 0)
            x_cnt = counts.get("X", 0)
            gaji_kotor = (v_cnt * tarif["V"]) + (j_cnt * tarif["J"]) + (t_cnt * tarif["T"]) + (x_cnt * tarif["X"])
            total_pot = potongan_totals.get(kid, 0)
            hak_gaji = gaji_kotor - total_pot
            telah_dibayar = paid_totals.get(kid, 0)
            sisa = hak_gaji - telah_dibayar

            karyawan_status.append(
                {
                    "id": kid,
                    "nama": k["nama"],
                    "v": v_cnt,
                    "j": j_cnt,
                    "t": t_cnt,
                    "x": x_cnt,
                    "gaji_kotor": gaji_kotor,
                    "total_potongan": total_pot,
                    "hak_gaji": hak_gaji,
                    "telah_dibayar": telah_dibayar,
                    "sisa": sisa,
                }
            )
            total_kotor_global += gaji_kotor
            total_potongan_global += total_pot
            total_hak_global += hak_gaji
            total_terbayar_global += telah_dibayar

        rekap_bulanan = []
        for row in conn.execute(
            """
            SELECT bulan, tahun, COALESCE(SUM(nominal_bayar), 0) AS total
            FROM pembayaran_gaji_log
            GROUP BY tahun, bulan
            ORDER BY tahun DESC, bulan DESC
            """
        ).fetchall():
            b_int = int(row["bulan"])
            rekap_bulanan.append(
                {
                    "bulan": b_int,
                    "nama_bulan": NAMA_BULAN[b_int] if 1 <= b_int <= 12 else str(b_int),
                    "tahun": int(row["tahun"]),
                    "total_dana": int(row["total"]),
                }
            )

        rekap_tahunan = []
        for row in conn.execute(
            """
            SELECT tahun, COALESCE(SUM(nominal_bayar), 0) AS total
            FROM pembayaran_gaji_log
            GROUP BY tahun
            ORDER BY tahun DESC
            """
        ).fetchall():
            rekap_tahunan.append({"tahun": int(row["tahun"]), "total_dana": int(row["total"])})

        self._send_json(
            {
                "status": "success",
                "periode": {"bulan": bulan, "tahun": tahun, "nama_bulan": NAMA_BULAN[bulan]},
                "tarif": tarif,
                "tarif_source": tarif_source,
                "stats": {
                    "total_karyawan": int(total_karyawan),
                    "absen_hari_ini": int(absen_hari_ini),
                },
                "finansial": {
                    "total_kotor": total_kotor_global,
                    "total_potongan": total_potongan_global,
                    "total_hak_gaji": total_hak_global,
                    "total_terbayar": total_terbayar_global,
                    "sisa_tanggungan": max(0, total_hak_global - total_terbayar_global),
                },
                "karyawan_status": karyawan_status,
                "rekap_periodik": {
                    "bulanan": rekap_bulanan,
                    "tahunan": rekap_tahunan,
                },
            }
        )

    def _handle_karyawan_list(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        only_active = query.get("aktif", [None])[0]
        if only_active in ("0", "1"):
            rows = conn.execute(
                "SELECT id, nama, aktif, created_at FROM karyawan WHERE aktif = ? ORDER BY nama ASC",
                (int(only_active),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, nama, aktif, created_at FROM karyawan ORDER BY aktif DESC, nama ASC"
            ).fetchall()
        self._send_json({"status": "success", "data": [dict(r) for r in rows]})

    def _handle_karyawan_create(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        nama = str(data.get("nama") or "").strip().upper()
        if not nama:
            self._send_json({"status": "error", "message": "Nama karyawan wajib diisi."}, 400)
            return

        with conn:
            cur = conn.execute("INSERT INTO karyawan (nama, aktif) VALUES (?, 1)", (nama,))
            new_id = cur.lastrowid
        self._send_json(
            {"status": "success", "message": f"Karyawan '{nama}' berhasil ditambahkan.", "id": new_id},
            201,
        )

    def _handle_karyawan_update(self, conn: sqlite3.Connection, kid: int) -> None:
        data = self._read_json()
        nama = str(data.get("nama") or "").strip().upper()
        aktif = 1 if _parse_int(data.get("aktif"), 1) else 0
        if not nama:
            self._send_json({"status": "error", "message": "Nama karyawan tidak boleh kosong."}, 400)
            return

        exists = conn.execute("SELECT id FROM karyawan WHERE id = ?", (kid,)).fetchone()
        if not exists:
            self._send_json({"status": "error", "message": "Karyawan tidak ditemukan."}, 404)
            return

        with conn:
            conn.execute("UPDATE karyawan SET nama = ?, aktif = ? WHERE id = ?", (nama, aktif, kid))
        self._send_json({"status": "success", "message": "Data karyawan berhasil diperbarui."})

    def _handle_karyawan_delete(self, conn: sqlite3.Connection, kid: int) -> None:
        exists = conn.execute("SELECT id, nama FROM karyawan WHERE id = ?", (kid,)).fetchone()
        if not exists:
            self._send_json({"status": "error", "message": "Karyawan tidak ditemukan."}, 404)
            return

        has_absen = conn.execute("SELECT 1 FROM absensi WHERE karyawan_id = ? LIMIT 1", (kid,)).fetchone()
        has_pay = conn.execute("SELECT 1 FROM pembayaran_gaji_log WHERE karyawan_id = ? LIMIT 1", (kid,)).fetchone()
        has_pot = conn.execute("SELECT 1 FROM potongan_gaji WHERE karyawan_id = ? LIMIT 1", (kid,)).fetchone()
        if has_absen or has_pay or has_pot:
            self._send_json(
                {
                    "status": "error",
                    "message": "Karyawan memiliki riwayat absensi, pembayaran gaji, atau potongan. Ubah status menjadi Nonaktif alih-alih menghapus.",
                },
                409,
            )
            return

        with conn:
            conn.execute("DELETE FROM karyawan WHERE id = ?", (kid,))
        self._send_json({"status": "success", "message": f"Karyawan '{exists['nama']}' berhasil dihapus."})

    def _handle_absen_get(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        kid = _parse_int(query.get("karyawan_id", [0])[0], 0)
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)
        month_prefix = f"{tahun:04d}-{bulan:02d}-%"

        absensi_map: dict[str, str] = {}
        for row in conn.execute(
            "SELECT tanggal, kode FROM absensi WHERE karyawan_id = ? AND tanggal LIKE ?",
            (kid, month_prefix),
        ).fetchall():
            absensi_map[row["tanggal"]] = row["kode"]

        logs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, karyawan_id, bulan, tahun, nominal_bayar, keterangan, tanggal_bayar
                FROM pembayaran_gaji_log
                WHERE karyawan_id = ? AND bulan = ? AND tahun = ?
                ORDER BY tanggal_bayar DESC, id DESC
                """,
                (kid, bulan, tahun),
            ).fetchall()
        ]
        total_terbayar = sum(int(r["nominal_bayar"]) for r in logs)
        potongan_list = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, karyawan_id, bulan, tahun, kategori, nominal, keterangan, tanggal_input
                FROM potongan_gaji
                WHERE karyawan_id = ? AND bulan = ? AND tahun = ?
                ORDER BY tanggal_input DESC, id DESC
                """,
                (kid, bulan, tahun),
            ).fetchall()
        ]
        total_potongan = sum(int(r["nominal"]) for r in potongan_list)
        tarif, tarif_source = db_mod.get_effective_tarif(conn, bulan, tahun)

        self._send_json(
            {
                "status": "success",
                "data": absensi_map,
                "tarif": tarif,
                "tarif_source": tarif_source,
                "total_terbayar": total_terbayar,
                "logs": logs,
                "total_potongan": total_potongan,
                "potongan_list": potongan_list,
            }
        )

    def _handle_absen_save(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        kid = _parse_int(data.get("karyawan_id"), 0)
        tanggal = str(data.get("tanggal") or "").strip()
        kode = str(data.get("kode") or "").strip().upper()

        if kid <= 0 or not DATE_RE.match(tanggal) or kode not in ("V", "J", "T", "X", "-"):
            self._send_json({"status": "error", "message": "Data absensi tidak valid."}, 400)
            return

        with conn:
            if kode == "-":
                conn.execute("DELETE FROM absensi WHERE karyawan_id = ? AND tanggal = ?", (kid, tanggal))
                msg = "Absen dihapus"
            else:
                conn.execute(
                    """
                    INSERT INTO absensi (karyawan_id, tanggal, kode) VALUES (?, ?, ?)
                    ON CONFLICT(karyawan_id, tanggal) DO UPDATE SET kode = excluded.kode
                    """,
                    (kid, tanggal, kode),
                )
                msg = "Absen disimpan"
        self._send_json({"status": "success", "message": msg})

    def _handle_absen_bulk(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        kid = _parse_int(data.get("karyawan_id"), 0)
        bulan = _parse_int(data.get("bulan"), 0, 1, 12)
        tahun = _parse_int(data.get("tahun"), 0, 2000, 2100)
        mode = str(data.get("mode") or "")

        if kid <= 0 or bulan == 0 or tahun == 0:
            self._send_json({"status": "error", "message": "Parameter bulk absen tidak valid."}, 400)
            return

        emp = conn.execute("SELECT id FROM karyawan WHERE id = ?", (kid,)).fetchone()
        if not emp:
            self._send_json({"status": "error", "message": "Karyawan tidak ditemukan."}, 404)
            return

        days_in_month = calendar.monthrange(tahun, bulan)[1]
        month_prefix = f"{tahun:04d}-{bulan:02d}-%"

        with conn:
            if mode == "clear":
                conn.execute("DELETE FROM absensi WHERE karyawan_id = ? AND tanggal LIKE ?", (kid, month_prefix))
                msg = "Semua absensi bulan ini dikosongkan."
            elif mode == "fill_workdays":
                # Monday..Thursday & Saturday -> V, Friday -> J, Sunday left untouched
                for day in range(1, days_in_month + 1):
                    d_obj = date(tahun, bulan, day)
                    wd = d_obj.weekday()  # Mon=0 .. Sun=6
                    if wd == 6:
                        continue
                    kode = "J" if wd == 4 else "V"
                    conn.execute(
                        """
                        INSERT INTO absensi (karyawan_id, tanggal, kode) VALUES (?, ?, ?)
                        ON CONFLICT(karyawan_id, tanggal) DO UPDATE SET kode = excluded.kode
                        """,
                        (kid, d_obj.strftime("%Y-%m-%d"), kode),
                    )
                msg = "Hari kerja Senin–Sabtu diisi otomatis (V & Jumat=J)."
            elif mode == "fill_fridays":
                for day in range(1, days_in_month + 1):
                    d_obj = date(tahun, bulan, day)
                    if d_obj.weekday() == 4:
                        conn.execute(
                            """
                            INSERT INTO absensi (karyawan_id, tanggal, kode) VALUES (?, ?, 'J')
                            ON CONFLICT(karyawan_id, tanggal) DO UPDATE SET kode = 'J'
                            """,
                            (kid, d_obj.strftime("%Y-%m-%d")),
                        )
                msg = "Semua hari Jumat diisi kode J."
            elif mode == "entries":
                entries = data.get("entries") or []
                for item in entries:
                    tgl = str(item.get("tanggal") or "")
                    kd = str(item.get("kode") or "").upper()
                    if not DATE_RE.match(tgl):
                        continue
                    if kd == "-":
                        conn.execute("DELETE FROM absensi WHERE karyawan_id = ? AND tanggal = ?", (kid, tgl))
                    elif kd in ("V", "J", "T", "X"):
                        conn.execute(
                            """
                            INSERT INTO absensi (karyawan_id, tanggal, kode) VALUES (?, ?, ?)
                            ON CONFLICT(karyawan_id, tanggal) DO UPDATE SET kode = excluded.kode
                            """,
                            (kid, tgl, kd),
                        )
                msg = "Perubahan batch absensi disimpan."
            else:
                self._send_json({"status": "error", "message": "Mode bulk tidak dikenali."}, 400)
                return

        self._send_json({"status": "success", "message": msg})

    def _handle_tarif_get(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)
        tarif, source = db_mod.get_effective_tarif(conn, bulan, tahun)
        self._send_json({"status": "success", "tarif": tarif, "source": source, **tarif})

    def _handle_tarif_save(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        data = self._read_json()
        today = date.today()
        bulan = _parse_int(data.get("bulan", query.get("bulan", [today.month])[0]), today.month, 1, 12)
        tahun = _parse_int(data.get("tahun", query.get("tahun", [today.year])[0]), today.year, 2000, 2100)
        v = max(0, _parse_int(data.get("V"), 0))
        j = max(0, _parse_int(data.get("J"), 0))
        t = max(0, _parse_int(data.get("T"), 0))
        x = max(0, _parse_int(data.get("X"), 0))

        with conn:
            conn.execute(
                """
                INSERT INTO tarif (bulan, tahun, v, j, t, x) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(bulan, tahun) DO UPDATE SET
                    v = excluded.v, j = excluded.j, t = excluded.t, x = excluded.x
                """,
                (bulan, tahun, v, j, t, x),
            )
        self._send_json(
            {
                "status": "success",
                "message": f"Tarif {NAMA_BULAN[bulan]} {tahun} disimpan.",
                "tarif": {"V": v, "J": j, "T": t, "X": x},
            }
        )

    def _handle_bayar_create(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        kid = _parse_int(data.get("karyawan_id"), 0)
        bulan = _parse_int(data.get("bulan"), 0, 1, 12)
        tahun = _parse_int(data.get("tahun"), 0, 2000, 2100)
        nominal = _parse_int(data.get("nominal_bayar"), 0)
        keterangan = str(data.get("keterangan") or "").strip() or "Cicilan Gaji"

        if kid <= 0 or bulan == 0 or tahun == 0:
            self._send_json({"status": "error", "message": "Parameter karyawan atau periode tidak lengkap."}, 400)
            return
        if nominal <= 0:
            self._send_json({"status": "error", "message": "Nominal pembayaran harus lebih dari 0."}, 400)
            return

        emp = conn.execute("SELECT id, nama FROM karyawan WHERE id = ?", (kid,)).fetchone()
        if not emp:
            self._send_json({"status": "error", "message": "Karyawan tidak ditemukan."}, 404)
            return

        with conn:
            cur = conn.execute(
                """
                INSERT INTO pembayaran_gaji_log (karyawan_id, bulan, tahun, nominal_bayar, keterangan)
                VALUES (?, ?, ?, ?, ?)
                """,
                (kid, bulan, tahun, nominal, keterangan),
            )
            new_id = cur.lastrowid

        formatted = f"{nominal:,}".replace(",", ".")
        self._send_json(
            {
                "status": "success",
                "id": new_id,
                "message": f"Pembayaran Rp {formatted} untuk {emp['nama']} berhasil dicatat.",
            },
            201,
        )

    def _handle_bayar_delete(self, conn: sqlite3.Connection, pid: int) -> None:
        row = conn.execute("SELECT id FROM pembayaran_gaji_log WHERE id = ?", (pid,)).fetchone()
        if not row:
            self._send_json({"status": "error", "message": "Catatan pembayaran tidak ditemukan."}, 404)
            return
        with conn:
            conn.execute("DELETE FROM pembayaran_gaji_log WHERE id = ?", (pid,))
        self._send_json({"status": "success", "message": "Catatan pembayaran dihapus."})

    def _handle_potongan_list(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        kid = _parse_int(query.get("karyawan_id", [0])[0], 0, 0)
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)

        if kid > 0:
            rows = conn.execute(
                """
                SELECT pt.id, pt.karyawan_id, pt.bulan, pt.tahun, pt.kategori, pt.nominal, pt.keterangan, pt.tanggal_input,
                       k.nama AS nama_karyawan
                FROM potongan_gaji pt
                JOIN karyawan k ON k.id = pt.karyawan_id
                WHERE pt.karyawan_id = ? AND pt.bulan = ? AND pt.tahun = ?
                ORDER BY pt.tanggal_input DESC, pt.id DESC
                """,
                (kid, bulan, tahun),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT pt.id, pt.karyawan_id, pt.bulan, pt.tahun, pt.kategori, pt.nominal, pt.keterangan, pt.tanggal_input,
                       k.nama AS nama_karyawan
                FROM potongan_gaji pt
                JOIN karyawan k ON k.id = pt.karyawan_id
                WHERE pt.bulan = ? AND pt.tahun = ?
                ORDER BY pt.tanggal_input DESC, pt.id DESC
                """,
                (bulan, tahun),
            ).fetchall()

        data = [dict(r) for r in rows]
        self._send_json({"status": "success", "data": data, "total_potongan": sum(int(r["nominal"]) for r in data)})

    def _handle_potongan_create(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        kid = _parse_int(data.get("karyawan_id"), 0)
        bulan = _parse_int(data.get("bulan"), 0, 1, 12)
        tahun = _parse_int(data.get("tahun"), 0, 2000, 2100)
        kategori = str(data.get("kategori") or "").strip() or "Potongan Lainnya"
        nominal = _parse_int(data.get("nominal"), 0)
        keterangan = str(data.get("keterangan") or "").strip()

        if kid <= 0 or bulan == 0 or tahun == 0:
            self._send_json({"status": "error", "message": "Parameter karyawan atau periode tidak lengkap."}, 400)
            return
        if nominal <= 0:
            self._send_json({"status": "error", "message": "Nominal potongan harus lebih dari 0."}, 400)
            return

        emp = conn.execute("SELECT id, nama FROM karyawan WHERE id = ?", (kid,)).fetchone()
        if not emp:
            self._send_json({"status": "error", "message": "Karyawan tidak ditemukan."}, 404)
            return

        with conn:
            cur = conn.execute(
                """
                INSERT INTO potongan_gaji (karyawan_id, bulan, tahun, kategori, nominal, keterangan)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (kid, bulan, tahun, kategori, nominal, keterangan),
            )
            new_id = cur.lastrowid

        formatted = f"{nominal:,}".replace(",", ".")
        self._send_json(
            {
                "status": "success",
                "id": new_id,
                "message": f"Potongan ({kategori}) Rp {formatted} untuk {emp['nama']} berhasil dicatat.",
            },
            201,
        )

    def _handle_potongan_delete(self, conn: sqlite3.Connection, pid: int) -> None:
        row = conn.execute("SELECT id FROM potongan_gaji WHERE id = ?", (pid,)).fetchone()
        if not row:
            self._send_json({"status": "error", "message": "Data potongan tidak ditemukan."}, 404)
            return
        with conn:
            conn.execute("DELETE FROM potongan_gaji WHERE id = ?", (pid,))
        self._send_json({"status": "success", "message": "Data potongan dihapus."})

    def _build_rekap_payload(self, conn: sqlite3.Connection, bulan: int, tahun: int) -> dict[str, Any]:
        month_prefix = f"{tahun:04d}-{bulan:02d}-%"
        tarif, tarif_source = db_mod.get_effective_tarif(conn, bulan, tahun)

        karyawan_rows = conn.execute(
            "SELECT id, nama, aktif FROM karyawan ORDER BY aktif DESC, nama ASC"
        ).fetchall()

        counts_by_emp: dict[int, dict[str, int]] = {}
        for row in conn.execute(
            """
            SELECT karyawan_id, kode, COUNT(*) AS jumlah
            FROM absensi
            WHERE tanggal LIKE ?
            GROUP BY karyawan_id, kode
            """,
            (month_prefix,),
        ).fetchall():
            counts_by_emp.setdefault(int(row["karyawan_id"]), {})[row["kode"]] = int(row["jumlah"])

        logs_rows = conn.execute(
            """
            SELECT p.id, p.karyawan_id, p.bulan, p.tahun, p.nominal_bayar, p.keterangan, p.tanggal_bayar,
                   k.nama AS nama_karyawan
            FROM pembayaran_gaji_log p
            JOIN karyawan k ON k.id = p.karyawan_id
            WHERE p.bulan = ? AND p.tahun = ?
            ORDER BY p.tanggal_bayar DESC, p.id DESC
            """,
            (bulan, tahun),
        ).fetchall()

        logs_by_emp: dict[int, list[dict[str, Any]]] = {}
        all_logs: list[dict[str, Any]] = []
        for lr in logs_rows:
            item = dict(lr)
            logs_by_emp.setdefault(int(item["karyawan_id"]), []).append(item)
            all_logs.append(item)

        potongan_rows = conn.execute(
            """
            SELECT pt.id, pt.karyawan_id, pt.bulan, pt.tahun, pt.kategori, pt.nominal, pt.keterangan, pt.tanggal_input,
                   k.nama AS nama_karyawan
            FROM potongan_gaji pt
            JOIN karyawan k ON k.id = pt.karyawan_id
            WHERE pt.bulan = ? AND pt.tahun = ?
            ORDER BY pt.tanggal_input DESC, pt.id DESC
            """,
            (bulan, tahun),
        ).fetchall()

        potongan_by_emp: dict[int, list[dict[str, Any]]] = {}
        all_potongan: list[dict[str, Any]] = []
        for pr in potongan_rows:
            p_item = dict(pr)
            potongan_by_emp.setdefault(int(p_item["karyawan_id"]), []).append(p_item)
            all_potongan.append(p_item)

        items: list[dict[str, Any]] = []
        total_kotor_all = 0
        total_potongan_all = 0
        total_hak = 0
        total_bayar = 0
        for k in karyawan_rows:
            kid = int(k["id"])
            c = counts_by_emp.get(kid, {})
            v_cnt = c.get("V", 0)
            j_cnt = c.get("J", 0)
            t_cnt = c.get("T", 0)
            x_cnt = c.get("X", 0)
            kotor = (v_cnt * tarif["V"]) + (j_cnt * tarif["J"]) + (t_cnt * tarif["T"]) + (x_cnt * tarif["X"])
            emp_potongan = potongan_by_emp.get(kid, [])
            total_pot = sum(int(x["nominal"]) for x in emp_potongan)
            hak = kotor - total_pot
            emp_logs = logs_by_emp.get(kid, [])
            bayar = sum(int(x["nominal_bayar"]) for x in emp_logs)
            sisa = hak - bayar

            # Include active employees OR inactive employees who had activity in this period
            if int(k["aktif"]) == 0 and kotor == 0 and total_pot == 0 and bayar == 0 and x_cnt == 0:
                continue

            total_kotor_all += kotor
            total_potongan_all += total_pot
            total_hak += hak
            total_bayar += bayar
            items.append(
                {
                    "id": kid,
                    "nama": k["nama"],
                    "aktif": int(k["aktif"]),
                    "V": v_cnt,
                    "J": j_cnt,
                    "T": t_cnt,
                    "X": x_cnt,
                    "total_kotor": kotor,
                    "total_potongan": total_pot,
                    "total_hak": hak,
                    "total_terbayar": bayar,
                    "sisa": sisa,
                    "jumlah_cicilan": len(emp_logs),
                    "jumlah_potongan": len(emp_potongan),
                    "status_bayar": _classify_payment_status(hak, bayar, kotor, total_pot),
                    "logs": emp_logs,
                    "potongan_list": emp_potongan,
                }
            )

        total_kurang_bayar = sum(max(0, it["sisa"]) for it in items)
        count_lunas = sum(1 for it in items if it["status_bayar"] in ("lunas", "lebih_bayar"))
        count_dicicil = sum(1 for it in items if it["status_bayar"] == "dicicil")
        count_belum_dibayar = sum(1 for it in items if it["status_bayar"] == "belum_dibayar")

        return {
            "status": "success",
            "periode": {"bulan": bulan, "tahun": tahun, "nama_bulan": NAMA_BULAN[bulan]},
            "tarif": tarif,
            "tarif_source": tarif_source,
            "items": items,
            "logs": all_logs,
            "potongan_logs": all_potongan,
            "summary": {
                "total_kotor": total_kotor_all,
                "total_potongan": total_potongan_all,
                "total_hak": total_hak,
                "total_terbayar": total_bayar,
                "total_sisa": total_hak - total_bayar,
                "total_kurang_bayar": total_kurang_bayar,
                "jumlah_cicilan": len(all_logs),
                "jumlah_potongan": len(all_potongan),
                "count_lunas": count_lunas,
                "count_dicicil": count_dicicil,
                "count_belum_dibayar": count_belum_dibayar,
                "status": _classify_payment_status(total_hak, total_bayar, total_kotor_all, total_potongan_all),
            },
        }

    def _handle_rekap(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)
        self._send_json(self._build_rekap_payload(conn, bulan, tahun))

    def _handle_rekap_csv(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        today = date.today()
        bulan = _parse_int(query.get("bulan", [today.month])[0], today.month, 1, 12)
        tahun = _parse_int(query.get("tahun", [today.year])[0], today.year, 2000, 2100)
        payload = self._build_rekap_payload(conn, bulan, tahun)

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([f"Rekap Absensi & Gaji - {NAMA_BULAN[bulan]} {tahun}"])
        writer.writerow(["Nama Karyawan", "Status", "V (Full)", "J (Jumat)", "T (Tengah)", "X (Alpa)", "Gaji Kotor (Rp)", "Potongan (Rp)", "Hak Bersih (Rp)", "Telah Dibayar (Rp)", "Sisa Saldo (Rp)"])
        for row in payload["items"]:
            writer.writerow(
                [
                    row["nama"],
                    "Aktif" if row["aktif"] == 1 else "Nonaktif",
                    row["V"],
                    row["J"],
                    row["T"],
                    row["X"],
                    row["total_kotor"],
                    row["total_potongan"],
                    row["total_hak"],
                    row["total_terbayar"],
                    row["sisa"],
                ]
            )
        writer.writerow([])
        writer.writerow(
            [
                "TOTAL",
                "",
                "",
                "",
                "",
                "",
                payload["summary"]["total_kotor"],
                payload["summary"]["total_potongan"],
                payload["summary"]["total_hak"],
                payload["summary"]["total_terbayar"],
                payload["summary"]["total_sisa"],
            ]
        )

        # UTF-8 BOM so Microsoft Excel detects Indonesian characters and columns cleanly
        csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
        filename = f"rekap_gaji_{tahun}_{bulan:02d}.csv"
        self._send_bytes(
            csv_bytes,
            "text/csv; charset=utf-8",
            200,
            [("Content-Disposition", f'attachment; filename="{filename}"')],
        )

    def _build_rekap_periode_payload(
        self,
        conn: sqlite3.Connection,
        bulan_awal: int,
        tahun_awal: int,
        bulan_akhir: int,
        tahun_akhir: int,
        karyawan_id: int = 0,
    ) -> dict[str, Any]:
        start_idx = tahun_awal * 12 + bulan_awal
        end_idx = tahun_akhir * 12 + bulan_akhir
        if start_idx > end_idx:
            raise ValueError("Periode awal tidak boleh melebihi periode akhir.")
        total_bulan = end_idx - start_idx + 1
        if total_bulan > 36:
            raise ValueError("Rentang periode maksimal 36 bulan.")

        per_bulan: list[dict[str, Any]] = []
        per_karyawan_map: dict[int, dict[str, Any]] = {}

        total_kotor_periode = 0
        total_potongan_periode = 0
        total_hak_periode = 0
        total_bayar_periode = 0
        total_kurang_periode = 0
        total_cicilan_periode = 0
        bulan_aktif_count = 0

        for idx in range(start_idx, end_idx + 1):
            y = (idx - 1) // 12
            b = ((idx - 1) % 12) + 1
            monthly = self._build_rekap_payload(conn, b, y)

            items = monthly["items"]
            logs = monthly["logs"]
            pot_logs = monthly["potongan_logs"]
            if karyawan_id > 0:
                items = [it for it in items if int(it["id"]) == karyawan_id]
                logs = [lg for lg in logs if int(lg["karyawan_id"]) == karyawan_id]
                pot_logs = [pl for pl in pot_logs if int(pl["karyawan_id"]) == karyawan_id]

            m_kotor = sum(it["total_kotor"] for it in items)
            m_potongan = sum(it["total_potongan"] for it in items)
            m_hak = sum(it["total_hak"] for it in items)
            m_bayar = sum(it["total_terbayar"] for it in items)
            m_sisa = m_hak - m_bayar
            m_kurang = sum(max(0, it["sisa"]) for it in items)
            m_cicilan = len(logs)
            m_status = _classify_payment_status(m_hak, m_bayar, m_kotor, m_potongan)
            has_activity = m_kotor > 0 or m_potongan > 0 or m_bayar > 0 or m_cicilan > 0 or any(
                (it["V"] + it["J"] + it["T"] + it["X"]) > 0 for it in items
            )

            if has_activity:
                bulan_aktif_count += 1
            total_kotor_periode += m_kotor
            total_potongan_periode += m_potongan
            total_hak_periode += m_hak
            total_bayar_periode += m_bayar
            total_kurang_periode += m_kurang
            total_cicilan_periode += m_cicilan

            per_bulan.append(
                {
                    "bulan": b,
                    "tahun": y,
                    "nama_bulan": NAMA_BULAN[b],
                    "label": f"{NAMA_BULAN[b]} {y}",
                    "tarif": monthly["tarif"],
                    "tarif_source": monthly["tarif_source"],
                    "total_kotor": m_kotor,
                    "total_potongan": m_potongan,
                    "total_hak": m_hak,
                    "total_terbayar": m_bayar,
                    "total_sisa": m_sisa,
                    "total_kurang_bayar": m_kurang,
                    "jumlah_cicilan": m_cicilan,
                    "status": m_status,
                    "has_activity": has_activity,
                    "items": items,
                    "logs": logs,
                    "potongan_logs": pot_logs,
                }
            )

            for it in items:
                kid = int(it["id"])
                entry = per_karyawan_map.get(kid)
                if entry is None:
                    entry = {
                        "id": kid,
                        "nama": it["nama"],
                        "aktif": it["aktif"],
                        "V": 0,
                        "J": 0,
                        "T": 0,
                        "X": 0,
                        "total_kotor": 0,
                        "total_potongan": 0,
                        "total_hak": 0,
                        "total_terbayar": 0,
                        "jumlah_cicilan": 0,
                        "bulan_aktif": 0,
                        "rincian_bulan": [],
                    }
                    per_karyawan_map[kid] = entry

                entry["V"] += it["V"]
                entry["J"] += it["J"]
                entry["T"] += it["T"]
                entry["X"] += it["X"]
                entry["total_kotor"] += it["total_kotor"]
                entry["total_potongan"] += it["total_potongan"]
                entry["total_hak"] += it["total_hak"]
                entry["total_terbayar"] += it["total_terbayar"]
                entry["jumlah_cicilan"] += it["jumlah_cicilan"]

                had_month_activity = (
                    it["total_kotor"] > 0
                    or it["total_potongan"] > 0
                    or it["total_terbayar"] > 0
                    or (it["V"] + it["J"] + it["T"] + it["X"]) > 0
                )
                if had_month_activity:
                    entry["bulan_aktif"] += 1
                    entry["rincian_bulan"].append(
                        {
                            "bulan": b,
                            "tahun": y,
                            "label": f"{NAMA_BULAN[b]} {y}",
                            "V": it["V"],
                            "J": it["J"],
                            "T": it["T"],
                            "X": it["X"],
                            "total_kotor": it["total_kotor"],
                            "total_potongan": it["total_potongan"],
                            "total_hak": it["total_hak"],
                            "total_terbayar": it["total_terbayar"],
                            "sisa": it["sisa"],
                            "jumlah_cicilan": it["jumlah_cicilan"],
                            "status_bayar": it["status_bayar"],
                            "logs": it["logs"],
                            "potongan_list": it["potongan_list"],
                        }
                    )

        per_karyawan: list[dict[str, Any]] = []
        for entry in per_karyawan_map.values():
            sisa = entry["total_hak"] - entry["total_terbayar"]
            entry["sisa"] = sisa
            entry["status_bayar"] = _classify_payment_status(
                entry["total_hak"],
                entry["total_terbayar"],
                entry["total_kotor"],
                entry["total_potongan"],
            )
            per_karyawan.append(entry)
        per_karyawan.sort(key=lambda x: (-x["aktif"], x["nama"]))

        persen_terbayar = (
            min(100, round((total_bayar_periode / total_hak_periode) * 100))
            if total_hak_periode > 0
            else (100 if total_bayar_periode > 0 else 0)
        )

        return {
            "status": "success",
            "filter": {
                "bulan_awal": bulan_awal,
                "tahun_awal": tahun_awal,
                "bulan_akhir": bulan_akhir,
                "tahun_akhir": tahun_akhir,
                "karyawan_id": karyawan_id,
                "label": f"{NAMA_BULAN[bulan_awal]} {tahun_awal} – {NAMA_BULAN[bulan_akhir]} {tahun_akhir}",
            },
            "summary": {
                "total_kotor": total_kotor_periode,
                "total_potongan": total_potongan_periode,
                "total_hak": total_hak_periode,
                "total_terbayar": total_bayar_periode,
                "total_sisa": total_hak_periode - total_bayar_periode,
                "total_kurang_bayar": total_kurang_periode,
                "jumlah_cicilan": total_cicilan_periode,
                "bulan_aktif": bulan_aktif_count,
                "total_bulan": total_bulan,
                "persen_terbayar": persen_terbayar,
            },
            "per_bulan": per_bulan,
            "per_karyawan": per_karyawan,
        }

    def _parse_periode_query(self, query: dict[str, list[str]]) -> tuple[int, int, int, int, int]:
        today = date.today()
        bulan_awal = _parse_int(query.get("bulan_awal", [1])[0], 1, 1, 12)
        tahun_awal = _parse_int(query.get("tahun_awal", [today.year])[0], today.year, 2000, 2100)
        bulan_akhir = _parse_int(query.get("bulan_akhir", [12])[0], 12, 1, 12)
        tahun_akhir = _parse_int(query.get("tahun_akhir", [today.year])[0], today.year, 2000, 2100)
        karyawan_id = _parse_int(query.get("karyawan_id", [0])[0], 0, 0)
        return bulan_awal, tahun_awal, bulan_akhir, tahun_akhir, karyawan_id

    def _handle_rekap_periode(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        b1, y1, b2, y2, kid = self._parse_periode_query(query)
        try:
            payload = self._build_rekap_periode_payload(conn, b1, y1, b2, y2, kid)
            self._send_json(payload)
        except ValueError as exc:
            self._send_json({"status": "error", "message": str(exc)}, 400)

    def _handle_rekap_periode_csv(self, conn: sqlite3.Connection, query: dict[str, list[str]]) -> None:
        b1, y1, b2, y2, kid = self._parse_periode_query(query)
        try:
            payload = self._build_rekap_periode_payload(conn, b1, y1, b2, y2, kid)
        except ValueError as exc:
            self._send_json({"status": "error", "message": str(exc)}, 400)
            return

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([f"Rekap Per Periode - {payload['filter']['label']}"])
        writer.writerow([])

        writer.writerow(["1. RINGKASAN PER BULAN"])
        writer.writerow(["Periode", "Gaji Kotor (Rp)", "Potongan (Rp)", "Hak Bersih (Rp)", "Dibayar / Dicicil (Rp)", "Jumlah Cicilan", "Sisa Saldo (Rp)", "Status"])
        for m in payload["per_bulan"]:
            if not m["has_activity"]:
                continue
            writer.writerow(
                [
                    m["label"],
                    m["total_kotor"],
                    m["total_potongan"],
                    m["total_hak"],
                    m["total_terbayar"],
                    m["jumlah_cicilan"],
                    m["total_sisa"],
                    m["status"],
                ]
            )
        writer.writerow(
            [
                "TOTAL PERIODE",
                payload["summary"]["total_kotor"],
                payload["summary"]["total_potongan"],
                payload["summary"]["total_hak"],
                payload["summary"]["total_terbayar"],
                payload["summary"]["jumlah_cicilan"],
                payload["summary"]["total_sisa"],
                "",
            ]
        )
        writer.writerow([])

        writer.writerow(["2. RINCIAN PER BULAN & KARYAWAN"])
        writer.writerow(["Periode", "Nama Karyawan", "V", "J", "T", "X", "Gaji Kotor (Rp)", "Potongan (Rp)", "Hak Bersih (Rp)", "Dibayar/Dicicil (Rp)", "Jml Cicilan", "Sisa Saldo (Rp)", "Status"])
        for m in payload["per_bulan"]:
            for it in m["items"]:
                if it["total_kotor"] == 0 and it["total_potongan"] == 0 and it["total_terbayar"] == 0 and (it["V"] + it["J"] + it["T"] + it["X"]) == 0:
                    continue
                writer.writerow(
                    [
                        m["label"],
                        it["nama"],
                        it["V"],
                        it["J"],
                        it["T"],
                        it["X"],
                        it["total_kotor"],
                        it["total_potongan"],
                        it["total_hak"],
                        it["total_terbayar"],
                        it["jumlah_cicilan"],
                        it["sisa"],
                        it["status_bayar"],
                    ]
                )
        writer.writerow([])

        writer.writerow(["3. RIWAYAT LOG CICILAN / PEMBAYARAN"])
        writer.writerow(["Periode", "Tanggal Bayar", "Nama Karyawan", "Keterangan", "Nominal Bayar (Rp)"])
        for m in payload["per_bulan"]:
            for lg in m["logs"]:
                writer.writerow(
                    [
                        m["label"],
                        lg["tanggal_bayar"],
                        lg["nama_karyawan"],
                        lg["keterangan"],
                        lg["nominal_bayar"],
                    ]
                )
        writer.writerow([])

        writer.writerow(["4. RIWAYAT POTONGAN GAJI"])
        writer.writerow(["Periode", "Tanggal Input", "Nama Karyawan", "Kategori", "Keterangan", "Nominal Potongan (Rp)"])
        for m in payload["per_bulan"]:
            for pl in m["potongan_logs"]:
                writer.writerow(
                    [
                        m["label"],
                        pl["tanggal_input"],
                        pl["nama_karyawan"],
                        pl["kategori"],
                        pl["keterangan"],
                        pl["nominal"],
                    ]
                )

        csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
        filename = f"rekap_periode_{y1}_{b1:02d}_sd_{y2}_{b2:02d}.csv"
        self._send_bytes(
            csv_bytes,
            "text/csv; charset=utf-8",
            200,
            [("Content-Disposition", f'attachment; filename="{filename}"')],
        )

    def _pin_in_use(self, conn: sqlite3.Connection, pin: str, exclude_uid: int | None = None) -> bool:
        rows = conn.execute("SELECT id, pin_hash FROM users WHERE pin_hash != ''").fetchall()
        for r in rows:
            if exclude_uid is not None and int(r["id"]) == int(exclude_uid):
                continue
            if verify_password(pin, r["pin_hash"]):
                return True
        return False

    def _handle_users_list(self, conn: sqlite3.Connection) -> None:
        rows = conn.execute(
            """
            SELECT id, nama, email, role, created_at,
                   CASE WHEN pin_hash != '' THEN 1 ELSE 0 END AS has_pin
            FROM users
            ORDER BY id ASC
            """
        ).fetchall()
        self._send_json({"status": "success", "data": [dict(r) for r in rows]})

    def _handle_users_create(self, conn: sqlite3.Connection) -> None:
        data = self._read_json()
        nama = str(data.get("nama") or "").strip()
        email = str(data.get("email") or "").strip().lower()
        role_raw = str(data.get("role") or "user").strip().lower()
        role = "admin" if role_raw == "admin" else "user"
        password_raw = str(data.get("password") or "") or "123456"
        pin_raw = str(data.get("pin") or "").strip()

        if not nama or not EMAIL_RE.match(email):
            self._send_json({"status": "error", "message": "Nama dan format email yang valid wajib diisi."}, 400)
            return
        if len(password_raw) < 5:
            self._send_json({"status": "error", "message": "Password minimal 5 karakter."}, 400)
            return
        if pin_raw and not PIN_RE.match(pin_raw):
            self._send_json({"status": "error", "message": "PIN harus berupa 4–8 digit angka."}, 400)
            return

        exists = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if exists:
            self._send_json({"status": "error", "message": "Email sudah digunakan oleh user lain."}, 409)
            return
        if pin_raw and self._pin_in_use(conn, pin_raw):
            self._send_json({"status": "error", "message": "PIN sudah digunakan oleh user lain."}, 409)
            return

        pin_hashed = hash_password(pin_raw) if pin_raw else ""
        with conn:
            cur = conn.execute(
                "INSERT INTO users (nama, email, password_hash, pin_hash, role) VALUES (?, ?, ?, ?, ?)",
                (nama, email, hash_password(password_raw), pin_hashed, role),
            )
            new_id = cur.lastrowid
        self._send_json({"status": "success", "message": "User baru berhasil ditambahkan.", "id": new_id}, 201)

    def _handle_users_update(self, conn: sqlite3.Connection, uid: int) -> None:
        data = self._read_json()
        nama = str(data.get("nama") or "").strip()
        role_raw = str(data.get("role") or "user").strip().lower()
        role = "admin" if role_raw == "admin" else "user"
        new_password = str(data.get("password") or "")
        new_pin = str(data.get("pin") or "").strip()
        clear_pin = bool(data.get("clear_pin", False))

        if not nama:
            self._send_json({"status": "error", "message": "Nama lengkap tidak boleh kosong."}, 400)
            return
        if new_password and len(new_password) < 5:
            self._send_json({"status": "error", "message": "Password baru minimal 5 karakter."}, 400)
            return
        if new_pin and not PIN_RE.match(new_pin):
            self._send_json({"status": "error", "message": "PIN harus berupa 4–8 digit angka."}, 400)
            return

        existing = conn.execute("SELECT id, role FROM users WHERE id = ?", (uid,)).fetchone()
        if not existing:
            self._send_json({"status": "error", "message": "User tidak ditemukan."}, 404)
            return

        if existing["role"] == "admin" and role != "admin":
            admin_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").fetchone()["cnt"]
            if admin_cnt <= 1:
                self._send_json({"status": "error", "message": "Minimal harus ada satu akun Admin aktif."}, 400)
                return

        if new_pin and not clear_pin and self._pin_in_use(conn, new_pin, exclude_uid=uid):
            self._send_json({"status": "error", "message": "PIN sudah digunakan oleh user lain."}, 409)
            return

        fields = ["nama = ?", "role = ?"]
        params: list[Any] = [nama, role]
        if new_password:
            fields.append("password_hash = ?")
            params.append(hash_password(new_password))
        if clear_pin:
            fields.append("pin_hash = ''")
        elif new_pin:
            fields.append("pin_hash = ?")
            params.append(hash_password(new_pin))
        params.append(uid)

        with conn:
            conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id = ?", params)
        self._send_json({"status": "success", "message": "Data user berhasil diperbarui."})

    def _handle_users_reset_password(self, conn: sqlite3.Connection, uid: int) -> None:
        data = self._read_json()
        new_pass = str(data.get("password") or "123456")
        if len(new_pass) < 5:
            self._send_json({"status": "error", "message": "Password minimal 5 karakter."}, 400)
            return

        exists = conn.execute("SELECT id FROM users WHERE id = ?", (uid,)).fetchone()
        if not exists:
            self._send_json({"status": "error", "message": "User tidak ditemukan."}, 404)
            return

        with conn:
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(new_pass), uid))
        self._send_json({"status": "success", "message": f"Password berhasil di-reset ke '{new_pass}'."})

    def _handle_users_delete(self, conn: sqlite3.Connection, uid: int, current_admin_id: int) -> None:
        if uid == current_admin_id:
            self._send_json({"status": "error", "message": "Tidak dapat menghapus akun yang sedang dipakai login."}, 400)
            return

        target = conn.execute("SELECT id, role FROM users WHERE id = ?", (uid,)).fetchone()
        if not target:
            self._send_json({"status": "error", "message": "User tidak ditemukan."}, 404)
            return

        if target["role"] == "admin":
            admin_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").fetchone()["cnt"]
            if admin_cnt <= 1:
                self._send_json({"status": "error", "message": "Tidak dapat menghapus Admin terakhir."}, 400)
                return

        with conn:
            conn.execute("DELETE FROM users WHERE id = ?", (uid,))
        self._send_json({"status": "success", "message": "User berhasil dihapus."})

    def _handle_backup_routes(
        self,
        method: str,
        path: str,
        query: dict[str, list[str]],
        conn: sqlite3.Connection,
        admin: dict[str, Any],
    ) -> None:
        if method == "GET" and path == "/api/backup/list":
            auto_created = None
            if query.get("auto", ["0"])[0] == "1":
                auto_created = db_mod.auto_daily_backup()
            self._send_json(
                {
                    "status": "success",
                    "data": db_mod.list_backups(),
                    "auto_backup": auto_created,
                }
            )
            return

        if method == "POST" and path == "/api/backup/create":
            data = self._read_json()
            btype = str(data.get("type") or "manual")
            info = db_mod.create_backup(btype)
            self._send_json({"status": "success", "message": "Backup SQLite berhasil dibuat.", "file": info}, 201)
            return

        if method == "GET" and path.startswith("/api/backup/download/"):
            fname = Path(unquote(path.split("/api/backup/download/", 1)[1])).name
            target = (db_mod.BACKUP_DIR / fname).resolve()
            if not str(target).startswith(str(db_mod.BACKUP_DIR.resolve())) or not target.is_file():
                self._send_json({"status": "error", "message": "File backup tidak ditemukan."}, 404)
                return
            self._send_bytes(
                target.read_bytes(),
                "application/octet-stream",
                200,
                [("Content-Disposition", f'attachment; filename="{fname}"')],
            )
            return

        if method == "DELETE" and path.startswith("/api/backup/file/"):
            fname = Path(unquote(path.split("/api/backup/file/", 1)[1])).name
            target = (db_mod.BACKUP_DIR / fname).resolve()
            if not str(target).startswith(str(db_mod.BACKUP_DIR.resolve())) or not target.is_file():
                self._send_json({"status": "error", "message": "File backup tidak ditemukan."}, 404)
                return
            target.unlink()
            self._send_json({"status": "success", "message": f"Backup '{fname}' dihapus."})
            return

        if method == "POST" and path.startswith("/api/backup/restore/"):
            fname = Path(unquote(path.split("/api/backup/restore/", 1)[1])).name
            target = (db_mod.BACKUP_DIR / fname).resolve()
            if not str(target).startswith(str(db_mod.BACKUP_DIR.resolve())) or not target.is_file():
                self._send_json({"status": "error", "message": "File backup tidak ditemukan."}, 404)
                return
            try:
                res = db_mod.restore_from_file(target)
                self._send_json(
                    {
                        "status": "success",
                        "message": f"Database dipulihkan dari '{fname}'. Cadangan pengaman: {res['safety_backup']}.",
                        **res,
                    }
                )
            except ValueError as exc:
                self._send_json({"status": "error", "message": str(exc)}, 400)
            return

        if method == "POST" and path == "/api/backup/upload-restore":
            raw = self._read_body(max_bytes=50 * 1024 * 1024)
            if not raw:
                self._send_json({"status": "error", "message": "Berkas .db kosong atau tidak terkirim."}, 400)
                return
            tmp_path: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(delete=False, suffix=".db") as tmp:
                    tmp.write(raw)
                    tmp_path = Path(tmp.name)
                res = db_mod.restore_from_file(tmp_path)
                self._send_json(
                    {
                        "status": "success",
                        "message": f"Database berhasil dipulihkan dari unggahan .db. Cadangan pengaman: {res['safety_backup']}.",
                        **res,
                    }
                )
            except ValueError as exc:
                self._send_json({"status": "error", "message": str(exc)}, 400)
            finally:
                if tmp_path and tmp_path.exists():
                    try:
                        tmp_path.unlink()
                    except OSError:
                        pass
            return

        if method == "POST" and path == "/api/backup/import-sql":
            data = self._read_json()
            sql_text = str(data.get("sql_text") or "")
            mode = str(data.get("mode") or "merge").lower()
            if not sql_text.strip():
                self._send_json({"status": "error", "message": "Isi file .sql tidak boleh kosong."}, 400)
                return
            safety = db_mod.create_backup("pre_import")
            try:
                result = import_mysql_sql(conn, sql_text, mode=mode, preserve_user_id=admin["id"])
                self._send_json(
                    {
                        "status": "success",
                        "message": "Impor data MySQL .sql selesai.",
                        "safety_backup": safety["filename"],
                        **result,
                    }
                )
            except ValueError as exc:
                self._send_json({"status": "error", "message": str(exc)}, 400)
            return

        if method == "POST" and path == "/api/backup/reset":
            data = self._read_json()
            confirm = str(data.get("confirm") or "").strip()
            include_tarif = bool(data.get("include_tarif", False))
            if confirm != "RESET":
                self._send_json({"status": "error", "message": "Ketik 'RESET' untuk konfirmasi pengosongan data."}, 400)
                return
            res = db_mod.reset_transactions(include_tarif=include_tarif)
            self._send_json(
                {
                    "status": "success",
                    "message": f"Riwayat absensi & pembayaran dikosongkan (users & karyawan aman). Cadangan pengaman: {res['safety_backup']}.",
                    **res,
                }
            )
            return

        self._send_json({"status": "error", "message": "Endpoint backup tidak ditemukan."}, 404)

    def _handle_update_routes(
        self,
        method: str,
        path: str,
        query: dict[str, list[str]],
    ) -> None:
        if method == "GET" and path == "/api/update/status":
            self._send_json(
                {
                    "status": "success",
                    "local_version": updater_mod.get_local_version(),
                    "state": updater_mod.load_state(),
                    "config": updater_mod.get_public_config(),
                    "is_systemd": bool(os.environ.get("INVOCATION_ID")),
                }
            )
            return

        if method == "POST" and path == "/api/update/config":
            self._send_json(
                {
                    "status": "error",
                    "message": "Pengaturan update dikunci dan hanya dapat diubah melalui file .env / environment server.",
                },
                403,
            )
            return

        if method == "GET" and path == "/api/update/check":
            force = str(query.get("force", ["0"])[0] or "0") == "1"
            res = updater_mod.check_updates(channel="release", force=force)
            self._send_json({"status": "success", **res})
            return

        if method == "POST" and path == "/api/update/apply":
            data = self._read_json()
            channel = str(data.get("channel") or "release").lower()
            if channel != "release":
                self._send_json(
                    {"status": "error", "message": "Update aplikasi hanya mendukung channel Release."},
                    400,
                )
                return
            try:
                res = updater_mod.apply_update(channel="release")
                self._send_json(res)
            except ValueError as exc:
                self._send_json({"status": "error", "message": str(exc)}, 400)
            except RuntimeError as exc:
                self._send_json({"status": "error", "message": str(exc)}, 502)
            return

        if method == "POST" and path == "/api/update/restart":
            cb = getattr(self.server, "request_restart", None)
            if callable(cb):
                cb()
                self._send_json(
                    {
                        "status": "success",
                        "restarting": True,
                        "message": "Server sedang di-restart. Halaman akan dimuat ulang otomatis...",
                    }
                )
            else:
                self._send_json(
                    {
                        "status": "success",
                        "restarting": False,
                        "message": "Mode embedded tidak mendukung restart otomatis; silakan restart layanan secara manual.",
                    }
                )
            return

        self._send_json({"status": "error", "message": "Endpoint update tidak ditemukan."}, 404)

    def _handle_apk_download(self) -> None:
        info = updater_mod.check_apk_release(force=False)
        local_apk = updater_mod.get_local_apk_info()

        # Prefer GitHub Release redirect if GitHub has a newer version than local, otherwise serve local file directly
        if info.get("source") == "github_release" and info.get("github_download_url"):
            target_url = str(info["github_download_url"])
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", target_url)
            self.send_header("Content-Length", "0")
            self._send_security_headers()
            self.end_headers()
            return

        if local_apk and Path(str(local_apk["path"])).is_file():
            apk_path = Path(str(local_apk["path"]))
            fname = apk_path.name
            size = apk_path.stat().st_size
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/vnd.android.package-archive")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            with open(apk_path, "rb") as fh:
                while True:
                    chunk = fh.read(64 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            return

        if info.get("github_download_url"):
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", str(info["github_download_url"]))
            self.send_header("Content-Length", "0")
            self._send_security_headers()
            self.end_headers()
            return

        self._send_json(
            {
                "status": "error",
                "message": "File APK belum tersedia di server lokal maupun GitHub Releases.",
                "releases_url": info.get("releases_url", ""),
            },
            404,
        )

