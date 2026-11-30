"""Entry point for AbsenApp Portable (Zero-Dependency Python + SQLite)."""

import argparse
from http.server import ThreadingHTTPServer
import os
import sys
import threading
import webbrowser

from server import db as db_mod
from server.env import load_dotenv
from server.handlers import AbsenRequestHandler, detect_lan_ip


def run_server(host: str = "0.0.0.0", port: int = 8080, open_browser: bool = True) -> None:
    """Initialize SQLite DB and start the multi-threaded HTTP server."""
    db_mod.init_db()
    server = ThreadingHTTPServer((host, port), AbsenRequestHandler)
    actual_port = server.server_address[1]
    lan_ip = detect_lan_ip()
    local_url = f"http://localhost:{actual_port}"
    lan_url = f"http://{lan_ip}:{actual_port}"

    def request_restart() -> None:
        def _do_restart() -> None:
            try:
                server.shutdown()
                server.server_close()
            except Exception:
                pass
            # Under systemd (INVOCATION_ID present), exiting lets Restart=always launch the new process cleanly.
            if os.environ.get("INVOCATION_ID"):
                os._exit(0)
            os.execv(sys.executable, [sys.executable] + sys.argv)

        threading.Timer(0.6, _do_restart).start()

    server.request_restart = request_restart  # type: ignore[attr-defined]

    print("=" * 60)
    print("  ABSENAPP PORTABLE (Python + SQLite)")
    print("=" * 60)
    print(f"  Database : {db_mod.DB_PATH}")
    print(f"  Lokal PC : {local_url}")
    print(f"  HP / LAN : {lan_url}")
    print("-" * 60)
    print("  Akun Awal: admin@admin.com  |  Pass: admin123")
    print("  Tekan Ctrl+C untuk menghentikan server.")
    print("=" * 60)

    is_headless_linux = sys.platform != "win32" and not os.environ.get("DISPLAY")
    if open_browser and not is_headless_linux:
        threading.Timer(0.8, lambda: webbrowser.open(local_url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nMenghentikan server...")
    finally:
        server.server_close()


def main() -> int:
    load_dotenv()
    default_host = os.environ.get("HOST", "0.0.0.0")
    try:
        default_port = int(os.environ.get("PORT", "8080"))
    except ValueError:
        default_port = 8080

    parser = argparse.ArgumentParser(description="Jalankan AbsenApp Portable.")
    parser.add_argument("--host", default=default_host, help="Alamat bind server (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=default_port, help="Port server HTTP (default: 8080)")
    parser.add_argument("--no-browser", action="store_true", help="Jangan buka browser otomatis")
    args = parser.parse_args()

    try:
        run_server(host=args.host, port=args.port, open_browser=not args.no_browser)
        return 0
    except OSError as exc:
        print(f"Gagal menjalankan server pada {args.host}:{args.port} -> {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
