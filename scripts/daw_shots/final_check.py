#!/usr/bin/env python3
"""最終功能回歸檢查（資料夾／VCA／Bus、取樣器、Scala、Warp、Take Lanes、MIDI CC/MPE/2.0、外部 MIDI、IR、音訊修復、交換格式）：Chrome 與 Edge 兩引擎跑 _finalcheck.html。"""
from __future__ import annotations
import functools
import http.server
import json
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8801
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9347),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9348),
}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)")
        return True
    profile = tempfile.mkdtemp(prefix=f"finalcheck-{name}-")
    proc = subprocess.Popen(
        [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--mute-audio",
         "--autoplay-policy=no-user-gesture-required",
         f"--remote-debugging-port={dbg}", f"--user-data-dir={profile}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    try:
        import websocket
        page = None
        for _ in range(80):
            try:
                tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json", timeout=2))
                page = next((t for t in tabs if t["type"] == "page"), None)
                if page:
                    break
            except Exception:
                time.sleep(0.25)
        if not page:
            print(f"{name}: FAIL (no DevTools page)")
            return False
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60)
        n = 0

        def call(method, **params):
            nonlocal n
            n += 1
            ws.send(json.dumps({"id": n, "method": method, "params": params}))
            while True:
                m = json.loads(ws.recv())
                if m.get("id") == n:
                    return m.get("result", {})

        call("Page.enable")
        call("Runtime.enable")
        call("Page.navigate", url=url)
        deadline = time.time() + 200
        title = ""
        out = ""
        while time.time() < deadline:
            r = call("Runtime.evaluate", expression="document.title + '\\n' + (document.getElementById('out')?.textContent || '')", returnByValue=True)
            val = r.get("result", {}).get("value", "")
            lines = val.split("\n", 1)
            title = lines[0] if lines else ""
            out = lines[1] if len(lines) > 1 else ""
            if title.startswith("PASS") or title.startswith("FAIL"):
                break
            time.sleep(0.4)
        ok = title.startswith("PASS") and "FAIL" not in out
        print(f"{name}: {'PASS' if ok else 'FAIL'} — {title}")
        if not ok:
            lines = out.splitlines()
            fails = [l for l in lines if l.startswith("- FAIL")]
            fatal = [l for l in lines if "FATAL" in l]
            if fails or fatal:
                print("\n".join(fatal + fails))
            else:
                print(out[:5000])
        return ok
    except Exception as e:
        print(f"{name}: ERROR {e}")
        return False
    finally:
        try:
            if ws:
                ws.close()
        except Exception:
            pass
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


def main() -> int:
    handler = functools.partial(Quiet, directory=str(BASE))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/daw-studio/_finalcheck.html"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url):
            failed += 1
    srv.shutdown()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
