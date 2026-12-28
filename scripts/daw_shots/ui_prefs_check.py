#!/usr/bin/env python3
"""顯示設定檢查：Chrome／Edge 桌機與手機版，勾選檢閱器區塊與工具列按鈕、精簡模式與記憶偏好。"""
from __future__ import annotations
import functools, http.server, json, socketserver, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8819
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9384),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9385),
}

JS_DESKTOP = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = []; const ok = (n, c, d = '') => R.push([n, !!c, d]);
  try {
    await sleep(500);
    const st = window.__daw.store;
    const bar = document.querySelector('.ins-vis-bar');
    ok('inspector has display settings bar', !!bar && !!bar.querySelector('.ins-vis-open'));
    bar.querySelector('.ins-vis-open').click(); await sleep(300);
    const p = document.getElementById('uiVisPanel');
    ok('display settings panel opens', !!p && getComputedStyle(p).display !== 'none');
    const insBoxes = [...p.querySelectorAll('input[data-group=ins]')];
    const tbBoxes = [...p.querySelectorAll('input[data-group=toolbar]')];
    ok('lists inspector sections and toolbar buttons', insBoxes.length === 11 && tbBoxes.length === 16, `${insBoxes.length}/${tbBoxes.length}`);
    ok('all checkboxes start checked', [...insBoxes, ...tbBoxes].every(c => c.checked));
    const toggle = (g, k) => { const cb = p.querySelector(`input[data-group="${g}"][data-key="${k}"]`); cb.click(); return cb; };
    toggle('ins', 'input'); await sleep(120);
    ok('unchecking 演奏與 MIDI hides input section', [...document.querySelectorAll('[data-ins=input]')].length > 0 && [...document.querySelectorAll('[data-ins=input]')].every(e => getComputedStyle(e).display === 'none'));
    toggle('ins', 'fx'); await sleep(120);
    ok('unchecking 效果器插入 hides FX section', [...document.querySelectorAll('[data-ins=fx]')].every(e => getComputedStyle(e).display === 'none'));
    toggle('toolbar', 'btnMixer'); await sleep(120);
    ok('unchecking toolbar button hides it', getComputedStyle(document.getElementById('btnMixer')).display === 'none');
    // 重新選取軌道（重繪檢閱器）後仍保持隱藏
    st.emit('select', {}); await sleep(250);
    ok('hidden sections stay hidden after inspector re-render', [...document.querySelectorAll('[data-ins=input]')].every(e => getComputedStyle(e).display === 'none'));
    // 精簡模式
    p.querySelector('.ui-vis-lite').click(); await sleep(200);
    ok('compact preset hides details but keeps core sections', [...document.querySelectorAll('[data-ins=chords]')].every(e => getComputedStyle(e).display === 'none') && [...document.querySelectorAll('[data-ins=instrument]')].every(e => getComputedStyle(e).display !== 'none') && p.querySelector('input[data-key=chords]').checked === false && getComputedStyle(document.getElementById('btnVPiano')).display !== 'none');
    // 全部顯示
    p.querySelector('.ui-vis-all').click(); await sleep(200);
    ok('show all restores sections and toolbar', [...document.querySelectorAll('[data-ins]')].every(e => getComputedStyle(e).display !== 'none') && [...document.querySelectorAll('.topbar .vb')].every(e => getComputedStyle(e).display !== 'none') && [...p.querySelectorAll('input[type=checkbox]')].every(c => c.checked));
    // 還原前先存一次偏好，測試重新載入後仍記得
    toggle('ins', 'routing'); toggle('toolbar', 'btnAlbum'); await sleep(120);
    const saved = JSON.parse(localStorage.getItem('daw.uiVisibility.v1') || '{}');
    ok('preferences saved to localStorage', saved.ins && saved.ins.routing === false && saved.toolbar && saved.toolbar.btnAlbum === false);
    p.querySelector('.ui-vis-close').click(); await sleep(120);
    ok('Done button closes panel', !document.getElementById('uiVisPanel'));
    document.getElementById('btnSettings').click(); await sleep(250);
    const menu = document.querySelector('.ctxmenu')?.innerText || '';
    ok('settings menu has display settings entry', /視窗顯示/.test(menu));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) { R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']); }
  return { R, errs: window.__ERRS || [] };
})()
"""

JS_RELOAD = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = []; const ok = (n, c, d = '') => R.push([n, !!c, d]);
  try {
    await sleep(500);
    ok('saved inspector preference restored after reload', [...document.querySelectorAll('[data-ins=routing]')].every(e => getComputedStyle(e).display === 'none'));
    ok('saved toolbar preference restored after reload', getComputedStyle(document.getElementById('btnAlbum')).display === 'none');
    const p = document.getElementById('uiVisPanel');
    const bar = document.querySelector('.ins-vis-bar');
    bar.querySelector('.ins-vis-open').click(); await sleep(250);
    const pn = document.getElementById('uiVisPanel');
    pn.querySelector('.ui-vis-all').click(); await sleep(150);
    pn.querySelector('.ui-vis-close').click(); await sleep(100);
    ok('show all resets saved preferences', [...document.querySelectorAll('[data-ins=routing]')].every(e => getComputedStyle(e).display !== 'none') && getComputedStyle(document.getElementById('btnAlbum')).display !== 'none');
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
    await sleep(500);
    const bar = document.querySelector('.mob-bar');
    const btns = [...bar.querySelectorAll('.mob-btn')];
    btns.find(b => b.dataset.act === 'inspector').click(); await sleep(320);
    ok('mobile inspector drawer opens with display bar', document.body.classList.contains('mob-inspector-open') && !!document.querySelector('.ins-vis-bar .ins-vis-open'));
    document.querySelector('.ins-vis-open').click(); await sleep(320);
    const p = document.getElementById('uiVisPanel');
    const pr = p ? p.getBoundingClientRect() : null;
    const br = bar.getBoundingClientRect();
    ok('display settings opens as bottom sheet above mobile bar', !!p && getComputedStyle(p).position === 'fixed' && pr.left >= -1 && pr.right <= innerWidth + 1 && pr.bottom <= br.top + 1, JSON.stringify(pr));
    const cb = p.querySelector('input[data-group=ins][data-key=strip]');
    ok('checkboxes are touch sized on mobile', cb && cb.closest('label').getBoundingClientRect().height >= 36);
    cb.click(); await sleep(150);
    ok('unchecking section hides it on mobile too', [...document.querySelectorAll('[data-ins=strip]')].every(e => getComputedStyle(e).display === 'none'));
    p.querySelector('.ui-vis-all').click(); await sleep(150);
    p.querySelector('.ui-vis-close').click(); await sleep(150);
    ok('panel closes on mobile', !document.getElementById('uiVisPanel'));
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) { R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']); }
  return { R, errs: window.__ERRS || [] };
})()
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def eval_js(call, js):
    r = call("Runtime.evaluate", expression=js, awaitPromise=True, returnByValue=True)
    return r.get("result", {}).get("value") or {}

def report(label, val):
    rows = val.get("R") or []; failed = [x for x in rows if not x[1]]
    ok = bool(rows) and not failed and not val.get("errs")
    print(f"{label}: {'PASS' if ok else 'FAIL'} — {len(rows)-len(failed)}/{len(rows)} checks")
    for x in failed: print("  FAIL", x[0], x[2] if len(x) > 2 else '')
    if val.get("errs"): print("  JS errors:", val["errs"][:5])
    return ok

def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)"); return True
    profile = tempfile.mkdtemp(prefix=f"uiprefs-{name}-")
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
        call("Page.addScriptToEvaluateOnNewDocument", source="window.__ERRS=[];window.addEventListener('error',e=>window.__ERRS.push(String(e.message||e.error)));window.addEventListener('unhandledrejection',e=>window.__ERRS.push('reject:'+String(e.reason)));")
        call("Emulation.setDeviceMetricsOverride", width=1280, height=800, deviceScaleFactor=1, mobile=False)
        call("Page.navigate", url=url)
        def wait_app():
            for _ in range(100):
                r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length && window.__daw.openUiLayoutPanel)", returnByValue=True)
                if r.get("result", {}).get("value"): return True
                time.sleep(0.25)
            return False
        if not wait_app():
            print(f"{name}: FAIL (app did not boot)"); return False
        time.sleep(0.3)
        okd = report(f"{name} desktop", eval_js(call, JS_DESKTOP))
        call("Page.reload"); time.sleep(0.5)
        if not wait_app():
            print(f"{name}: FAIL (app did not boot after reload)"); return False
        okr = report(f"{name} reload", eval_js(call, JS_RELOAD))
        # mobile (fresh local prefs reset)
        call("Runtime.evaluate", expression="try{localStorage.removeItem('daw.uiVisibility.v1')}catch(e){}")
        call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
        call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        call("Page.reload"); time.sleep(0.5)
        for _ in range(100):
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.body.classList.contains('daw-mobile') && document.querySelectorAll('.clip').length)", returnByValue=True)
            if r.get("result", {}).get("value"): break
            time.sleep(0.25)
        time.sleep(0.3)
        okm = report(f"{name} mobile", eval_js(call, JS_MOBILE))
        return okd and okr and okm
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
    url = f"http://127.0.0.1:{PORT}/daw-studio/index.html?demo=1&nostart=1"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url): failed += 1
    srv.shutdown()
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
