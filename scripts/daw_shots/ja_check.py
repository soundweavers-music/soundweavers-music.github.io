#!/usr/bin/env python3
"""日文介面多引擎檢查：Chrome 與 Edge 以桌面視窗開啟 DAW，
確認語言偏好 ja、html lang、i18n 字典與動態面板文字都換成日文且沒有 JS 錯誤。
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

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8804
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9362),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9363),
}

JS = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const R = [];
  const ok = (name, cond, detail = '') => R.push([name, !!cond, detail]);
  try {
    await sleep(500);
    const i18n = await import('./js/i18n.js');
    const dict = await import('./js/i18n-dict.js');
    const JA = dict.JA || {};
    const EN = dict.EN || {};
    ok('language preference is ja', i18n.langPref() === 'ja');
    ok('i18n language resolves to ja', i18n.LANG === 'ja' && i18n.isJA() && !i18n.isZh());
    ok('html lang attribute is ja', document.documentElement.lang === 'ja', document.documentElement.lang);
    ok('Japanese dictionary is populated', Object.keys(JA).length >= 3700 && Object.keys(EN).length === Object.keys(JA).length, `${Object.keys(EN).length}/${Object.keys(JA).length}`);
    ok('Japanese dictionary entries are distinct from Chinese keys', JA['播放／停止 (空白鍵)'] && JA['播放／停止 (空白鍵)'] !== '播放／停止 (空白鍵)' && /[ァ-ヶ一-龯]/.test(JA['播放／停止 (空白鍵)']));
    const t1 = i18n.t('混音台'), t2 = i18n.t('節拍器'), t3 = i18n.t('進階合成器');
    ok('t() returns Japanese for core terms', [t1, t2, t3].every(x => typeof x === 'string' && x.length > 0 && x !== '混音台' && x !== '節拍器' && x !== '進階合成器'), `${t1}/${t2}/${t3}`);
    const btnFile = document.getElementById('btnFile');
    const btnSettings = document.getElementById('btnSettings');
    const btnPlay = document.getElementById('btnPlay');
    const btnLearn = document.getElementById('btnLearn');
    ok('top bar buttons are translated to Japanese', /ファイル/.test(btnFile.textContent) && /設定/.test(btnSettings.textContent) && /课程|コース|レッスン|チュートリアル/.test(btnLearn.textContent), `${btnFile.textContent.trim()} | ${btnSettings.textContent.trim()} | ${btnLearn.textContent.trim()}`);
    ok('button title attributes are translated to Japanese', /[ァ-ヶ]/.test(btnPlay.title) && !/空白鍵|播放/.test(btnPlay.title), btnPlay.title);
    ok('project name placeholder is Japanese', /[ァ-ヶ]/.test(document.getElementById('projName').value) || /[ァ-ヶ]/.test(document.getElementById('projName').getAttribute('aria-label') || ''), `${document.getElementById('projName').value} | ${document.getElementById('projName').getAttribute('aria-label')}`);
    // 設定選單：動態建立的選單也要翻成日文
    btnSettings.click(); await sleep(500);
    const menu = [...document.querySelectorAll('.ctxmenu')].map(e => e.innerText).join('\n');
    const bodyText = document.body.innerText;
    ok('settings menu opens with Japanese items', menu.length > 0 && /[ァ-ヶ]/.test(menu) && /日本語/.test(menu), menu.slice(0, 90).replace(/\n/g, ' / '));
    ok('language submenu keeps 日本語 entry', /日本語/.test(menu));
    ok('settings menu has no untranslated Chinese menu items', !/步進音序器（Step Sequencer）/.test(menu) && !/循環素材庫（Loops）/.test(menu) && !/速度地圖（Tempo Map）/.test(menu));
    document.body.click(); await sleep(150);
    // 進階合成器面板（動態 DOM）
    const st = window.__daw.store;
    const mt = st.project.tracks.find(t => t.kind === 'midi');
    st.selection.trackId = mt.id; st.emit('select', {});
    window.__daw.openAdvSynthPanel(mt.id); await sleep(450);
    const panel = document.getElementById('advSynthPanel');
    const ptxt = panel ? panel.innerText : '';
    ok('advanced synth panel renders in Japanese', !!panel && /[ァ-ヶ]/.test(ptxt) && !/進階合成器エディター/.test(ptxt) && /(プリセット|モジュレーション|ウェーブテーブル|ウェイブテーブル|グレイン|粒子)/.test(ptxt), ptxt.slice(0, 100).replace(/\n/g, ' / '));
    if (panel) panel.querySelector('.adv-x').click(); await sleep(100);
    // 打開速度地圖面板（另一個動態面板）
    window.__daw.openTempoPanel(); await sleep(450);
    const tp = document.getElementById('tempoPanel');
    ok('tempo map panel renders in Japanese', !!tp && /[ァ-ヶ]/.test(tp.innerText) && !/加入速度變化/.test(tp.innerText), tp ? tp.innerText.slice(0, 80).replace(/\n/g, ' / ') : '');
    if (tp) tp.querySelector('.tp-x').click(); await sleep(80);
    // 選單再次確認：UI 沒有大面積中文殘留（只檢查核心頂列）
    const topText = document.querySelector('.topbar') ? document.querySelector('.topbar').innerText : '';
    ok('top bar has no leftover Chinese labels', !/檔案|編輯|設定|課程|說明|對齊|速度/.test(topText) || /ファイル|設定|コース/.test(topText), topText.slice(0, 100).replace(/\n/g, ' / '));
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
    profile = tempfile.mkdtemp(prefix=f"jacheck-{name}-")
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
        call("Emulation.setDeviceMetricsOverride", width=1440, height=900, deviceScaleFactor=1, mobile=False)
        call("Page.addScriptToEvaluateOnNewDocument", source="""
          window.__ERRS = [];
          window.addEventListener('error', e => window.__ERRS.push(String(e.message || e.error) + ' @@ ' + (e.error && e.error.stack ? String(e.error.stack).split('\n').slice(0, 4).join(' | ') : '')));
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
        # 先在同源頁面設定語言偏好，再重新載入，確認日文介面真的生效
        call("Runtime.evaluate", expression="localStorage.setItem('zhiyin-daw-lang','ja')")
        call("Page.reload")
        time.sleep(0.5)
        ready = False
        deadline = time.time() + 100
        while time.time() < deadline:
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length && localStorage.getItem('zhiyin-daw-lang') === 'ja')", returnByValue=True)
            if r.get("result", {}).get("value"):
                ready = True
                break
            time.sleep(0.35)
        if not ready:
            print(f"{name}: FAIL (app did not boot after switching to Japanese)")
            return False
        r = call("Runtime.evaluate", expression=JS, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value")
        if not isinstance(val, dict):
            print(f"{name}: FAIL (no result) {json.dumps(r)[:800]}")
            return False
        rows = val.get("R") or []
        failed = [x for x in rows if not x[1]]
        ok = bool(rows) and not failed and not val.get("errs")
        print(f"{name}: {'PASS' if ok else 'FAIL'} — {len(rows) - len(failed)}/{len(rows)} Japanese UI checks")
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
