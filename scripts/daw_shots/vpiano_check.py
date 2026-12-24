#!/usr/bin/env python3
"""虛擬鋼琴視窗與手機版優化檢查（Chrome 與 Edge）：桌機可用滑鼠／電腦鍵盤彈奏、手機底部導覽與鍵盤可用。"""
from __future__ import annotations
import functools, http.server, json, socketserver, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8818
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9382),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9383),
}

JS_DESKTOP = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = []; const ok = (n, c, d = '') => R.push([n, !!c, d]);
  try {
    await sleep(500);
    const d = window.__daw, st = d.store, eng = d.engine;
    const btn = document.getElementById('btnVPiano');
    ok('desktop toolbar has virtual piano button', !!btn && btn.offsetParent !== null);
    btn.click(); await sleep(300);
    const p = document.getElementById('vpPanel');
    ok('virtual piano window opens', !!p && getComputedStyle(p).display !== 'none' && document.body.classList.contains('vp-open'));
    const whites = [...p.querySelectorAll('.vp-key.vp-w')], blacks = [...p.querySelectorAll('.vp-key.vp-b')];
    ok('piano has 25 keys over 2 octaves', whites.length === 15 && blacks.length === 10, `${whites.length}/${blacks.length}`);
    const sel = p.querySelector('.vp-track');
    const midiTracks = st.project.tracks.filter(t => t.kind === 'midi');
    ok('track selector lists MIDI tracks and selects current', sel && sel.options.length === midiTracks.length && midiTracks.some(t => t.id === sel.value));
    const tr = st.track(sel.value);
    const key = p.querySelector('.vp-key[data-m="60"]');
    const r = key.getBoundingClientRect();
    const ev = (type, id, x, y) => key.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    ev('pointerdown', 7, r.left + r.width / 2, r.bottom - 6); await sleep(180);
    ok('mouse click plays the selected MIDI track', eng.live.has(tr.id + ':60') && key.classList.contains('on'));
    ev('pointerup', 7, r.left + r.width / 2, r.bottom - 6); await sleep(120);
    ok('mouse release stops the note', !eng.live.has(tr.id + ':60') && !key.classList.contains('on'));
    const origOn = eng.noteOn.bind(eng); const vels = [];
    eng.noteOn = async (id, m, v) => { vels.push(v); return origOn(id, m, v); };
    const k2 = p.querySelector('.vp-key[data-m="62"]'); const r2 = k2.getBoundingClientRect();
    const tap = (id, y, type) => k2.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'mouse', isPrimary: true, clientX: r2.left + r2.width / 2, clientY: y, bubbles: true, cancelable: true }));
    tap(8, r2.top + 4, 'pointerdown'); await sleep(60); tap(8, r2.top + 4, 'pointerup'); await sleep(80);
    tap(9, r2.bottom - 4, 'pointerdown'); await sleep(60); tap(9, r2.bottom - 4, 'pointerup'); await sleep(80);
    eng.noteOn = origOn;
    ok('clicking lower on a key plays louder', vels.length >= 2 && vels[1] > vels[0], JSON.stringify(vels));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); await sleep(160);
    ok('computer keyboard A plays C', eng.live.has(tr.id + ':48'));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true })); await sleep(120);
    ok('computer keyboard keyup releases C', !eng.live.has(tr.id + ':48'));
    const range0 = p.querySelector('.vp-range').textContent;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })); await sleep(120);
    ok('X shifts octave up', p.querySelector('.vp-range').textContent !== range0 && p.querySelector('.vp-range').textContent.includes('C4'), p.querySelector('.vp-range').textContent);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true })); await sleep(120);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })); await sleep(80);
    ok('Space toggles sustain on', p.querySelector('.vp-sus').classList.contains('on') && p.querySelector('.vp-sus').getAttribute('aria-pressed') === 'true');
    const k60 = p.querySelector('.vp-key[data-m="60"]'); const r60 = k60.getBoundingClientRect();
    k60.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 10, pointerType: 'mouse', isPrimary: true, clientX: r60.left + 2, clientY: r60.top + 2, bubbles: true, cancelable: true })); await sleep(120);
    k60.dispatchEvent(new PointerEvent('pointerup', { pointerId: 10, pointerType: 'mouse', isPrimary: true, clientX: r60.left + 2, clientY: r60.top + 2, bubbles: true, cancelable: true })); await sleep(100);
    ok('sustain keeps note sounding after release', eng.live.has(tr.id + ':60'));
    p.querySelector('.vp-sus').click(); await sleep(120);
    ok('turning sustain off releases held notes', !eng.live.has(tr.id + ':60'));
    const make = (m, id) => { const k = p.querySelector(`.vp-key[data-m="${m}"]`); const rr = k.getBoundingClientRect(); return { k, ev: (type) => k.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: rr.left + rr.width / 2, clientY: rr.top + 20, bubbles: true, cancelable: true })) }; };
    const a = make(60, 11), b = make(64, 12);
    a.ev('pointerdown'); b.ev('pointerdown'); await sleep(180);
    ok('two-finger touch plays two notes together', eng.live.has(tr.id + ':60') && eng.live.has(tr.id + ':64') && a.k.classList.contains('on') && b.k.classList.contains('on'));
    a.ev('pointerup'); b.ev('pointerup'); await sleep(120);
    ok('two-finger release clears both notes', !eng.live.has(tr.id + ':60') && !eng.live.has(tr.id + ':64'));
    if (midiTracks.length > 1) {
      const other = midiTracks.find(t => t.id !== tr.id);
      sel.value = other.id; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120);
      ok('track selector switches target MIDI track', st.selection.trackId === other.id);
      sel.value = tr.id; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(100);
    } else ok('track selector switches target MIDI track', true, 'single MIDI track');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })); await sleep(120);
    p.querySelector('.vp-alloff').click(); await sleep(100);
    ok('All notes off clears live notes', eng.live.size === 0);
    p.querySelector('.vp-close').click(); await sleep(160);
    ok('close button closes window and clears notes', !document.getElementById('vpPanel') && !document.body.classList.contains('vp-open') && eng.live.size === 0 && !btn.classList.contains('on'));
    document.getElementById('btnSettings').click(); await sleep(250);
    const menu = document.querySelector('.ctxmenu')?.innerText || '';
    ok('settings menu has virtual piano entry', /虛擬鋼琴/.test(menu));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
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
    const d = window.__daw, eng = d.engine, st = d.store;
    ok('mobile layout active', document.body.classList.contains('daw-mobile'));
    const mixStart = !document.getElementById('mixer').classList.contains('hidden');
    const bar = document.querySelector('.mob-bar');
    const btns = [...bar.querySelectorAll('.mob-btn')];
    const br = bar.getBoundingClientRect();
    ok('bottom bar has 8 buttons all inside viewport', btns.length === 8 && br.right <= innerWidth + 1 && btns.every(b => { const r = b.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.height >= 44; }), `${btns.length} ${JSON.stringify(br)}`);
    ok('bottom bar includes virtual piano button', !!btns.find(b => b.dataset.act === 'keys'));
    const top = document.querySelector('.topbar');
    const tr = top.getBoundingClientRect();
    ok('top bar wraps to compact two rows without horizontal overflow', top.scrollWidth <= innerWidth + 2 && tr.height <= 104, `${top.scrollWidth}/${innerWidth} h=${tr.height}`);
    const lcd = document.getElementById('lcd');
    const lr = lcd.getBoundingClientRect();
    ok('transport LCD (bars / time / BPM / time signature) is visible', lr.width > 200 && lr.right <= innerWidth + 1 && lr.height >= 30, JSON.stringify(lr));
    ok('page has no horizontal overflow', document.documentElement.scrollWidth <= innerWidth + 2, `${document.documentElement.scrollWidth}/${innerWidth}`);
    btns.find(b => b.dataset.act === 'keys').click(); await sleep(350);
    const p = document.getElementById('vpPanel');
    const pr = p ? p.getBoundingClientRect() : null;
    ok('mobile virtual piano opens above bottom bar', !!p && pr.left >= 0 && pr.right <= innerWidth + 1 && pr.bottom <= br.top + 1 && pr.height <= innerHeight * 0.66, JSON.stringify(pr));
    const keys = [...p.querySelectorAll('.vp-key.vp-w')];
    const kw = keys.map(k => k.getBoundingClientRect().width);
    ok('mobile piano keys are touchable', keys.length === 15 && Math.min(...kw) >= 18 && keys[0].getBoundingClientRect().height >= 100, `minW=${Math.min(...kw).toFixed(1)} h=${keys[0].getBoundingClientRect().height}`);
    ok('mobile piano controls are touch sized', [...p.querySelectorAll('.vp-bar .tbtn')].every(b => b.getBoundingClientRect().height >= 30));
    const k60 = p.querySelector('.vp-key[data-m="60"]'); const kr = k60.getBoundingClientRect();
    const pe = (type, id) => k60.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, clientX: kr.left + kr.width / 2, clientY: kr.top + 24, bubbles: true, cancelable: true }));
    pe('pointerdown', 21); await sleep(160);
    const trId = p.querySelector('.vp-track').value;
    ok('touch plays a note on mobile', eng.live.has(trId + ':60') && k60.classList.contains('on'));
    pe('pointerup', 21); await sleep(100);
    ok('touch release stops the note', !eng.live.has(trId + ':60'));
    btns.find(b => b.dataset.act === 'keys').click(); await sleep(220);
    ok('mobile bar button toggles virtual piano closed', !document.getElementById('vpPanel'));
    btns.find(b => b.dataset.act === 'keys').click(); await sleep(250);
    btns.find(b => b.dataset.act === 'mixer').click(); await sleep(250);
    ok('opening mixer closes virtual piano on mobile', !document.getElementById('vpPanel') && !document.getElementById('mixer').classList.contains('hidden'));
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
    profile = tempfile.mkdtemp(prefix=f"pianocheck-{name}-")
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
        call("Page.addScriptToEvaluateOnNewDocument", source="window.__ERRS=[];window.addEventListener('error',e=>window.__ERRS.push(String(e.message||e.error)+' @@ '+(e.error&&e.error.stack?String(e.error.stack).split(String.fromCharCode(10)).slice(0,4).join(' | '):'')));window.addEventListener('unhandledrejection',e=>window.__ERRS.push('reject:'+String(e.reason)));")
        call("Emulation.setDeviceMetricsOverride", width=1280, height=800, deviceScaleFactor=1, mobile=False)
        call("Page.navigate", url=url)
        for _ in range(100):
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length)", returnByValue=True)
            if r.get("result", {}).get("value"): break
            time.sleep(0.25)
        time.sleep(0.3)
        r = call("Runtime.evaluate", expression=JS_DESKTOP, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value") or {}
        rows = val.get("R") or []; failed = [x for x in rows if not x[1]]
        okd = bool(rows) and not failed and not val.get("errs")
        print(f"{name} desktop: {'PASS' if okd else 'FAIL'} — {len(rows)-len(failed)}/{len(rows)} virtual piano checks")
        for x in failed: print("  FAIL", x[0], x[2] if len(x) > 2 else '')
        if val.get("errs"): print("  JS errors:", val["errs"][:5])
        call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
        call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        call("Page.reload"); time.sleep(0.5)
        for _ in range(100):
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length && document.body.classList.contains('daw-mobile'))", returnByValue=True)
            if r.get("result", {}).get("value"): break
            time.sleep(0.25)
        time.sleep(0.3)
        r = call("Runtime.evaluate", expression=JS_MOBILE, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value") or {}
        rows = val.get("R") or []; failed = [x for x in rows if not x[1]]
        okm = bool(rows) and not failed and not val.get("errs")
        print(f"{name} mobile: {'PASS' if okm else 'FAIL'} — {len(rows)-len(failed)}/{len(rows)} mobile checks")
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
    url = f"http://127.0.0.1:{PORT}/daw-studio/index.html?demo=1&nostart=1"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url): failed += 1
    srv.shutdown()
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
