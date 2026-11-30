"""Importer for legacy MySQL / phpMyAdmin / mysqldump .sql files into SQLite."""

import re
import sqlite3
from typing import Any

from .auth import hash_password

DEFAULT_TABLE_COLUMNS: dict[str, list[str]] = {
    "karyawan": ["id", "nama", "aktif"],
    "absensi": ["id", "karyawan_id", "tanggal", "kode", "status_bayar"],
    "tarif": ["id", "bulan", "tahun", "v", "j", "t", "x"],
    "pembayaran_gaji_log": ["id", "karyawan_id", "bulan", "tahun", "nominal_bayar", "keterangan", "tanggal_bayar"],
    "users": ["id", "nama", "email", "password", "role", "created_at"],
}

INSERT_HEAD_RE = re.compile(
    r"^INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-zA-Z0-9_]+)`?\s*(?:\(([^)]*)\))?\s*VALUES\s*(.+)$",
    re.IGNORECASE | re.DOTALL,
)


def _split_sql_statements(sql_text: str) -> list[str]:
    """Split SQL text into individual statements while respecting single-quoted strings."""
    cleaned_lines: list[str] = []
    for raw_line in sql_text.splitlines():
        stripped = raw_line.strip()
        if (
            not stripped
            or stripped.startswith("--")
            or stripped.startswith("mysqldump:")
            or stripped.startswith("/*!")
        ):
            continue
        cleaned_lines.append(raw_line)

    text = "\n".join(cleaned_lines)
    statements: list[str] = []
    buf: list[str] = []
    in_string = False
    in_block_comment = False
    i = 0
    n = len(text)

    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""

        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 2
            else:
                i += 1
            continue

        if not in_string and ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue

        if ch == "'" and not in_string:
            in_string = True
            buf.append(ch)
            i += 1
            continue

        if in_string:
            if ch == "\\" and i + 1 < n:
                buf.append(ch)
                buf.append(nxt)
                i += 2
                continue
            if ch == "'" and nxt == "'":
                buf.append("''")
                i += 2
                continue
            if ch == "'":
                in_string = False
            buf.append(ch)
            i += 1
            continue

        if ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
        else:
            buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


def _unescape_mysql_string(raw: str) -> str:
    """Decode MySQL string escape sequences inside a single-quoted literal."""
    escapes = {
        "0": "\0",
        "b": "\b",
        "n": "\n",
        "r": "\r",
        "t": "\t",
        "Z": "\x1a",
        "\\": "\\",
        "'": "'",
        '"': '"',
    }
    out: list[str] = []
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == "\\" and i + 1 < n:
            nxt = raw[i + 1]
            out.append(escapes.get(nxt, nxt))
            i += 2
        elif ch == "'" and i + 1 < n and raw[i + 1] == "'":
            out.append("'")
            i += 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _parse_values_tuples(values_sql: str) -> list[list[Any]]:
    """Parse `(v1, v2), (v3, v4)` tuple lists from an INSERT statement."""
    rows: list[list[Any]] = []
    i = 0
    n = len(values_sql)

    while i < n:
        while i < n and values_sql[i] in " \t\r\n,":
            i += 1
        if i >= n:
            break
        if values_sql[i] != "(":
            i += 1
            continue

        i += 1  # skip '('
        row: list[Any] = []
        while i < n:
            while i < n and values_sql[i] in " \t\r\n":
                i += 1
            if i >= n:
                break
            if values_sql[i] == ")":
                i += 1
                break

            if values_sql[i] == "'":
                i += 1
                start = i
                raw_chars: list[str] = []
                while i < n:
                    ch = values_sql[i]
                    nxt = values_sql[i + 1] if i + 1 < n else ""
                    if ch == "\\" and i + 1 < n:
                        raw_chars.append(ch)
                        raw_chars.append(nxt)
                        i += 2
                        continue
                    if ch == "'" and nxt == "'":
                        raw_chars.append("''")
                        i += 2
                        continue
                    if ch == "'":
                        i += 1
                        break
                    raw_chars.append(ch)
                    i += 1
                row.append(_unescape_mysql_string("".join(raw_chars)))
                while i < n and values_sql[i] in " \t\r\n":
                    i += 1
                if i < n and values_sql[i] == ",":
                    i += 1
            else:
                start = i
                while i < n and values_sql[i] not in ",)":
                    i += 1
                token = values_sql[start:i].strip()
                if token.upper() == "NULL":
                    row.append(None)
                else:
                    try:
                        if "." in token:
                            row.append(float(token))
                        else:
                            row.append(int(token))
                    except ValueError:
                        row.append(token)
                if i < n and values_sql[i] == ",":
                    i += 1
        rows.append(row)
    return rows


def _to_int(val: Any, default: int = 0) -> int:
    if val is None or val == "":
        return default
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def import_mysql_sql(
    conn: sqlite3.Connection,
    sql_text: str,
    mode: str = "merge",
    preserve_user_id: int | None = None,
) -> dict[str, Any]:
    """Parse MySQL dump SQL and import records safely into SQLite."""
    if mode not in ("merge", "replace"):
        raise ValueError("Mode impor harus 'merge' atau 'replace'.")

    extracted: dict[str, list[dict[str, Any]]] = {t: [] for t in DEFAULT_TABLE_COLUMNS}

    for stmt in _split_sql_statements(sql_text):
        match = INSERT_HEAD_RE.match(stmt)
        if not match:
            continue
        table = match.group(1).lower()
        if table not in DEFAULT_TABLE_COLUMNS:
            continue
        col_part = match.group(2)
        values_part = match.group(3)

        if col_part:
            cols = [c.strip().strip("`").lower() for c in col_part.split(",")]
        else:
            cols = DEFAULT_TABLE_COLUMNS[table]

        for values in _parse_values_tuples(values_part):
            if len(values) != len(cols):
                continue
            extracted[table].append(dict(zip(cols, values)))

    imported_counts = {
        "karyawan": 0,
        "tarif": 0,
        "absensi": 0,
        "pembayaran": 0,
        "users": 0,
    }
    warnings: list[str] = []

    with conn:
        if mode == "replace":
            conn.execute("DELETE FROM absensi")
            conn.execute("DELETE FROM pembayaran_gaji_log")
            conn.execute("DELETE FROM potongan_gaji")
            conn.execute("DELETE FROM tarif")
            conn.execute("DELETE FROM karyawan")
            if preserve_user_id is not None:
                conn.execute("DELETE FROM users WHERE id != ?", (int(preserve_user_id),))
            else:
                conn.execute("DELETE FROM users")

        # 1. Karyawan
        for row in extracted["karyawan"]:
            kid = _to_int(row.get("id"))
            nama = str(row.get("nama") or "").strip().upper()
            aktif = 1 if _to_int(row.get("aktif"), 1) else 0
            if not nama:
                continue
            if kid > 0:
                conn.execute(
                    """
                    INSERT INTO karyawan (id, nama, aktif) VALUES (?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET nama = excluded.nama, aktif = excluded.aktif
                    """,
                    (kid, nama, aktif),
                )
            else:
                conn.execute("INSERT INTO karyawan (nama, aktif) VALUES (?, ?)", (nama, aktif))
            imported_counts["karyawan"] += 1

        existing_karyawan_ids = {
            r[0] for r in conn.execute("SELECT id FROM karyawan").fetchall()
        }

        # 2. Tarif
        for row in extracted["tarif"]:
            bulan = _to_int(row.get("bulan"))
            tahun = _to_int(row.get("tahun"))
            if not (1 <= bulan <= 12) or tahun < 1900:
                continue
            v = _to_int(row.get("v"))
            j = _to_int(row.get("j"))
            t = _to_int(row.get("t"))
            x = _to_int(row.get("x"))
            conn.execute(
                """
                INSERT INTO tarif (bulan, tahun, v, j, t, x) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(bulan, tahun) DO UPDATE SET
                    v = excluded.v, j = excluded.j, t = excluded.t, x = excluded.x
                """,
                (bulan, tahun, v, j, t, x),
            )
            imported_counts["tarif"] += 1

        # 3. Absensi
        for row in extracted["absensi"]:
            kid = _to_int(row.get("karyawan_id"))
            tanggal = str(row.get("tanggal") or "").strip()
            kode = str(row.get("kode") or "").strip().upper()
            status_bayar = _to_int(row.get("status_bayar"), 0)

            if kode == "-" or kode not in ("V", "J", "T", "X"):
                continue
            if kid not in existing_karyawan_ids:
                warnings.append(f"Absensi tanggal {tanggal} dilewati (karyawan_id={kid} tidak ada di master karyawan).")
                continue
            if not tanggal:
                continue

            conn.execute(
                """
                INSERT INTO absensi (karyawan_id, tanggal, kode, status_bayar)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(karyawan_id, tanggal) DO UPDATE SET
                    kode = excluded.kode,
                    status_bayar = excluded.status_bayar
                """,
                (kid, tanggal, kode, status_bayar),
            )
            imported_counts["absensi"] += 1

        # 4. Pembayaran Gaji Log
        for row in extracted["pembayaran_gaji_log"]:
            kid = _to_int(row.get("karyawan_id"))
            bulan = _to_int(row.get("bulan"))
            tahun = _to_int(row.get("tahun"))
            nominal = _to_int(row.get("nominal_bayar"))
            ket_raw = row.get("keterangan")
            keterangan = str(ket_raw).strip() if ket_raw is not None and str(ket_raw).strip() else "Cicilan Gaji"
            tgl = str(row.get("tanggal_bayar") or "").strip()

            if kid not in existing_karyawan_ids:
                warnings.append(
                    f"Log pembayaran Rp {nominal:,} ({bulan}/{tahun}) dilewati karena karyawan_id={kid} tidak ditemukan di tabel karyawan."
                )
                continue
            if nominal <= 0 or not (1 <= bulan <= 12):
                continue

            if mode == "merge":
                dup = conn.execute(
                    """
                    SELECT id FROM pembayaran_gaji_log
                    WHERE karyawan_id = ? AND bulan = ? AND tahun = ? AND nominal_bayar = ? AND tanggal_bayar = ?
                    LIMIT 1
                    """,
                    (kid, bulan, tahun, nominal, tgl),
                ).fetchone()
                if dup:
                    continue

            if tgl:
                conn.execute(
                    """
                    INSERT INTO pembayaran_gaji_log (karyawan_id, bulan, tahun, nominal_bayar, keterangan, tanggal_bayar)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (kid, bulan, tahun, nominal, keterangan, tgl),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO pembayaran_gaji_log (karyawan_id, bulan, tahun, nominal_bayar, keterangan)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (kid, bulan, tahun, nominal, keterangan),
                )
            imported_counts["pembayaran"] += 1

        # 5. Users
        default_imported_hash = hash_password("123456")
        for row in extracted["users"]:
            nama = str(row.get("nama") or "").strip()
            email = str(row.get("email") or "").strip().lower()
            role_raw = str(row.get("role") or "user").strip().lower()
            role = "admin" if role_raw == "admin" else "user"
            if not nama or not email:
                continue

            exists = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
            if exists:
                continue

            conn.execute(
                "INSERT INTO users (nama, email, password_hash, role) VALUES (?, ?, ?, ?)",
                (nama, email, default_imported_hash, role),
            )
            imported_counts["users"] += 1

    note = ""
    if imported_counts["users"] > 0:
        note = "User hasil impor dari MySQL menggunakan password sementara '123456' (hash PHP bcrypt tidak kompatibel dengan stdlib Python)."

    return {
        "imported": imported_counts,
        "warnings": warnings,
        "note": note,
    }
