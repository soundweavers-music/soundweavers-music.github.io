#!/usr/bin/env python3
"""DAW 使用說明目錄版面檢查：Chrome 與 Edge 檢查分組目錄、獨立捲動、搜尋、收合與手機版。"""
from __future__ import annotations
import functools, http.server, json, socketserver, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8817
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9372),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9373),
}

JS_DESKTOP = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = []; const ok = (n, c, d = '') => R.push([n, !!c, d]);
  try {
    await sleep(400);
    window.scrollTo(0, 420); await sleep(300);
    const side = document.querySelector('.daw-guide-side');
    const nav = document.querySelector('.daw-guide-toc');
    const groups = [...document.querySelectorAll('.daw-guide-group')];
    const links = [...nav.querySelectorAll('a[href^="#"]')];
    const sr = side.getBoundingClientRect();
    const cs = getComputedStyle(side), ns = getComputedStyle(nav);
    ok('desktop sidebar visible and within viewport', sr.top >= 0 && sr.bottom <= innerHeight + 1, JSON.stringify(sr));
    ok('sidebar is sticky with its own vertical scroll', cs.position === 'sticky' && ns.overflowY === 'auto' && nav.scrollHeight > nav.clientHeight, `${cs.position}/${ns.overflowY}/${nav.scrollHeight}/${nav.clientHeight}`);
    ok('contents grouped into 7 sections', groups.length === 7 && links.length >= 55, `${groups.length}/${links.length}`);
    ok('every heading has a TOC link', (() => { const hs=[...document.querySelectorAll('.daw-guide-body h2[id]')]; return hs.every(h => nav.querySelector('a[href="#'+h.id+'"]')); })());
    // 搜尋
    const search = document.getElementById('dawGuideSearch');
    search.value = '混音'; search.dispatchEvent(new Event('input', { bubbles: true })); await sleep(120);
    const vis = links.filter(a => !a.hidden && a.offsetParent !== null);
    ok('search filters TOC links', vis.length > 0 && vis.length < links.length && vis.every(a => a.textContent.includes('混音')), `${vis.length}`);
    search.value = 'zzz-not-found'; search.dispatchEvent(new Event('input', { bubbles: true })); await sleep(120);
    ok('empty search message shown', !nav.querySelector('.daw-guide-empty').hidden && links.every(a => a.hidden));
    search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); await sleep(120);
    ok('clearing search restores all links', links.every(a => !a.hidden));
    // 收合/展開
    const btn = document.querySelector('.daw-guide-toggle');
    btn.click(); await sleep(100);
    ok('collapse button hides TOC and updates aria', side.classList.contains('is-collapsed') && btn.getAttribute('aria-expanded') === 'false' && getComputedStyle(nav).display === 'none');
    btn.click(); await sleep(100);
    ok('expand button restores TOC', !side.classList.contains('is-collapsed') && btn.getAttribute('aria-expanded') === 'true' && getComputedStyle(nav).display !== 'none');
    // 分組可折疊
    const g0 = groups[0]; const beforeOpen = g0.open; g0.querySelector('summary').click(); await sleep(80);
    ok('group summary collapses its links', g0.open === !beforeOpen);
    g0.querySelector('summary').click(); await sleep(80);
    // 捲動到文件底部會標記目前章節
    const last = document.querySelector('.daw-guide-body h2[id]:last-of-type');
    last.scrollIntoView({ block: 'start', behavior: 'instant' }); await sleep(450);
    const active = nav.querySelector('a.active');
    ok('scroll highlights current section in TOC', !!active && active.getAttribute('href') === '#' + last.id, active ? active.getAttribute('href') : '');
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) { R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']); }
  return { R, errs: window.__ERRS || [] };
})()
"""

JS_MOBILE = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = []; const ok = (n, c, d = '') => R.push([n, !!c, d]);
  try {
    await sleep(450);
    const side = document.querySelector('.daw-guide-side');
    const nav = document.querySelector('.daw-guide-toc');
    const btn = document.querySelector('.daw-guide-toggle');
    ok('mobile starts with TOC collapsed', side.classList.contains('is-collapsed') && btn.getAttribute('aria-expanded') === 'false' && getComputedStyle(nav).display === 'none');
    btn.click(); await sleep(350);
    ok('mobile expands TOC with scrollable list', !side.classList.contains('is-collapsed') && getComputedStyle(nav).display !== 'none' && getComputedStyle(nav).maxHeight !== 'none');
    ok('page has no horizontal overflow', document.documentElement.scrollWidth <= innerWidth + 2, `${document.documentElement.scrollWidth}/${innerWidth}`);
    const first = nav.querySelector('a[href^="#"]');
    ok('TOC link jumps to section heading', !!first && !!document.querySelector(first.getAttribute('href')));
    first.click(); await sleep(420);
    ok('mobile TOC collapses after choosing a section', side.classList.contains('is-collapsed'));
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) { R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']); }
  return { R, errs: window.__ERRS || [] };
})()
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)"); return True
    profile = tempfile.mkdtemp(prefix=f"guidecheck-{name}-")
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
                if page: break
            except Exception: time.sleep(0.25)
        if not page:
            print(f"{name}: FAIL (no DevTools page)"); return False
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60)
        n = 0
        def call(method, **params):
            nonlocal n
            n += 1
            ws.send(json.dumps({"id": n, "method": method, "params": params}))
            while True:
                m = json.loads(ws.recv())
                if m.get("id") == n: return m.get("result", {})
        call("Page.enable"); call("Runtime.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source="window.__ERRS=[];window.addEventListener('error',e=>window.__ERRS.push(String(e.message||e.error)));")
        call("Emulation.setDeviceMetricsOverride", width=1280, height=800, deviceScaleFactor=1, mobile=False)
        call("Page.navigate", url=url)
        for _ in range(80):
            r = call("Runtime.evaluate", expression="!!document.querySelector('.daw-guide-side') && document.querySelectorAll('.daw-guide-toc a').length > 10", returnByValue=True)
            if r.get("result", {}).get("value"): break
            time.sleep(0.25)
        time.sleep(0.3)
        r = call("Runtime.evaluate", expression=JS_DESKTOP, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value") or {}
        rows = val.get("R") or []
        failed = [x for x in rows if not x[1]]
        okd = bool(rows) and not failed and not val.get("errs")
        print(f"{name} desktop: {'PASS' if okd else 'FAIL'} — {len(rows)-len(failed)}/{len(rows)} guide layout checks")
        for x in failed: print("  FAIL", x[0], x[2] if len(x) > 2 else '')
        if val.get("errs"): print("  JS errors:", val["errs"][:5])
        call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
        call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        call("Page.reload"); time.sleep(0.5)
        for _ in range(80):
            r = call("Runtime.evaluate", expression="!!document.querySelector('.daw-guide-side')", returnByValue=True)
            if r.get("result", {}).get("value"): break
            time.sleep(0.25)
        r = call("Runtime.evaluate", expression=JS_MOBILE, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value") or {}
        rows = val.get("R") or []
        failed = [x for x in rows if not x[1]]
        okm = bool(rows) and not failed and not val.get("errs")
        print(f"{name} mobile: {'PASS' if okm else 'FAIL'} — {len(rows)-len(failed)}/{len(rows)} guide layout checks")
        for x in failed: print("  FAIL", x[0], x[2] if len(x) > 2 else '')
        if val.get("errs"): print("  JS errors:", val["errs"][:5])
        return okd and okm
    except Exception as e:
        print(f"{name}: ERROR {e}"); return False
    finally:
        try:
            if ws: ws.close()
        except Exception: pass
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()

def main() -> int:
    handler = functools.partial(Quiet, directory=str(BASE))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/outputs/world-instruments-static/tools/daw/guide/index.html"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url): failed += 1
    srv.shutdown()
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
