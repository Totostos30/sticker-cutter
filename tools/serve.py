"""Крой — локальный сервер: отдаёт файлы, следит за активностью и тихо выключается.

Окружение:
  KROY_IDLE_MIN — сколько минут без активности держаться (по умолчанию 60)
  KROY_DEBUG=1  — печатать запросы

Запуск:  python tools/serve.py 15873
"""
from __future__ import annotations

import functools
import http.server
import os
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = "127.0.0.1"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "15873"))
IDLE_MIN = float(os.environ.get("KROY_IDLE_MIN", "60"))
DEBUG = os.environ.get("KROY_DEBUG") == "1"

_lock = threading.Lock()
_last = time.time()
_stopping = False


def touch() -> None:
    global _last
    with _lock:
        _last = time.time()


def stop(reason: str) -> None:
    global _stopping
    with _lock:
        if _stopping:
            return
        _stopping = True
    print(f"Крой: {reason} — сервер остановлен. Запустите start.vbs заново.", flush=True)
    os._exit(0)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self) -> None:  # noqa: N802
        touch()
        path = self.path.split("?", 1)[0]
        if DEBUG:
            print("GET", path, flush=True)
        if path == "/ping":
            self.send_response(204)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        if path == "/shutdown":
            self._bye()
            return
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        touch()
        path = self.path.split("?", 1)[0]
        if DEBUG:
            print("POST", path, flush=True)
        if path == "/shutdown":
            self._bye()
            return
        self.send_error(405, "Method not allowed")

    def _bye(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        try:
            self.wfile.write(b"bye")
        except OSError:
            pass
        threading.Thread(target=stop, args=("команда из браузера",), daemon=True).start()

    def log_message(self, fmt, *args):  # noqa: A003
        if DEBUG:
            print(self.address_string(), fmt % args, flush=True)


def monitor() -> None:
    interval = max(1.0, min(60.0, IDLE_MIN * 60 / 10))
    while True:
        time.sleep(interval)
        with _lock:
            idle = time.time() - _last
        if idle > IDLE_MIN * 60:
            stop(f"нет активности {int(IDLE_MIN)} мин")


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    http.server.SimpleHTTPRequestHandler.extensions_map.update(
        {".js": "text/javascript", ".woff2": "font/woff2", ".md": "text/markdown; charset=utf-8"}
    )
    handler = functools.partial(Handler)
    with Server((HOST, PORT), handler) as httpd:
        threading.Thread(target=monitor, daemon=True).start()
        print(f"Крой → http://{HOST}:{PORT}/", flush=True)
        try:
            httpd.serve_forever(poll_interval=0.5)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
