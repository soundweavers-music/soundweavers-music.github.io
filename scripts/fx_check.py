"""跑 daw-studio/_fxtest.html：每一種效果器真的建立 audio 節點、跑參數、拆掉。

    python scripts/fx_check.py

用檔案裡 POST 回 /__RESULT__ 的方式取得結果（headless 的 dump-dom 太早結束）。
"""
from __future__ import annotations

import functools
import http.server
import pathlib
import socketserver
import subprocess
import sys
import threading
import time

BASE = pathlib.Path(__file__).resolve().parent.parent
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
PORT = 8801
BODY: list[str] = []


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(BASE), **kw)

    def do_POST(self):  # noqa: N802
        n = int(self.headers.get("content-length", 0))
        BODY.append(self.rfile.read(n).decode("utf-8", "replace"))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


def main() -> int:
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        proc = subprocess.Popen(
            [CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
             "--autoplay-policy=no-user-gesture-required",
             f"--user-data-dir={BASE / 'work' / '_fxprofile'}",
             f"http://127.0.0.1:{PORT}/daw-studio/_fxtest.html"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 180
        while time.time() < deadline:
            if BODY and BODY[-1].rstrip().endswith("DONE"):
                break
            time.sleep(0.5)
        proc.terminate()
        httpd.shutdown()
    if not BODY:
        print("沒有回報結果")
        return 2
    text = BODY[-1].replace("\nDONE", "")
    print(text)
    return 0 if ("\nOK —" in text or text.startswith("OK —")) else 1


if __name__ == "__main__":
    sys.exit(main())
