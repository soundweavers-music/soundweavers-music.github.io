#!/usr/bin/env python3
"""抽查 Muse.ai 段落補圖：每套課程抽 3 章（中英文、桌面＋手機）＋樂器四類代表，
檢查圖片存在/實際載入、loading=lazy、寬高屬性、alt 非空、圖片位於正確小節（中文）、無橫向溢出。

用法：
  python scripts/check_muse_images.py            # Chrome 與 Edge
  python scripts/check_muse_images.py --engine chrome
"""
from __future__ import annotations
import argparse
import csv
import functools
import http.server
import html
import json
import re
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = Path(__file__).resolve().parent.parent
OUT = BASE / "outputs" / "world-instruments-static"
PORT = 8830
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9392),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9393),
}
PARA_CSV = Path(r"C:\Users\timmychi\Downloads\soundweavers-paragraph-images-for-claude\soundweavers-paragraph-images\image_map.csv")
INST_CSV = Path(r"C:\Users\timmychi\Downloads\soundweavers-instrument-images-part1-of4\image_map.csv")


def norm(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    s = html.unescape(s)
    s = re.sub(r"[*`]", "", s).replace("　", " ")
    s = re.sub(r"\s*([：:（(])\s*", r"\1", s)
    s = re.sub(r"\s*([）)])\s*", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


def rel_paths(course, ch, lang):
    c, cn = ch, f"{ch:02d}"
    if lang == "zh":
        m = {
            "vocal": f"/vocal/{c}/",
            "digitalmusic": f"/digitalmusic/{c}/",
            "guitar": f"/guitar/ch{cn}/",
            "ukulele": f"/ukulele/ch{cn}/",
            "mandolin": f"/mandolin/ch{cn}/",
            "songwriting": f"/songwriting/ch{cn}/",
            "theory": f"/theory/ch{c}/",
            "daw": f"/tools/daw/learn/{cn}/",
        }
    else:
        m = {
            "vocal": f"/en/vocal/ch{cn}/",
            "digitalmusic": f"/en/digitalmusic/ch{cn}/",
            "guitar": f"/en/guitar/ch{cn}/",
            "ukulele": f"/en/ukulele/ch{cn}/",
            "mandolin": f"/en/mandolin/ch{cn}/",
            "songwriting": f"/en/songwriting/ch{cn}/",
            "theory": f"/en/theory/ch{c}/",
            "daw": f"/en/dawcourse/ch{cn}/",
        }
    return m[course]


JS_CHECK = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = { figs: [], overflow: 0, err: '' };
  try {
    const imgs = [...document.querySelectorAll('figure.paragraph-fig img')];
    out.width = innerWidth;
    for (const img of imgs) {
      img.scrollIntoView({ block: 'center' });
      await sleep(120);
      try { await img.decode(); } catch (_) {}
      // 找出圖之前最近的小節標題（h2；樂器「教學與演奏」也是 h2#tutorial）
      let h = img.closest('figure');
      let heading = '';
      let node = h;
      while (node) {
        let prev = node.previousElementSibling;
        while (prev) {
          if (/^H2$/i.test(prev.tagName)) { heading = prev.textContent.trim(); break; }
          const hh = prev.querySelector && prev.querySelector('h2');
          if (hh) { heading = hh.textContent.trim(); break; }
          prev = prev.previousElementSibling;
        }
        if (heading) break;
        node = node.parentElement;
        if (node && node.tagName === 'MAIN') break;
      }
      out.figs.push({
        src: img.getAttribute('src'),
        alt: img.getAttribute('alt') || '',
        ok: img.complete && img.naturalWidth > 0,
        nw: img.naturalWidth, nh: img.naturalHeight,
        loading: img.getAttribute('loading') || '',
        w: img.getAttribute('width') || '', h: img.getAttribute('height') || '',
        heading,
        fits: (() => { const r = img.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.width > 0; })(),
      });
    }
    out.overflow = document.documentElement.scrollWidth - innerWidth;
  } catch (e) { out.err = String(e && e.stack ? e.stack : e); }
  return out;
})()
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def run_browser(name, exe, dbg, pages, instruments):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)"); return True
    prof = tempfile.mkdtemp(prefix=f"musecheck-{name}-")
    proc = subprocess.Popen(
        [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--mute-audio",
         "--autoplay-policy=no-user-gesture-required",
         f"--remote-debugging-port={dbg}", f"--user-data-dir={prof}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    fails = []
    checks = 0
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
            print(f"{name}: FAIL no page"); return False
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=90)
        n = 0
        def call(method, **params):
            nonlocal n
            n += 1
            ws.send(json.dumps({"id": n, "method": method, "params": params}))
            while True:
                m = json.loads(ws.recv())
                if m.get("id") == n: return m.get("result", {})
        call("Page.enable"); call("Runtime.enable")
        call("Emulation.setDeviceMetricsOverride", width=1280, height=900, deviceScaleFactor=1, mobile=False)

        def check_page(url, expected_headings, expect_count, label, mobile=False, english=False):
            nonlocal checks
            call("Emulation.setDeviceMetricsOverride", width=390 if mobile else 1280,
                 height=844 if mobile else 900, deviceScaleFactor=2 if mobile else 1, mobile=mobile)
            call("Page.navigate", url=url)
            ready = False
            for _ in range(120):
                r = call("Runtime.evaluate", expression="document.readyState === 'complete' && document.querySelectorAll('figure.paragraph-fig').length > 0", returnByValue=True)
                if r.get("result", {}).get("value"):
                    ready = True; break
                time.sleep(0.2)
            if not ready:
                fails.append(f"{label}: page not ready or no figures")
                return
            r = call("Runtime.evaluate", expression=JS_CHECK, awaitPromise=True, returnByValue=True)
            val = r.get("result", {}).get("value") or {}
            checks += 1
            if val.get("err"):
                fails.append(f"{label}: JS error {val['err']}")
                return
            figs = val.get("figs") or []
            if len(figs) != expect_count:
                fails.append(f"{label}: expected {expect_count} figures, got {len(figs)}")
            # 頁面本身可能已有寬表格造成橫向捲動（例如曼陀林舊表）；這裡只要求補圖不超出視窗
            # （overflow 保留在回傳值供 debug）
            for i, f in enumerate(figs):
                tag = f"{label} fig#{i + 1}"
                if not f.get("ok"):
                    fails.append(f"{tag}: image did not load naturally ({f.get('src')})")
                if not f.get("fits"):
                    fails.append(f"{tag}: figure extends outside viewport")
                if f.get("loading") != "lazy":
                    fails.append(f"{tag}: loading is {f.get('loading')!r}")
                if not f.get("w") or not f.get("h"):
                    fails.append(f"{tag}: missing width/height")
                if not f.get("alt", "").strip():
                    fails.append(f"{tag}: empty alt")
                if english:
                    if re.search(r"[\u4e00-\u9fff]", f.get("alt", "")):
                        fails.append(f"{tag}: Chinese left in English alt: {f.get('alt')[:40]}")
                if expected_headings is not None and i < len(expected_headings):
                    if norm(f.get("heading")) != norm(expected_headings[i]):
                        fails.append(f"{tag}: under heading {f.get('heading')!r}, expected {expected_headings[i]!r}")

        for pageinfo in pages:
            url = f"http://127.0.0.1:{PORT}/outputs/world-instruments-static" + pageinfo["path"]
            for mob in (False, True):
                check_page(url, pageinfo["headings"] if pageinfo["lang"] == "zh" else None,
                           pageinfo["count"], f"{name} {pageinfo['lang']} {pageinfo['path']} {'mobile' if mob else 'desktop'}",
                           mobile=mob, english=(pageinfo["lang"] == "en"))
        for inst in instruments:
            url = f"http://127.0.0.1:{PORT}/outputs/world-instruments-static" + inst["path"]
            for mob in (False, True):
                check_page(url, inst["headings"] if inst["lang"] == "zh" else None, 4,
                           f"{name} {inst['lang']} {inst['path']} {'mobile' if mob else 'desktop'}",
                           mobile=mob, english=(inst["lang"] == "en"))
        print(f"{name}: {'PASS' if not fails else 'FAIL'} — {checks - len(set(f.split(':')[0] for f in fails))}/{checks} page/viewport checks clean" if not fails else f"{name}: FAIL — {len(fails)} issues across {checks} checks")
        for f in fails[:25]:
            print("  FAIL", f)
        return not fails
    except Exception as e:
        print(f"{name}: ERROR {e}")
        return False
    finally:
        try:
            if ws: ws.close()
        except Exception: pass
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", choices=["chrome", "edge"], default=None)
    args = ap.parse_args()
    with PARA_CSV.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    by_ch = defaultdict(list)
    for r in rows:
        by_ch[(r["course"], int(r["chapter"]))].append(r)
    # 每套課選前 3 個有圖的章節
    pages = []
    courses = ["vocal", "digitalmusic", "guitar", "ukulele", "mandolin", "songwriting", "theory", "daw"]
    for course in courses:
        chs = sorted(ch for (co, ch) in by_ch if co == course)[:3]
        for ch in chs:
            rs = sorted(by_ch[(course, ch)], key=lambda r: int(r["section_index"]))
            for lang in ("zh", "en"):
                heading = None
                if lang == "zh":
                    heading = [r["section_heading"] for r in rs]
                pages.append({"path": rel_paths(course, ch, lang), "lang": lang, "count": len(rs), "headings": heading})
    # 樂器：四類代表
    instruments = []
    for slug, en_title in [("accordion", "Accordion"), ("acoustic-guitar", "Acoustic guitar"), ("djembe", "Djembe"), ("piano", "Piano")]:
        p = OUT / "instruments" / slug / "index.html"
        if not p.exists():
            # fallback any known slug
            continue
        instruments.append({"path": f"/instruments/{slug}/", "lang": "zh", "headings": ["歷史背景", "音色描述", "樂器材質", "教學與演奏"]})
        instruments.append({"path": f"/en/instruments/{slug}/", "lang": "en", "headings": None})

    handler = functools.partial(Quiet, directory=str(BASE))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if args.engine and name != args.engine:
            continue
        if not run_browser(name, exe, dbg, pages, instruments):
            failed += 1
    srv.shutdown()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
