"""跑 daw-studio/_veltest.html：量不同力度下的實際輸出（峰值／RMS）。

OfflineAudioContext 的算圖在 --virtual-time-budget 下不會推進，所以這裡改成
「頁面算完 POST 回 /__RESULT__、Python 等到就結束」的做法（跟 capture.py 一樣）。

    python work/_vel_test.py
"""
import functools
import http.server
import pathlib
import socketserver
import subprocess
import threading
import time

BASE = pathlib.Path(__file__).resolve().parent.parent
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
PORT = 8793
RESULT = threading.Event()
BODY: list[str] = []


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(BASE), **kw)

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        BODY.append(self.rfile.read(n).decode("utf-8", "replace"))
        self.send_response(204)
        self.end_headers()
        RESULT.set()

    def log_message(self, *a):
        pass


def main() -> int:
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        proc = subprocess.Popen(
            [CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
             "--autoplay-policy=no-user-gesture-required",
             "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
             "--disable-backgrounding-occluded-windows",
             f"--user-data-dir={BASE / 'work' / '_velprofile'}",
             f"http://127.0.0.1:{PORT}/daw-studio/_veltest.html"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 300
        while time.time() < deadline:
            if BODY and BODY[-1].rstrip().endswith('DONE'):
                break
            time.sleep(1)
        proc.terminate()
        httpd.shutdown()
    if not BODY:
        print("沒有回報結果（算圖沒完成？）")
        return 2
    print(BODY[-1] if BODY else "")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
