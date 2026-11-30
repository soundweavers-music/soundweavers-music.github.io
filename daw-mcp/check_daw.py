"""端到端檢查：把 MCP 產的 .zyproj 丟進真正的 DAW 開啟（無頭 Chrome）。

    python daw-mcp/check_daw.py

流程：本機起一個 http.server 服務 repo 根目錄 → 無頭 Chrome 開 daw-studio/_mcptest.html
     → 測試頁把結果 POST 回 /__RESULT__（請求會出現在伺服器日誌，我們直接攔下來）。
"""
import http.server
import json
import pathlib
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8765
CHROME = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

result = {}
done = threading.Event()


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def do_GET(self):
        if self.path.startswith("/__RESULT__"):
            payload = urllib.parse.unquote(self.path.split("?", 1)[1])
            try:
                result.update(json.loads(payload))
            except Exception as e:
                result["fails"] = [f"結果解析失敗：{e}"]
            self.send_response(204)
            self.end_headers()
            done.set()
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def find_chrome():
    for p in CHROME:
        if pathlib.Path(p).exists():
            return p
    raise SystemExit("找不到 Chrome／Edge")


def build_sample():
    """產出測試用的 .zyproj ＋ 期望值清單到 daw-studio/（底線開頭，建置時不會發佈）。"""
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    from zhiyin_daw_mcp import sample
    out = ROOT / "daw-studio"
    cases = []
    for key, fn, expect in sample.CASES:
        song = fn()
        path = out / f"_mcp_{key}.zyproj"
        song.write(path)
        cases.append({"key": key, "file": path.name, "expect": expect})
        print(f"  {path.name:24s} {path.stat().st_size:6d} bytes  {expect['name']}")
    (out / "_mcp_cases.json").write_text(json.dumps({"cases": cases}, ensure_ascii=False),
                                         encoding="utf-8")
    return cases


def main():
    print("產生測試專案：")
    build_sample()
    srv = Server(("127.0.0.1", PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/daw-studio/_mcptest.html"
    print("開啟", url)

    with tempfile.TemporaryDirectory() as profile:
        proc = subprocess.Popen([
            # 參數照 scripts/daw_shots/ui_check.py（這台機器上唯一穩的組合）：
            # 不要 --virtual-time-budget、不要 --dump-dom，讓它用真實時間跑完。
            find_chrome(), "--headless=new", "--disable-gpu", "--no-sandbox", "--mute-audio",
            "--no-first-run", "--no-default-browser-check", "--disable-extensions",
            f"--user-data-dir={profile}",
            "--autoplay-policy=no-user-gesture-required",
            "--enable-logging=stderr", "--v=0",
            url,
        ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
            errors="replace")
        # 不用 --dump-dom：它在虛擬時間到點就 dump，非同步測試常常還沒做完（會被砍在半路）。
        # 留著 Chrome 跑，等頁面把 /__RESULT__ 送上來。
        try:
            done.wait(timeout=120)
        except KeyboardInterrupt:
            pass
        finally:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                           capture_output=True)
            out, err = proc.communicate(timeout=20)

    srv.shutdown()
    if not result:
        print("沒有收到結果（Chrome 可能崩了）")
        body = (out or "")
        i = body.find('id="out"')
        print("頁面內容：" + (body[i:i + 1500] if i >= 0 else body[-1500:]))
        print((err or "")[-1500:])
        return 1
    for line in result.get("lines", []):
        print(line)
    fails = result.get("fails", [])
    print()
    print(f"{len(fails)} 項失敗" if fails else "全部通過")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
