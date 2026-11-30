"""CLI utility to migrate a legacy MySQL/phpMyAdmin .sql dump into SQLite."""

import argparse
from pathlib import Path
import sys

from server import db as db_mod
from server.importer import import_mysql_sql


def main() -> int:
    parser = argparse.ArgumentParser(description="Impor file .sql MySQL/phpMyAdmin ke database SQLite AbsenApp Portable.")
    parser.add_argument("sql_file", help="Path menuju file .sql (mis. ../app-absen.sql)")
    parser.add_argument(
        "--replace",
        action="store_true",
        help="Kosongkan data lama di SQLite sebelum mengimpor (default: gabung/merge)",
    )
    args = parser.parse_args()

    sql_path = Path(args.sql_file)
    if not sql_path.is_file():
        print(f"File tidak ditemukan: {sql_path}", file=sys.stderr)
        return 1

    db_mod.init_db()
    sql_text = sql_path.read_text(encoding="utf-8", errors="replace")
    mode = "replace" if args.replace else "merge"

    conn = db_mod.get_conn()
    try:
        result = import_mysql_sql(conn, sql_text, mode=mode)
    finally:
        conn.close()

    print(f"Impor selesai ({mode}) dari: {sql_path}")
    for table, count in result["imported"].items():
        print(f"  - {table}: {count} baris")
    if result["warnings"]:
        print("Peringatan:")
        for w in result["warnings"]:
            print(f"  * {w}")
    if result["note"]:
        print(f"Catatan: {result['note']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
