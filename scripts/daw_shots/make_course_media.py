#!/usr/bin/env python3
"""產生 DAW 課程「範例影片」與新章節截圖（Chrome 實錄，輸出 MP4 + WebP 靜態圖）。

用法：python scripts/daw_shots/make_course_media.py [feature ...] [--lang zh|en]
不給 feature 就錄全部：tempo loops stepper audiotomidi mixaudit sampler advsynth podcast mobile
輸出：assets/daw-course/daw-XX-*.mp4 / .webp 與 assets/daw-course/en/ 同名英文版
"""
from __future__ import annotations
import base64, functools, http.server, io, json, os, shutil, socketserver, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path
from PIL import Image

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8816
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
FFMPEG = None
for cand in [shutil.which('ffmpeg'), r"C:\Users\timmychi\tools\ffmpeg\ffmpeg.exe"]:
    if cand and Path(cand).exists():
        FFMPEG = cand
        break
if not FFMPEG:
    try:
        import imageio_ffmpeg
        FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
if not FFMPEG:
    raise SystemExit('找不到 ffmpeg')

# 各 feature：章節、影片與靜圖檔名、是否手機版、最長錄影秒數、動作 JS、靜圖時機
FEATURES = {
    'tempo': {
        'stills': ['daw-36-tempo.webp', 'daw-36-tempo-ruler.webp'],
        'video': 'daw-36-tempo.mp4',
        'duration': 7, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw; await sleep(450);
          d.openTempoPanel(); await sleep(550);
          const q = s => document.querySelector('#tempoPanel ' + s);
          q('.tp-bar').value = '3'; q('.tp-bpm').value = '90'; q('.tp-add').click(); await sleep(600);
          q('.tp-bar').value = '5'; q('.tp-bpm').value = '132'; q('.tp-add').click(); await sleep(700);
          window.__still1 = true; await sleep(650);
          q('.tp-close').click(); await sleep(600);
          d.engine.seek(1.5); await sleep(500); window.__still2 = true; await sleep(900);
          window.__mediaDone = true;
        })()
        """,
    },
    'loops': {
        'stills': ['daw-37-loops.webp', 'daw-37-loops-inserted.webp'],
        'video': 'daw-37-loops.mp4',
        'duration': 7, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw; await sleep(450);
          d.openLoopPanel(); await sleep(650);
          window.__still1 = true; await sleep(400);
          document.querySelector('.lp-row[data-id="gamelan"] .lp-star')?.click(); await sleep(350);
          document.querySelector('.lp-row[data-id="afrobeat"]')?.scrollIntoView({ block: 'center' }); await sleep(450);
          document.querySelector('.lp-row[data-id="afrobeat"] .lp-add')?.click(); await sleep(900);
          window.__still2 = true; await sleep(1100);
          window.__mediaDone = true;
        })()
        """,
    },
    'stepper': {
        'stills': ['daw-37-stepper.webp', 'daw-37-stepper-result.webp'],
        'video': 'daw-37-stepper.mp4',
        'duration': 7, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw, st = d.store; await sleep(450);
          const mt = st.project.tracks.find(t => t.kind === 'midi');
          d.openStepPanel(mt && mt.id); await sleep(550);
          for (const i of [0, 2, 4, 6, 8, 10, 12, 14]) { document.querySelector(`.pt-step[data-i="${i}"]`)?.click(); await sleep(55); }
          document.querySelectorAll('.pt-step')[4]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          await sleep(350); window.__still1 = true; await sleep(600);
          document.querySelector('.pt-go')?.click(); await sleep(650);
          document.querySelector('.pt-x')?.click(); await sleep(700);
          window.__still2 = true; await sleep(950);
          window.__mediaDone = true;
        })()
        """,
    },
    'audiotomidi': {
        'stills': ['daw-38-audiotomidi.webp', 'daw-38-audiotomidi-result.webp'],
        'video': 'daw-38-audiotomidi.mp4',
        'duration': 9, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw, st = d.store; await sleep(450);
          const sr = 48000, len = sr;
          const buf = new AudioBuffer({ numberOfChannels: 1, length: len, sampleRate: sr });
          const data = buf.getChannelData(0);
          for (let i = 0; i < len; i++) {
            const t = i / sr, env = Math.min(1, t / 0.03) * Math.min(1, (t < 0.5 ? 0.5 - t : 1 - t) / 0.03);
            data[i] = 0.45 * env * Math.sin(2 * Math.PI * (t < 0.5 ? 440 : 660) * t);
          }
          const tr = st.addTrack('audio'); tr.name = 'Melody Demo';
          const bid = 'demo_melody_buf';
          st.buffers.set(bid, buf);
          st.bufferMeta.set(bid, { name: 'melody-demo.wav', peaks: { min: new Float32Array(200).fill(-0.4), max: new Float32Array(200).fill(0.4), block: 256 } });
          const clip = { id: 'demo_melody_clip', name: 'melody-demo', bufferId: bid, start: 0, offset: 0, duration: 1, gainDb: 0, fadeIn: 0, fadeOut: 0 };
          tr.clips.push(clip); st.selection.trackId = tr.id; st.selection.clipIds = new Set([clip.id]); st.changed('structure');
          await sleep(550);
          d.openAudioToMidiPanel(clip.id); await sleep(600); window.__still1 = true; await sleep(650);
          document.querySelector('.am-run')?.click();
          for (let i = 0; i < 80 && document.querySelector('.am-panel'); i++) await sleep(100);
          await sleep(600); window.__still2 = true; await sleep(1000);
          window.__mediaDone = true;
        })()
        """,
    },
    'mixaudit': {
        'stills': ['daw-38-mixaudit.webp', 'daw-38-mixaudit-result.webp'],
        'video': 'daw-38-mixaudit.mp4',
        'duration': 12, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw; await sleep(450);
          d.openMixAuditPanel(); await sleep(500); window.__still1 = true;
          for (let i = 0; i < 140; i++) {
            const st = document.querySelector('.ma-status')?.textContent || '';
            if (!st.includes('正在分析')) break;
            await sleep(100);
          }
          await sleep(550); window.__still2 = true; await sleep(1100);
          window.__mediaDone = true;
        })()
        """,
    },
    'sampler': {
        'stills': ['daw-39-sampler.webp', 'daw-39-scala.webp'],
        'video': 'daw-39-sampler.mp4',
        'duration': 7, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw, st = d.store; await sleep(450);
          const mt = st.project.tracks.find(t => t.kind === 'midi');
          st.selection.trackId = mt.id; st.emit('select', {}); await sleep(300);
          const sel = document.querySelector('.inst-sel');
          if (sel) { sel.value = 'sampler'; sel.dispatchEvent(new Event('change')); }
          await sleep(650);
          document.querySelector('.sampler-sec')?.scrollIntoView({ block: 'center' }); await sleep(450);
          const ps = document.querySelector('.sp-preset'); if (ps) { ps.value = 'guzheng'; ps.dispatchEvent(new Event('change')); }
          await sleep(500); window.__still1 = true; await sleep(600);
          d.openTuningPanel(); await sleep(550);
          const tb = document.querySelector('#tuningPanel .tune-builtin'); if (tb) { tb.value = '19tet'; document.querySelector('#tuningPanel .tune-apply-builtin')?.click(); }
          await sleep(600); window.__still2 = true; await sleep(700);
          document.querySelector('#tuningPanel .tune-x')?.click(); await sleep(350);
          window.__mediaDone = true;
        })()
        """,
    },
    'advsynth': {
        'stills': ['daw-40-advsynth.webp', 'daw-40-advsynth-matrix.webp'],
        'video': 'daw-40-advsynth.mp4',
        'duration': 8, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw, st = d.store; await sleep(450);
          const mt = st.project.tracks.find(t => t.kind === 'midi');
          st.selection.trackId = mt.id; st.emit('select', {}); await sleep(300);
          const sel = document.querySelector('.inst-sel');
          if (sel) { sel.value = 'advsynth'; sel.dispatchEvent(new Event('change')); }
          await sleep(550);
          d.openAdvSynthPanel(mt.id); await sleep(700);
          window.__still1 = true; await sleep(600);
          const ps = document.querySelector('.adv-preset'); if (ps) { ps.value = 'granular'; ps.dispatchEvent(new Event('change')); }
          await sleep(650);
          const hs = document.querySelectorAll('.adv-harm-grid input');
          if (hs[1]) { hs[1].value = '0.8'; hs[1].dispatchEvent(new Event('input')); }
          if (hs[2]) { hs[2].value = '0.5'; hs[2].dispatchEvent(new Event('input')); }
          await sleep(400);
          document.querySelector('.adv-mtx-add')?.click(); await sleep(600);
          window.__still2 = true; await sleep(500);
          document.querySelector('.adv-audition')?.click(); await sleep(1000);
          window.__mediaDone = true;
        })()
        """,
    },
    'podcast': {
        'stills': ['daw-41-podcast.webp', 'daw-41-podcast-target.webp'],
        'video': 'daw-41-podcast.mp4',
        'duration': 7, 'mobile': False,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const d = window.__daw; await sleep(450);
          d.openPodcastPanel(); await sleep(600);
          const en = document.documentElement.lang.startsWith('en');
          const inp = document.querySelector('.pc-title');
          for (const title of (en ? ['Intro', 'Interview Part 1'] : ['開場', '訪談 Part 1'])) {
            inp.value = title; document.querySelector('.pc-add')?.click(); await sleep(450);
          }
          window.__still1 = true; await sleep(500);
          document.querySelector('.pc-master')?.click(); await sleep(700);
          window.__still2 = true; await sleep(1100);
          window.__mediaDone = true;
        })()
        """,
    },
    'mobile': {
        'stills': ['daw-41-mobile.webp', 'daw-41-mobile-inspector.webp'],
        'video': 'daw-41-mobile.mp4',
        'duration': 6, 'mobile': True,
        'js': r"""
        (async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          await sleep(550); window.__still1 = true; await sleep(700);
          document.querySelector('.mob-btn[data-act="inspector"]')?.click(); await sleep(750);
          window.__still2 = true; await sleep(700);
          document.querySelector('.mob-backdrop')?.click(); await sleep(450);
          document.querySelector('.mob-btn[data-act="mixer"]')?.click(); await sleep(850);
          document.querySelector('.mob-btn[data-act="mixer"]')?.click(); await sleep(400);
          window.__mediaDone = true;
        })()
        """,
    },
}

CURSOR_JS = r"""
(function(){
  if (window.__curReady) return; window.__curReady = true;
  var css='.zy-cur-wrap{position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none}'
    +'.zy-cur{position:absolute;left:0;top:0;width:26px;height:30px;margin:-2px 0 0 -3px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.45));transition:transform .16s ease-out;will-change:transform}'
    +'.zy-cur svg{display:block;width:26px;height:30px}'
    +'.zy-rip{position:absolute;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid #ffd25a;background:rgba(255,210,90,.28);box-sizing:border-box;opacity:0;transform:scale(.4)}'
    +'.zy-rip.go{animation:zyrip .48s ease-out}'
    +'@keyframes zyrip{0%{opacity:.95;transform:scale(.35)}100%{opacity:0;transform:scale(2.1)}}';
  function ensure(){
    if (window.__curWrap) return;
    var st=document.createElement('style'); st.id='zy-cur-style'; st.textContent=css; (document.head||document.documentElement).appendChild(st);
    var w=document.createElement('div'); w.className='zy-cur-wrap'; w.id='zy-cur-wrap';
    var rip=document.createElement('div'); rip.className='zy-rip';
    var cur=document.createElement('div'); cur.className='zy-cur';
    cur.innerHTML='<svg viewBox="0 0 26 30"><path d="M4 2 L4 24 L10 18 L14 27 L18.5 25 L13.5 16.2 L21.5 16.2 Z" fill="#fff" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>';
    w.appendChild(rip); w.appendChild(cur); (document.body||document.documentElement).appendChild(w);
    window.__curWrap=w; window.__curEl=cur; window.__ripEl=rip;
    cur.style.transform='translate('+Math.round(window.innerWidth*0.62)+'px,'+Math.round(window.innerHeight*0.38)+'px)';
  }
  function move(target, click){
    try{
      ensure();
      if(!target || !target.getBoundingClientRect) return;
      var r=target.getBoundingClientRect();
      if(!r.width && !r.height) return;
      var x=Math.max(8,Math.min(window.innerWidth-24,r.left+r.width/2));
      var y=Math.max(8,Math.min(window.innerHeight-24,r.top+r.height/2));
      window.__curEl.style.transform='translate('+x+'px,'+y+'px)';
      if(click){
        window.__ripEl.style.left=x+'px'; window.__ripEl.style.top=y+'px';
        window.__ripEl.classList.remove('go'); void window.__ripEl.offsetWidth; window.__ripEl.classList.add('go');
      }
    }catch(e){}
  }
  window.__curMove=move;
  window.__curHide=function(){ if(window.__curWrap) window.__curWrap.style.visibility='hidden'; };
  window.__curShow=function(){ if(window.__curWrap) window.__curWrap.style.visibility=''; };
  try{
    var oc=HTMLElement.prototype.click;
    HTMLElement.prototype.click=function(){ move(this,true); return oc.apply(this,arguments); };
  }catch(e){}
  document.addEventListener('DOMContentLoaded', ensure);
  document.addEventListener('pointerdown',function(e){ move(e.target,true); },true);
  document.addEventListener('mousedown',function(e){ move(e.target,true); },true);
  document.addEventListener('contextmenu',function(e){ move(e.target,true); },true);
  document.addEventListener('input',function(e){ move(e.target,false); },true);
  document.addEventListener('change',function(e){ move(e.target,false); },true);
  document.addEventListener('focusin',function(e){ move(e.target,false); },true);
})();
"""

AUDIO_JS = r"""
(async () => {
  const dur = __DUR__;
  try {
    const d = window.__daw;
    const buf = await d.engine.render({ start: 0, end: dur, sampleRate: 44100, tail: 0 });
    const n = buf.length, ch = Math.min(2, buf.numberOfChannels), sr = buf.sampleRate;
    const bytes = 44 + n * ch * 2;
    const ab = new ArrayBuffer(bytes);
    const dv = new DataView(ab);
    const wr = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); dv.setUint32(4, bytes - 8, true); wr(8, 'WAVE'); wr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
    wr(36, 'data'); dv.setUint32(40, n * ch * 2, true);
    const chans = [];
    for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
    let o = 44, peak = 0;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        const v = Math.max(-1, Math.min(1, chans[c][i]));
        if (Math.abs(v) > peak) peak = Math.abs(v);
        dv.setInt16(o, v < 0 ? v * 32768 : v * 32767, true); o += 2;
      }
    }
    const u8 = new Uint8Array(ab);
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return { wav: btoa(bin), dur: buf.duration, peak, sr };
  } catch (e) {
    return { err: String(e && e.stack ? e.stack : e) };
  }
})()
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def run_lang(lang: str, feats: list[str]) -> int:
    outdir = BASE / 'assets' / 'daw-course' / ('' if lang == 'zh' else 'en')
    outdir.mkdir(parents=True, exist_ok=True)
    profile = tempfile.mkdtemp(prefix=f'coursemedia-{lang}-')
    proc = subprocess.Popen(
        [CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--mute-audio',
         '--autoplay-policy=no-user-gesture-required', '--disable-web-security',
         '--remote-debugging-port=9365', f'--user-data-dir={profile}', 'about:blank'],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None; fails = 0
    try:
        import websocket
        page = None
        for _ in range(80):
            try:
                tabs = json.load(urllib.request.urlopen('http://127.0.0.1:9365/json', timeout=2))
                page = next((t for t in tabs if t['type'] == 'page'), None)
                if page: break
            except Exception: time.sleep(0.25)
        if not page:
            print(f'{lang}: no page'); return 1
        ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=120)
        nbox = [0]
        def call(method, **params):
            nbox[0] += 1; nid = nbox[0]
            ws.send(json.dumps({'id': nid, 'method': method, 'params': params}))
            while True:
                m = json.loads(ws.recv())
                if m.get('id') == nid:
                    return m.get('result', {})
        call('Page.enable'); call('Runtime.enable')
        script_id = None
        for feat in feats:
            cfg = FEATURES[feat]
            print(f'[{lang}] {feat}…', flush=True)
            if script_id:
                try: call('Page.removeScriptToEvaluateOnNewDocument', identifier=script_id)
                except Exception: pass
            r = call('Page.addScriptToEvaluateOnNewDocument',
                     source="try{localStorage.setItem('zhiyin-daw-lang','" + lang + "')}catch(e){};window.__ERRS=[];" + CURSOR_JS)
            script_id = r.get('identifier')
            mobile = cfg['mobile']
            call('Emulation.setDeviceMetricsOverride', width=390 if mobile else 1280, height=844 if mobile else 720,
                 deviceScaleFactor=1, mobile=mobile)
            call('Emulation.setTouchEmulationEnabled', enabled=mobile, maxTouchPoints=5 if mobile else 0)
            url = f'http://127.0.0.1:{PORT}/daw-studio/index.html?demo=1&nostart=1&media={feat}&lang={lang}'
            call('Page.navigate', url=url)
            ready = False
            deadline = time.time() + 40
            while time.time() < deadline:
                rr = call('Runtime.evaluate', expression="!!(window.__daw && document.querySelectorAll('.clip').length) && (window.__daw.store.project.tracks.length>0)", returnByValue=True)
                if rr.get('result', {}).get('value'):
                    ready = True; break
                time.sleep(0.25)
            if not ready:
                print(f'  FAIL boot {feat}'); fails += 1; continue
            call('Runtime.evaluate', expression="document.getElementById('loadPanel')?.classList.remove('on'); window.__mediaDone=false;")
            time.sleep(0.35)
            call('Runtime.evaluate', expression=cfg['js'], awaitPromise=False)
            tmp = Path(tempfile.mkdtemp(prefix=f'mf-{lang}-{feat}-'))
            frames = 0; stills_saved = {'still1': None, 'still2': None}
            t0 = time.time(); last = 0
            while True:
                el = time.time() - t0
                done = call('Runtime.evaluate', expression='!!window.__mediaDone', returnByValue=True).get('result', {}).get('value')
                flags = call('Runtime.evaluate', expression='({s1:!!window.__still1,s2:!!window.__still2,errs:window.__ERRS||[]})', returnByValue=True).get('result', {}).get('value') or {}
                shot = call('Page.captureScreenshot', format='jpeg', quality=82)
                data = shot.get('data')
                if data:
                    raw = base64.b64decode(data)
                    fn = tmp / f'f{frames:05d}.jpg'
                    fn.write_bytes(raw)
                    # 截圖用乾淨畫面（暫時隱藏滑鼠游標），影片畫面則保留游標
                    for skey, fkey in (('still1', 's1'), ('still2', 's2')):
                        if flags.get(fkey) and stills_saved[skey] is None:
                            call('Runtime.evaluate', expression='window.__curHide&&window.__curHide()')
                            clean = call('Page.captureScreenshot', format='jpeg', quality=84)
                            call('Runtime.evaluate', expression='window.__curShow&&window.__curShow()')
                            if clean.get('data'):
                                stills_saved[skey] = base64.b64decode(clean['data'])
                    frames += 1
                if done and frames > 20: break
                if el > cfg['duration']: break
                time.sleep(max(0.0, 0.06 - (time.time() - last)))
            dur = max(0.5, time.time() - t0)
            fps = frames / dur
            outmp4 = outdir / cfg['video']
            video_only = tmp / 'video_only.mp4'
            cmd = [FFMPEG, '-y', '-loglevel', 'error', '-framerate', f'{fps:.3f}', '-i', str(tmp / 'f%05d.jpg'),
                   '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-pix_fmt', 'yuv420p',
                   '-movflags', '+faststart', str(video_only)]
            subprocess.run(cmd, check=False)
            # 用 DAW 離線算圖產生對應的專案音訊，正規化後混進 MP4
            audio_path = tmp / 'demo.wav'
            audio_info = ''
            try:
                ares = call('Runtime.evaluate', expression=AUDIO_JS.replace('__DUR__', f'{dur:.2f}'),
                            awaitPromise=True, returnByValue=True)
                aval = ares.get('result', {}).get('value')
                if isinstance(aval, dict) and aval.get('wav'):
                    audio_path.write_bytes(base64.b64decode(aval['wav']))
                    audio_info = f" audio={float(aval.get('dur', 0)):.1f}s peak={float(aval.get('peak', 0)):.3f}"
                else:
                    err = aval.get('err') if isinstance(aval, dict) else str(ares)[:200]
                    print(f'  audio render failed: {err}', flush=True)
            except Exception as e:
                print(f'  audio render error: {e}', flush=True)
            if audio_path.exists() and audio_path.stat().st_size > 1000 and video_only.exists():
                mux = [FFMPEG, '-y', '-loglevel', 'error', '-i', str(video_only), '-i', str(audio_path),
                       '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
                       '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,apad', '-ar', '44100',
                       '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', str(outmp4)]
                subprocess.run(mux, check=False)
            else:
                shutil.copyfile(video_only, outmp4)
            def save_webp(jpg_bytes, name):
                im = Image.open(io.BytesIO(jpg_bytes)).convert('RGB')
                if mobile:
                    im.thumbnail((720, 1400))
                im.save(outdir / name, 'WEBP', quality=84)
            for key, name in zip(['still1', 'still2'], cfg['stills']):
                if stills_saved[key]: save_webp(stills_saved[key], name)
                elif frames:
                    save_webp((tmp / f'f{frames//2:05d}.jpg').read_bytes(), name)
            # poster = first still
            if stills_saved['still1']:
                save_webp(stills_saved['still1'], cfg['video'].replace('.mp4', '-poster.webp'))
            errs = call('Runtime.evaluate', expression='window.__ERRS||[]', returnByValue=True).get('result', {}).get('value') or []
            print(f'  {cfg["video"]}: {frames} frames, {dur:.1f}s, {outmp4.stat().st_size if outmp4.exists() else 0} bytes{audio_info}' + (f', errs={errs[:3]}' if errs else ''), flush=True)
            shutil.rmtree(tmp, ignore_errors=True)
    finally:
        try:
            if ws: ws.close()
        except Exception: pass
        proc.terminate()
        try: proc.wait(timeout=5)
        except Exception: proc.kill()
        shutil.rmtree(profile, ignore_errors=True)
    return fails

def main():
    args = sys.argv[1:]
    lang = None
    if '--lang' in args:
        i = args.index('--lang')
        lang = args[i + 1]
        del args[i:i + 2]
    feats = args or list(FEATURES.keys())
    bad = [f for f in feats if f not in FEATURES]
    if bad:
        raise SystemExit(f'unknown feature: {bad}')
    handler = functools.partial(Quiet, directory=str(BASE))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(('127.0.0.1', PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = 0
    try:
        for lg in ([lang] if lang else ['zh', 'en']):
            fails += run_lang(lg, feats)
    finally:
        srv.shutdown()
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main())
