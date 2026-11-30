"""SQLite database management, schema initialization, and backup/restore utilities."""

from datetime import date, datetime
import os
from pathlib import Path
import sqlite3
from typing import Any

from .auth import hash_password

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("ABSEN_DATA_DIR", BASE_DIR / "data"))
BACKUP_DIR = Path(os.environ.get("ABSEN_BACKUP_DIR", BASE_DIR / "backups"))
DB_PATH = Path(os.environ.get("ABSEN_DB_PATH", DATA_DIR / "absen.db"))

REQUIRED_TABLES = ("users", "karyawan", "absensi", "tarif", "pembayaran_gaji_log")
DEFAULT_TARIF = {"V": 150000, "J": 100000, "T": 75000, "X": 0}
MAX_BACKUPS = 10


def configure_paths(data_dir: Path | str | None = None, backup_dir: Path | str | None = None, db_path: Path | str | None = None) -> None:
    """Allow overriding storage paths cleanly (used primarily for automated testing)."""
    global DATA_DIR, BACKUP_DIR, DB_PATH
    if data_dir is not None:
        DATA_DIR = Path(data_dir)
    if backup_dir is not None:
        BACKUP_DIR = Path(backup_dir)
    if db_path is not None:
        DB_PATH = Path(db_path)
    elif data_dir is not None:
        DB_PATH = DATA_DIR / "absen.db"


def ensure_dirs() -> None:
    """Ensure data and backup directories exist."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)


def get_conn(db_path: Path | None = None) -> sqlite3.Connection:
    """Open a configured SQLite connection with WAL mode and FK constraints enabled."""
    ensure_dirs()
    target = Path(db_path) if db_path is not None else DB_PATH
    conn = sqlite3.connect(str(target), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def init_db() -> None:
    """Create schema tables, indexes, and seed initial admin user when empty."""
    ensure_dirs()
    conn = get_conn()
    try:
        with conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nama TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    password_hash TEXT NOT NULL,
                    pin_hash TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
                    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
                );

                CREATE TABLE IF NOT EXISTS karyawan (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nama TEXT NOT NULL,
                    aktif INTEGER NOT NULL DEFAULT 1 CHECK (aktif IN (0, 1)),
                    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
                );

                CREATE TABLE IF NOT EXISTS absensi (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    karyawan_id INTEGER NOT NULL,
                    tanggal TEXT NOT NULL,
                    kode TEXT NOT NULL CHECK (kode IN ('V', 'J', 'T', 'X')),
                    status_bayar INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY (karyawan_id) REFERENCES karyawan(id) ON DELETE CASCADE,
                    UNIQUE (karyawan_id, tanggal)
                );

                CREATE INDEX IF NOT EXISTS idx_absensi_tanggal
                    ON absensi (tanggal);

                CREATE INDEX IF NOT EXISTS idx_absensi_karyawan_tanggal
                    ON absensi (karyawan_id, tanggal);

                CREATE TABLE IF NOT EXISTS tarif (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    bulan INTEGER NOT NULL CHECK (bulan BETWEEN 1 AND 12),
                    tahun INTEGER NOT NULL,
                    v INTEGER NOT NULL DEFAULT 0,
                    j INTEGER NOT NULL DEFAULT 0,
                    t INTEGER NOT NULL DEFAULT 0,
                    x INTEGER NOT NULL DEFAULT 0,
                    UNIQUE (bulan, tahun)
                );

                CREATE TABLE IF NOT EXISTS pembayaran_gaji_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    karyawan_id INTEGER NOT NULL,
                    bulan INTEGER NOT NULL CHECK (bulan BETWEEN 1 AND 12),
                    tahun INTEGER NOT NULL,
                    nominal_bayar INTEGER NOT NULL CHECK (nominal_bayar > 0),
                    keterangan TEXT NOT NULL DEFAULT 'Cicilan Gaji',
                    tanggal_bayar TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                    FOREIGN KEY (karyawan_id) REFERENCES karyawan(id) ON DELETE RESTRICT
                );

                CREATE INDEX IF NOT EXISTS idx_pembayaran_periode
                    ON pembayaran_gaji_log (tahun, bulan, karyawan_id);

                CREATE TABLE IF NOT EXISTS potongan_gaji (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    karyawan_id INTEGER NOT NULL,
                    bulan INTEGER NOT NULL CHECK (bulan BETWEEN 1 AND 12),
                    tahun INTEGER NOT NULL,
                    kategori TEXT NOT NULL DEFAULT 'Potongan Lainnya',
                    nominal INTEGER NOT NULL CHECK (nominal > 0),
                    keterangan TEXT NOT NULL DEFAULT '',
                    tanggal_input TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                    FOREIGN KEY (karyawan_id) REFERENCES karyawan(id) ON DELETE RESTRICT
                );

                CREATE INDEX IF NOT EXISTS idx_potongan_periode
                    ON potongan_gaji (tahun, bulan, karyawan_id);
                """
            )

            # Idempotent migration: add pin_hash column on existing databases if missing
            user_cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
            if "pin_hash" not in user_cols:
                conn.execute("ALTER TABLE users ADD COLUMN pin_hash TEXT NOT NULL DEFAULT ''")

            count_row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
            if count_row["cnt"] == 0:
                conn.execute(
                    "INSERT INTO users (nama, email, password_hash, pin_hash, role) VALUES (?, ?, ?, ?, ?)",
                    ("Administrator", "admin@admin.com", hash_password("admin123"), hash_password("123456"), "admin"),
                )
            else:
                pin_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE pin_hash != ''").fetchone()["cnt"]
                if pin_cnt == 0:
                    first_admin = conn.execute(
                        "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1"
                    ).fetchone()
                    if first_admin:
                        conn.execute(
                            "UPDATE users SET pin_hash = ? WHERE id = ?",
                            (hash_password("123456"), int(first_admin["id"])),
                        )
    finally:
        conn.close()


def get_effective_tarif(conn: sqlite3.Connection, bulan: int, tahun: int) -> tuple[dict[str, int], str]:
    """Return effective daily rates for (bulan, tahun) plus source ('exact', 'inherited', or 'default')."""
    row = conn.execute(
        "SELECT v, j, t, x FROM tarif WHERE bulan = ? AND tahun = ?",
        (bulan, tahun),
    ).fetchone()
    if row:
        return {"V": int(row["v"]), "J": int(row["j"]), "T": int(row["t"]), "X": int(row["x"])}, "exact"

    target_period = tahun * 12 + bulan
    prior = conn.execute(
        """
        SELECT v, j, t, x
        FROM tarif
        WHERE (tahun * 12 + bulan) < ?
        ORDER BY tahun DESC, bulan DESC
        LIMIT 1
        """,
        (target_period,),
    ).fetchone()
    if prior:
        return {"V": int(prior["v"]), "J": int(prior["j"]), "T": int(prior["t"]), "X": int(prior["x"])}, "inherited"

    return dict(DEFAULT_TARIF), "default"


def _rotate_backups(max_keep: int = MAX_BACKUPS) -> None:
    """Keep at most `max_keep` newest backup files in BACKUP_DIR."""
    files = sorted(BACKUP_DIR.glob("absensi_backup_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old_file in files[max_keep:]:
        try:
            old_file.unlink()
        except OSError:
            pass


def create_backup(backup_type: str = "manual") -> dict[str, Any]:
    """Create a consistent SQLite snapshot using the online backup API."""
    ensure_dirs()
    safe_type = "".join(ch for ch in backup_type if ch.isalnum() or ch in ("_", "-")) or "manual"
    timestamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"absensi_backup_{safe_type}_{timestamp}.db"
    target = BACKUP_DIR / filename
    counter = 1
    while target.exists():
        filename = f"absensi_backup_{safe_type}_{timestamp}_{counter}.db"
        target = BACKUP_DIR / filename
        counter += 1

    src_conn = get_conn()
    dst_conn = sqlite3.connect(str(target), timeout=10.0)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    _rotate_backups()
    stat = target.stat()
    return {
        "filename": filename,
        "size_kb": round(stat.st_size / 1024, 2),
        "date": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
        "type": safe_type,
    }


def auto_daily_backup() -> dict[str, Any]:
    """Create an automatic daily backup if none exists for today."""
    ensure_dirs()
    today_prefix = f"absensi_backup_auto_{date.today().strftime('%Y-%m-%d')}_"
    existing = list(BACKUP_DIR.glob(f"{today_prefix}*.db"))
    if existing:
        return {"created": False, "filename": existing[0].name}
    info = create_backup("auto")
    return {"created": True, "filename": info["filename"], "info": info}


def list_backups() -> list[dict[str, Any]]:
    """List available .db backups sorted newest-first."""
    ensure_dirs()
    files = sorted(BACKUP_DIR.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    items: list[dict[str, Any]] = []
    for f in files:
        stat = f.stat()
        name = f.name
        btype = "manual"
        parts = name.split("_")
        if name.startswith("absensi_backup_") and len(parts) >= 4:
            btype = parts[2]
        items.append(
            {
                "filename": name,
                "size_kb": round(stat.st_size / 1024, 2),
                "date": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
                "type": btype,
            }
        )
    return items


def validate_sqlite_file(path: Path) -> tuple[bool, str]:
    """Validate SQLite header, integrity, and presence of required app tables."""
    if not path.exists() or not path.is_file():
        return False, "File backup tidak ditemukan."
    if path.stat().st_size < 100:
        return False, "File terlalu kecil atau rusak."

    with open(path, "rb") as fh:
        header = fh.read(16)
    if header != b"SQLite format 3\x00":
        return False, "Format file bukan database SQLite (.db) yang valid."

    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5.0)
        integrity = conn.execute("PRAGMA integrity_check").fetchone()
        if not integrity or str(integrity[0]).lower() != "ok":
            return False, "Pemeriksaan integritas SQLite gagal."

        rows = conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        found = {r[0] for r in rows}
        missing = [t for t in REQUIRED_TABLES if t not in found]
        if missing:
            return False, f"Struktur tabel tidak lengkap (hilang: {', '.join(missing)})."
        return True, "OK"
    except sqlite3.Error as exc:
        return False, f"Gagal membaca database SQLite: {exc}"
    finally:
        if conn is not None:
            conn.close()


def restore_from_file(source_path: Path) -> dict[str, Any]:
    """Validate backup file, snapshot current DB as pre_restore, and restore via online backup API."""
    ok, msg = validate_sqlite_file(source_path)
    if not ok:
        raise ValueError(msg)

    safety = create_backup("pre_restore")

    src_conn = sqlite3.connect(f"file:{source_path}?mode=ro", uri=True, timeout=10.0)
    dst_conn = get_conn()
    try:
        src_conn.backup(dst_conn)
    finally:
        src_conn.close()
        dst_conn.close()

    # Re-run init_db cleanly in case backup came from an older schema missing an index
    init_db()
    return {"safety_backup": safety["filename"]}


def reset_transactions(include_tarif: bool = False) -> dict[str, Any]:
    """Clear attendance and payroll logs inside a transaction while preserving users & karyawan."""
    safety = create_backup("pre_reset")
    conn = get_conn()
    try:
        with conn:
            conn.execute("DELETE FROM absensi")
            conn.execute("DELETE FROM pembayaran_gaji_log")
            conn.execute("DELETE FROM potongan_gaji")
            if include_tarif:
                conn.execute("DELETE FROM tarif")
    finally:
        conn.close()
    return {"safety_backup": safety["filename"]}
