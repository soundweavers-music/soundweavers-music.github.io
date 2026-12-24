#!/usr/bin/env python3
"""手機觸控版面多引擎檢查：Chrome 與 Edge 以 390×844 手機模擬開啟 DAW，
檢查底部導覽列、檢閱器抽屜、面板底部彈出、觸控目標尺寸、無橫向溢出與雙指縮放。
"""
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
PORT = 8803
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9352),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9353),
}

JS = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = [];
  const ok = (name, cond, detail = '') => R.push([name, !!cond, detail]);
  try {
    await sleep(300);
    const st = window.__daw.store;
    ok('app booted in mobile viewport', !!window.__daw && document.querySelectorAll('.clip').length > 0 && window.innerWidth === 390);
    ok('mobile layout class applied', document.body.classList.contains('daw-mobile') && document.documentElement.classList.contains('daw-mobile'));
    const bar = document.querySelector('.mob-bar');
    const btns = bar ? [...bar.querySelectorAll('.mob-btn')] : [];
    const barRect = bar ? bar.getBoundingClientRect() : null;
    ok('bottom navigation bar visible with 7 touch buttons', !!bar && getComputedStyle(bar).display === 'grid' && btns.length === 7 && barRect.bottom <= window.innerHeight + 1 && barRect.top >= window.innerHeight - 70);
    ok('mobile touch targets >= 40px high', btns.every(b => b.getBoundingClientRect().height >= 40) && [...document.querySelectorAll('.topbar .tbtn')].slice(0, 3).every(b => b.getBoundingClientRect().height >= 34));
    ok('page has no horizontal overflow', document.documentElement.scrollWidth <= window.innerWidth + 2, `${document.documentElement.scrollWidth}/${window.innerWidth}`);
    // 檢閱器抽屜
    const insp = document.getElementById('inspector');
    const before = insp.getBoundingClientRect();
    btns.find(b => b.dataset.act === 'inspector').click(); await sleep(320);
    const after = insp.getBoundingClientRect();
    ok('inspector drawer opens from mobile bar', document.body.classList.contains('mob-inspector-open') && after.left >= -1 && after.right > 0 && after.width <= 340 && after.left > before.left, `${before.left}->${after.left}`);
    const bd = document.querySelector('.mob-backdrop');
    ok('inspector backdrop shown', bd && getComputedStyle(bd).display === 'block');
    bd.click(); await sleep(260);
    ok('inspector drawer closes by backdrop', !document.body.classList.contains('mob-inspector-open') && insp.getBoundingClientRect().left < 0);
    // 混音台底部面板
    btns.find(b => b.dataset.act === 'mixer').click(); await sleep(180);
    const mixer = document.getElementById('mixer');
    const mr = mixer.getBoundingClientRect();
    ok('mixer opens as mobile bottom sheet', !mixer.classList.contains('hidden') && getComputedStyle(mixer).position === 'fixed' && Math.abs(mr.left) < 2 && Math.abs(mr.right - window.innerWidth) < 2 && mr.bottom <= window.innerHeight - 55 && mr.top >= 120, JSON.stringify(mr));
    btns.find(b => b.dataset.act === 'mixer').click(); await sleep(120);
    ok('mixer closes again', mixer.classList.contains('hidden'));
    // 速度地圖面板：底部彈出
    window.__daw.openTempoPanel(); await sleep(180);
    const tp = document.getElementById('tempoPanel');
    const tr = tp.getBoundingClientRect();
    ok('tempo panel becomes full-width bottom sheet', !!tp && getComputedStyle(tp).position === 'fixed' && tr.left >= -1 && tr.right <= window.innerWidth + 1 && tr.bottom <= window.innerHeight - 55 && tr.width >= window.innerWidth - 2, JSON.stringify(tr));
    tp.querySelector('.tp-x').click(); await sleep(80);
    // 進階合成器面板：手機改單欄
    const mt = st.project.tracks.find(t => t.kind === 'midi');
    st.selection.trackId = mt.id; st.emit('select', {});
    window.__daw.openAdvSynthPanel(mt.id); await sleep(180);
    const ap = document.getElementById('advSynthPanel');
    const ar = ap ? ap.getBoundingClientRect() : null;
    ok('advanced synth panel is mobile sheet with single-column grid', !!ap && getComputedStyle(ap).position === 'fixed' && ar.bottom <= window.innerHeight - 55 && getComputedStyle(ap.querySelector('.adv-grid')).gridTemplateColumns.split(' ').length === 1, JSON.stringify(ar));
    if (ap) ap.querySelector('.adv-x').click(); await sleep(60);
    // 雙指縮放編排區
    const lanes = document.getElementById('lanes');
    const r = lanes.getBoundingClientRect();
    const z0 = window.__daw.view.pxPerBeat;
    const ev = (type, id, x) => lanes.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: r.top + 120, bubbles: true, cancelable: true }));
    ev('pointerdown', 11, r.left + 90); ev('pointerdown', 12, r.left + 190);
    ev('pointermove', 12, r.left + 280);
    const z1 = window.__daw.view.pxPerBeat;
    ev('pointerup', 11, r.left + 90); ev('pointerup', 12, r.left + 280);
    ok('two-finger pinch zooms arrangement', z1 > z0 * 1.3, `${z0}->${z1}`);
    window.__daw.view.pxPerBeat = 40; st.emit('zoom', {});
    // 觸控列狀態同步：播放按鈕存在且可還原
    ok('mobile play button reflects transport state', !!btns.find(b => b.dataset.act === 'play') && ['▶', '⏸'].includes(btns.find(b => b.dataset.act === 'play').textContent));
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) {
    R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']);
  }
  return { R, errs: window.__ERRS || [] };
})()
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)")
        return True
    profile = tempfile.mkdtemp(prefix=f"mobilecheck-{name}-")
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
        call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
        call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        call("Page.addScriptToEvaluateOnNewDocument", source="""
          window.__ERRS = [];
          window.addEventListener('error', e => window.__ERRS.push(String(e.message || e.error)));
          window.addEventListener('unhandledrejection', e => window.__ERRS.push('reject:' + String(e.reason)));
        """)
        call("Page.navigate", url=url)
        ready = False
        deadline = time.time() + 100
        while time.time() < deadline:
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length)", returnByValue=True)
            if r.get("result", {}).get("value"):
                ready = True
                break
            time.sleep(0.35)
        if not ready:
            print(f"{name}: FAIL (app did not finish booting)")
            return False
        r = call("Runtime.evaluate", expression=JS, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value")
        if not isinstance(val, dict):
            print(f"{name}: FAIL (no result) {json.dumps(r)[:800]}")
            return False
        rows = val.get("R") or []
        failed = [x for x in rows if not x[1]]
        ok = bool(rows) and not failed and not val.get("errs")
        print(f"{name}: {'PASS' if ok else 'FAIL'} — {len(rows) - len(failed)}/{len(rows)} mobile checks")
        if not ok:
            for row in failed:
                print("  FAIL", row[0], row[2] if len(row) > 2 else '')
            if val.get("errs"):
                print("  JS errors:", val["errs"][:8])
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
    url = f"http://127.0.0.1:{PORT}/daw-studio/index.html?demo=1&nostart=1"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url):
            failed += 1
    srv.shutdown()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
