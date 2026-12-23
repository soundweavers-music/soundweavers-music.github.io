#!/usr/bin/env python3
"""Review checks for Muse.ai teaching image pack + audit fixes.

Checks rendered English instrument list / about page, and samples chapter pages at
desktop and mobile viewport widths for image loading, 4:3 ratio and overflow.
"""
from __future__ import annotations
import functools
import http.server
import json
import re
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent.parent
OUT = BASE / "outputs" / "world-instruments-static"
PORT = 8802
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

PAGES = [
    "/guitar/ch13/", "/ukulele/ch13/", "/digitalmusic/16/", "/vocal/25/",
    "/theory/ch20/", "/songwriting/ch01/", "/mandolin/ch23/", "/tools/daw/learn/18/",
    "/en/guitar/ch13/", "/en/ukulele/ch13/", "/en/digitalmusic/ch16/", "/en/vocal/ch25/",
    "/en/theory/ch20/", "/en/songwriting/ch01/", "/en/mandolin/ch23/", "/en/dawcourse/ch18/",
]
VIEWPORTS = [("desktop", 1366, 900), ("mobile", 390, 844)]


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main() -> int:
    handler = functools.partial(Quiet, directory=str(OUT))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    profile = tempfile.mkdtemp(prefix="teachcheck-")
    proc = subprocess.Popen(
        [CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--mute-audio",
         "--disable-web-security", "--remote-debugging-port=9351",
         f"--user-data-dir={profile}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    failed = 0
    try:
        import websocket
        page = None
        for _ in range(80):
            try:
                tabs = json.load(urllib.request.urlopen("http://127.0.0.1:9351/json", timeout=2))
                page = next((t for t in tabs if t["type"] == "page"), None)
                if page: break
            except Exception:
                time.sleep(0.25)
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

        def ev(expr, await_promise=False):
            r = call("Runtime.evaluate", expression=expr, awaitPromise=await_promise, returnByValue=True)
            return r.get("result", {}).get("value")

        def nav(path):
            target_path = path.split("?")[0]
            call("Page.navigate", url=f"http://127.0.0.1:{PORT}{path}")
            deadline = time.time() + 30
            while time.time() < deadline:
                cur = ev("location.pathname")
                if cur and (cur == target_path or cur.rstrip("/") == target_path.rstrip("/")) and ev("document.readyState") == "complete":
                    break
                time.sleep(0.2)
            time.sleep(1.0)

        call("Page.enable")
        call("Runtime.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source="""
          window.__ERRS=[];
          window.addEventListener('error', e => window.__ERRS.push(String(e.message||e.error)));
          window.addEventListener('unhandledrejection', e => window.__ERRS.push('reject:'+String(e.reason)));
        """)

        # 1) English instrument list dynamic UI
        nav("/en/instruments/index.html")
        res = ev("""(async()=>{
          const cn = t => (t.match(/[\\u4e00-\\u9fff]+/g)||[]);
          const ignore = s => ['繁體中文','简体中文'].includes(s);
          const check = () => {
            const bad=[];
            const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let n; while((n=w.nextNode())) {
              const t=n.nodeValue.trim();
              if(!t||!cn(t).length||ignore(t)) continue;
              const el=n.parentElement;
              if(!el || el.closest('.nav-lang, script, style')) continue;
              if(el.closest('.card-thumb, .mini-player')) continue;
              bad.push(t.slice(0,80));
            }
            return bad.slice(0,10);
          };
          const before = check();
          document.getElementById('mode-dropdown').click();
          await new Promise(r=>setTimeout(r,300));
          const count = document.getElementById('dropdown-count').textContent;
          const options = [...document.querySelectorAll('#filter-category option,#filter-country option,#filter-subcategory option,#filter-sound-class option')].map(o=>o.textContent);
          const optCn = options.filter(t=>cn(t).length).slice(0,10);
          const rows = [...document.querySelectorAll('#dropdown-results a')].slice(0,5).map(a=>a.textContent.trim());
          const rowCn = rows.filter(t=>cn(t).length);
          return {before, count, optCn, rowCn, rows, errs: window.__ERRS};
        })()""", True)
        ok = not res["before"] and not res["optCn"] and not res["rowCn"] and "instruments" in res["count"] and not res["errs"]
        print("en/instruments dynamic:", "PASS" if ok else "FAIL", json.dumps(res, ensure_ascii=False)[:1200])
        if not ok: failed += 1

        # 2) English about page fragments
        nav("/en/about/index.html")
        about = ev("""(()=>{
          const p=[...document.querySelectorAll('.about-text li,.about-text p')].map(x=>x.textContent.replace(/\\s+/g,' ').trim());
          const hits=p.filter(t=>/Guitar|Ukulele|Online Arranging|DAW|64|AIFF|PWA/i.test(t));
          return {hits, errs: window.__ERRS};
        })()""")
        print("en/about sample:", json.dumps(about, ensure_ascii=False)[:1500])

        # 3) Chapter pages across desktop/mobile
        bad_pages = []
        for vp_name, vw, vh in VIEWPORTS:
            call("Emulation.setDeviceMetricsOverride", width=vw, height=vh, deviceScaleFactor=1, mobile=(vp_name == "mobile"))
            for path in PAGES:
                nav(path)
                info = ev("""(()=>{
                  const img=document.querySelector('.chapter-hero img');
                  if(!img) return {ok:false, why:'no hero'};
                  img.scrollIntoView({block:'center'});
                  return new Promise(r=>setTimeout(()=>{
                    const rect=img.getBoundingClientRect();
                    const ratio=rect.width/rect.height;
                    const center=document.elementFromPoint(Math.min(innerWidth-2,Math.max(2,rect.left+rect.width/2)), Math.min(innerHeight-2,Math.max(2,rect.top+rect.height/2)));
                    const broken=[...document.images].filter(i=>i.complete && i.naturalWidth===0).map(i=>i.getAttribute('src'));
                    r({ok: img.complete && img.naturalWidth>0 && Math.abs(ratio-4/3)<0.05 && img.alt.trim().length>0 && document.documentElement.scrollWidth<=innerWidth+2,
                       nat:[img.naturalWidth,img.naturalHeight], rect:[Math.round(rect.width),Math.round(rect.height)], ratio:+ratio.toFixed(3),
                       overflow:document.documentElement.scrollWidth-innerWidth, broken, stacked: !!(center && center.closest('.chapter-hero')),
                       errs: window.__ERRS});
                  }, 350));
                })()""", True)
                if not info or not info.get("ok"):
                    bad_pages.append((vp_name, path, info))
                    print("  FAIL", vp_name, path, info)
                else:
                    print("  ok", vp_name, path, info["nat"], info["rect"], info["ratio"])
        if bad_pages:
            failed += len(bad_pages)
        print("chapter pages:", "PASS" if not bad_pages else f"FAIL ({len(bad_pages)})")
    except Exception as e:
        print("ERROR", e)
        failed += 1
    finally:
        try:
            if ws: ws.close()
        except Exception: pass
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()
        srv.shutdown()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
