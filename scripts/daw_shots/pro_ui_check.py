#!/usr/bin/env python3
"""新 DAW 功能的介面整合檢查：Chrome 與 Edge 各跑一次實際頁面與選單／混音快照／PWA 註冊。"""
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
PORT = 8800
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9345),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9346),
}

# 在頁面裡執行的整合測試；回傳 {R:[[name, pass],…], errs:[...]}
JS = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => document.getElementById(id);
  const ok = (name, cond) => R.push([name, !!cond]);
  const R = [];
  const dbg = {};
  const errs = () => window.__ERRS || [];
  const closeMenu = () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  try {
    window.prompt = () => 'UI Test Snap';
    await sleep(300);
    const st = window.__daw.store;
    ok('demo project loaded', document.querySelectorAll('.clip').length > 0 && st.project.tracks.length > 0);

    // Undo / Redo 含動作名稱
    const oldName = st.project.name;
    st.checkpoint('測試動作');
    st.project.name = 'changed-by-test';
    st.changed('transport');
    ok('historyInfo undo label', st.historyInfo().undoLabel === '測試動作' && st.historyInfo().undoCount === 1);
    st.undo();
    ok('undo restores and records redo label', st.project.name === oldName && st.historyInfo().redoLabel === '測試動作');
    st.redo();
    ok('redo works', st.project.name === 'changed-by-test');
    st.undo();
    st.dirty = false;

    // 混音台 + 混音快照 + A/B
    if ($('mixer').classList.contains('hidden')) window.__daw.toggleMixer();
    await sleep(120);
    ok('mixer bar visible', !$('mixerBar').classList.contains('hidden'));
    ok('mixer strips rendered', document.querySelectorAll('#mixer .strip').length > 0);
    const chainBtn = document.querySelector('#mixer .fx-slot.chain');
    ok('effect chain button in insert slots', !!chainBtn);
    $('mixSnapSave').click();
    await sleep(60);
    const sel = $('mixSnapSel');
    dbg.afterSave = { snaps: (st.project.mixSnapshots || []).map(s => s.name), selVal: sel.value, opts: [...sel.options].map(o => o.textContent), promptType: typeof window.prompt };
    ok('mix snapshot saved in select', sel.options.length > 1 && [...sel.options].some(o => o.textContent.includes('UI Test Snap')) && !!sel.value);
    const snapId = sel.value;
    st.project.tracks[0].volumeDb = -18;
    st.changed('mix');
    await sleep(30);
    sel.value = snapId;
    $('mixSnapApply').click();
    await sleep(80);
    ok('mix snapshot apply restores volume', Math.abs(st.project.tracks[0].volumeDb) < 20 && st.historyInfo().undoLabel === '套用混音快照');
    $('abSaveA').click(); await sleep(30);
    st.project.tracks[0].volumeDb = -12;
    st.changed('mix');
    await sleep(30);
    $('abSaveB').click(); await sleep(30);
    ok('A/B status shows both saved', $('abState').textContent.includes('A ✓') && $('abState').textContent.includes('B ✓') && $('abState').textContent.includes('B'));
    $('abSwap').click(); await sleep(80);
    ok('A/B swap switches active slot', st.project.abCompare && st.project.abCompare.active === 'A', $('abState').textContent);
    $('abSwap').click(); await sleep(80);
    ok('A/B swap back to B', st.project.abCompare && st.project.abCompare.active === 'B');
    // 清掉測試快照
    sel.value = snapId;
    $('mixSnapDel').click(); await sleep(40);
    ok('mix snapshot delete', !(st.project.mixSnapshots || []).some(s => s.name === 'UI Test Snap'));

    // 編輯選單
    $('btnEdit').click(); await sleep(40);
    let menu = document.querySelector('.ctxmenu');
    let txt = menu ? menu.textContent : '';
    ok('edit menu shows history/A-B/snapshots', txt.includes('A/B 全域比對') && txt.includes('版本快照') && txt.includes('復原：'));
    closeMenu(); await sleep(20);

    // 軌道右鍵選單
    const th = document.querySelector('.thead');
    const tr = th.getBoundingClientRect();
    th.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: tr.left + 60, clientY: tr.top + 12 }));
    await sleep(40);
    txt = (document.querySelector('.ctxmenu') || {}).textContent || '';
    ok('track menu has freeze/bounce/sidechain', txt.includes('凍結軌道') && txt.includes('Bounce in Place') && txt.includes('Sidechain Ducking'));
    closeMenu(); await sleep(20);

    // 片段右鍵選單（示範專案若沒有音訊片段，先放一個測試片段）
    let clip = document.querySelector('.clip:not(.midi):not(.vclip):not(.tclip)');
    let tempClipId = null, addedTrack = null;
    if (!clip) {
      let at = st.project.tracks.find(t => t.kind === 'audio');
      if (!at) { at = st.addTrack('audio'); addedTrack = at; }
      if (at) {
        tempClipId = 'ui_test_clip';
        at.clips.push({ id: tempClipId, bufferId: 'missing_test_buffer', name: 'test', start: 0, offset: 0, duration: 2, gainDb: 0, fadeIn: 0, fadeOut: 0 });
        st.changed('structure');
        await sleep(120);
        clip = document.querySelector('.clip[data-id="' + tempClipId + '"]');
      }
    }
    dbg.clipKinds = st.project.tracks.map(t => t.kind);
    dbg.clipFound = !!clip;
    const cr = clip.getBoundingClientRect();
    clip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cr.left + 20, clientY: cr.top + 20 }));
    await sleep(40);
    txt = (document.querySelector('.ctxmenu') || {}).textContent || '';
    dbg.clipMenu = { cls: clip.className, txt: txt.slice(0, 700) };
    ok('clip menu has lock/group/ripple/fade/crossfade', txt.includes('鎖定片段') && txt.includes('組成群組') && txt.includes('Ripple 刪除') && txt.includes('淡入淡出曲線') && txt.includes('交叉淡變'));
    if (tempClipId) {
      const f = st.findClip(tempClipId);
      if (f) f.track.clips = f.track.clips.filter(c => c.id !== tempClipId);
      if (addedTrack) st.removeTrack(addedTrack.id);
      st.changed('structure');
      await sleep(40);
    }
    closeMenu(); await sleep(20);

    // 自動化模式 UI
    st.emit('toggle-automation', {});
    await sleep(220);
    const modeSel = document.querySelector('.auto-hrow .auto-mode');
    ok('automation mode select present', !!modeSel && modeSel.options.length === 4);
    ok('automation curve labels present in DOM/model', !!document.querySelector('.auto-ov') && typeof window.__daw.store === 'object');
    st.emit('toggle-automation', {});
    await sleep(120);

    // 新增輸出選項
    ok('export has AIFF + selection + dry stems', !!document.querySelector('#dlgExport option[value=aiff]') && !!document.querySelector('#dlgExport option[value=selection]') && !!document.querySelector('#dlgExport [name=stemDry]'));

    // PWA manifest / service worker
    ok('manifest link present', !!document.querySelector('link[rel=manifest]'));
    let reg = null;
    try {
      if ('serviceWorker' in navigator) {
        reg = await Promise.race([navigator.serviceWorker.ready, sleep(4000).then(() => navigator.serviceWorker.getRegistration())]);
      }
    } catch (_) { reg = null; }
    ok('service worker registered', !!reg && !!(reg.active || reg.waiting || reg.installing));

    ok('no JS errors', errs().length === 0);
  } catch (e) {
    R.push(['FATAL ' + (e && e.stack ? e.stack : e), false]);
  }
  return { R, errs: errs(), dbg };
})()
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)")
        return True
    profile = tempfile.mkdtemp(prefix=f"prouicheck-{name}-")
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
        call("Page.addScriptToEvaluateOnNewDocument", source="""
          window.__ERRS = [];
          window.addEventListener('error', e => window.__ERRS.push(String(e.message || e.error)));
          window.addEventListener('unhandledrejection', e => window.__ERRS.push('reject:' + String(e.reason)));
        """)
        call("Page.navigate", url=url)
        ready = False
        deadline = time.time() + 90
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
        print(f"{name}: {'PASS' if ok else 'FAIL'} — {len(rows) - len(failed)}/{len(rows)} UI checks")
        if not ok:
            for name_, passed in failed:
                print("  FAIL", name_)
            if val.get("dbg"):
                print("  debug:", json.dumps(val["dbg"], ensure_ascii=False)[:1200])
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
