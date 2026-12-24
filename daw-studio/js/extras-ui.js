// 新功能介面：取樣器、Scala 微分音、MPE／MIDI 2.0 設定、外部 MIDI 快捷入口。
import { store } from './state.js';
import { engine } from './engine.js';
import { uid, computePeaks, toast } from './util.js';
import { WORLD_PRESETS, presetInfo, applySamplerPreset, normalizeSampler } from './sampler.js';
import { BUILTIN_TUNINGS, blockTuning, parseScala, parseTun, parseKbm, applyKbm, tuningName, formatCents } from './tuning.js';
import { extState, openExtMidiPanel, extStatus, setupExtMidi } from './ext-midi.js';
import { initMidiOut, midiOutList, midiOutProgram } from './midi-out.js';
import { initMidiLearn } from './midi-learn.js';
import { midiState } from './midi-input.js';

function openPanel(id, cls, html) {
  const old = document.getElementById(id); if (old) old.remove();
  const el = document.createElement('div');
  el.id = id; el.className = cls + ' ' + (cls.startsWith('tune') ? 'tune-panel' : cls);
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}
function dragHandle(el, handle) {
  let on = false, dx = 0, dy = 0;
  handle.addEventListener('pointerdown', e => {
    if (e.target.closest('button,input,select')) return;
    on = true; dx = e.clientX - el.offsetLeft; dy = e.clientY - el.offsetTop;
    handle.setPointerCapture?.(e.pointerId);
  });
  handle.addEventListener('pointermove', e => { if (!on) return; el.style.left = Math.max(0, e.clientX - dx) + 'px'; el.style.top = Math.max(0, e.clientY - dy) + 'px'; });
  handle.addEventListener('pointerup', () => { on = false; });
}

// ---------------- 取樣器 ----------------
export function samplerSection(t) {
  normalizeSampler(t);
  const sec = document.createElement('div');
  sec.className = 'sec sampler-sec';
  const cur = presetInfo(t.sampler.preset)?.name || '自訂';
  const presetOpts = WORLD_PRESETS.map(p => `<option value="${p.id}"${t.sampler.preset === p.id ? ' selected' : ''}>${p.name}</option>`).join('');
  sec.innerHTML = `<h4 style="margin-top:0">取樣器 Sampler</h4>
    <div class="row"><span>世界樂器庫</span><select class="sp-preset">${presetOpts}</select></div>
    <div class="row"><button class="tbtn ghost sp-load" style="width:100%;height:24px">＋ 載入自訂取樣（WAV／MP3…）</button></div>
    <div class="sp-zones"></div>
    <p class="note">世界樂器庫是程式即時算出的單發樣本，不需要下載；自訂取樣存在本機並會跟專案一起打包。每個 zone 可設根音、音域、微調、循環與增益，依彈奏音高自動換算 playbackRate。</p>`;
  const sel = sec.querySelector('.sp-preset');
  sel.addEventListener('keydown', e => e.stopPropagation());
  sel.onchange = () => {
    store.checkpoint('套用世界樂器取樣');
    applySamplerPreset(t, sel.value);
    store.changed('structure');
    engine.audition(t.id, 60, 100, 0.6);
  };
  const file = document.createElement('input');
  file.type = 'file'; file.accept = 'audio/*,.wav,.mp3,.flac,.ogg,.aiff'; file.multiple = true; file.hidden = true;
  sec.appendChild(file);
  sec.querySelector('.sp-load').onclick = () => file.click();
  file.onchange = async () => {
    const files = [...file.files]; file.value = '';
    if (!files.length) return;
    try {
      const ctx = await engine.ensure();
      store.checkpoint('載入自訂取樣');
      for (const f of files) {
        const buf = await ctx.decodeAudioData(await f.arrayBuffer());
        const bid = uid('smp');
        store.buffers.set(bid, buf);
        store.bufferMeta.set(bid, { name: f.name, peaks: computePeaks(buf) });
        if (!Array.isArray(t.sampler.zones)) t.sampler.zones = [];
        t.sampler.zones.push({
          id: uid('zone'), bufferId: bid, name: f.name.replace(/\.[^.]+$/, ''), root: 60, low: 0, high: 127,
          gainDb: 0, pan: 0, tuneCents: 0, loop: false, loopStart: 0, loopEnd: Math.min(buf.duration, 2),
        });
        toast(`已加入取樣：${f.name}（${buf.duration.toFixed(2)} 秒）`);
      }
      store.changed('structure');
    } catch (e) { toast('取樣讀不進來：' + e.message, 'error'); }
  };
  const list = sec.querySelector('.sp-zones');
  const renderZones = () => {
    list.innerHTML = '';
    (t.sampler.zones || []).forEach((z, i) => {
      const row = document.createElement('div');
      row.className = 'sp-zone';
      const loopOn = !!z.loop;
      row.innerHTML = `<div class="sp-zhead"><b>${String(z.name || z.preset || 'zone').replace(/[<>&]/g, '')}</b><button class="tbtn ghost sp-try" title="試聽">▶</button><button class="tbtn ghost sp-del" title="移除" ${(t.sampler.zones.length <= 1) ? 'disabled' : ''}>✕</button></div>
        <div class="sp-zgrid">
          <label>根音 <input type="number" class="z-root" min="0" max="127" value="${z.root ?? 60}"></label>
          <label>低 <input type="number" class="z-low" min="0" max="127" value="${z.low ?? 0}"></label>
          <label>高 <input type="number" class="z-high" min="0" max="127" value="${z.high ?? 127}"></label>
          <label>微調c <input type="number" class="z-cents" min="-1200" max="1200" value="${z.tuneCents ?? 0}"></label>
          <label>增益dB <input type="number" class="z-gain" min="-30" max="24" step="0.5" value="${z.gainDb ?? 0}"></label>
          <label>力度低 <input type="number" class="z-vlo" min="0" max="127" value="${z.velLow ?? 0}"></label>
          <label>力度高 <input type="number" class="z-vhi" min="0" max="127" value="${z.velHigh ?? 127}"></label>
          <label>RR群組 <input type="text" class="z-rr" maxlength="16" style="width:56px" value="${String(z.roundRobinGroup || '').replace(/"/g, '')}"></label>
          <label class="z-loop"><input type="checkbox" ${loopOn ? 'checked' : ''}> 循環</label>
          <label class="z-rev"><input type="checkbox" ${z.reverse ? 'checked' : ''}> 反向</label>
        </div>`;
      row.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => e.stopPropagation()));
      row.querySelector('.sp-try').onclick = () => engine.audition(t.id, z.root ?? 60, 105, 0.8);
      row.querySelector('.sp-del').onclick = () => {
        if (t.sampler.zones.length <= 1) return;
        store.checkpoint('移除取樣 zone');
        t.sampler.zones.splice(i, 1); store.changed('structure'); renderZones();
      };
      const upd = () => {
        z.root = Math.max(0, Math.min(127, Number(row.querySelector('.z-root').value) || 60));
        z.low = Math.min(z.root, Math.max(0, Number(row.querySelector('.z-low').value) || 0));
        z.high = Math.max(z.root, Math.min(127, Number(row.querySelector('.z-high').value) || 127));
        z.tuneCents = Number(row.querySelector('.z-cents').value) || 0;
        z.gainDb = Number(row.querySelector('.z-gain').value) || 0;
        z.velLow = Math.max(0, Math.min(127, Number(row.querySelector('.z-vlo').value) || 0));
        z.velHigh = Math.max(z.velLow, Math.min(127, Number(row.querySelector('.z-vhi').value) || 127));
        z.roundRobinGroup = row.querySelector('.z-rr').value.trim() || undefined;
        z.loop = row.querySelector('.z-loop input').checked;
        z.reverse = row.querySelector('.z-rev input').checked;
        store.dirty = true; store.emit('fx-live', {});
      };
      row.querySelectorAll('input').forEach(inp => inp.addEventListener('change', () => { store.checkpoint('調整取樣 zone'); upd(); store.changed('structure'); }));
      list.appendChild(row);
    });
  };
  renderZones();
  return sec;
}

// ---------------- 微分音律制 ----------------
export function tuningSection(t) {
  const sec = document.createElement('div');
  sec.className = 'sec tune-sec';
  const tuning = store.project.tuning;
  sec.innerHTML = `<h4 style="margin-top:0">微分音律制 <span style="color:var(--tx2);font-weight:400">（Scala .scl／.tun）</span></h4>
    <div class="row"><span>目前</span><span class="tune-cur">${tuning ? `${tuningName(tuning)}（${tuning.tun ? '128 音 .tun' : `${tuning.cents.length} 音／八度`}）` : '12 平均律'}</span></div>
    <div class="row"><button class="tbtn" style="width:100%;height:24px">開啟律制／Scala 設定…</button></div>
    <p class="note">套用後所有 MIDI 軌與取樣器都依此律制發聲；音高以分數 MIDI 換算，原本的音符資料不變。</p>`;
  sec.querySelector('button').onclick = () => openTuningPanel();
  return sec;
}

export function openTuningPanel() {
  const panel = openPanel('tuningPanel', 'tune-panel', `<div class="tune-head"><b>微分音律制（Scala .scl）</b><button class="tbtn ghost tune-x">✕</button></div>
    <div class="tune-body">
      <div class="ext-row"><span>內建律制</span><select class="tune-builtin">${BUILTIN_TUNINGS.map(b => `<option value="${b.id}">${b.name}（${b.cents.length} 音）</option>`).join('')}</select></div>
      <div class="ext-row"><button class="tbtn ghost tune-apply-builtin">套用內建律制</button><button class="tbtn ghost tune-clear">回到 12 平均律</button></div>
      <div class="ext-row"><span>匯入 Scala 檔</span><input type="file" class="tune-file" accept=".scl,.tun,.kbm,.txt"></div>
      <div class="tune-list"></div>
      <p class="note">支援 Scala .scl 標準格式（分音或 a/b 比率，第一音為 1/1）；套用後 MIDI 軌與取樣器都以律制發聲。</p>
    </div>`);
  const q = s => panel.querySelector(s);
  const render = () => {
    const t = store.project.tuning;
    q('.tune-cur')?.remove?.();
    q('.tune-list').innerHTML = t
      ? `<div class="ext-row"><span>目前套用</span><b>${t.name}</b></div><div class="tune-cents">${t.tun ? `${t.noteHz.slice(60, 72).map((hz, i) => `${60 + i}: ${hz.toFixed(2)} Hz`).join('　')}…（.tun 128 音表）` : t.cents.map((c, i) => `${i + 1}. ${formatCents(c)}`).join('　')}</div>`
      : '目前為 12 平均律（未套用微分音）';
    q('.tune-builtin').value = t?.builtin || (t ? '12tet' : '12tet');
  };
  q('.tune-x').onclick = () => panel.remove();
  q('.tune-apply-builtin').onclick = () => {
    const id = q('.tune-builtin').value;
    store.checkpoint('變更微分音律制');
    store.project.tuning = blockTuning(id);
    store.changed('transport');
    toast(store.project.tuning ? `已套用律制：${store.project.tuning.name}` : '已回到 12 平均律');
    render();
  };
  q('.tune-clear').onclick = () => {
    store.checkpoint('回到 12 平均律');
    store.project.tuning = null;
    store.changed('transport');
    toast('已回到 12 平均律');
    render();
  };
  q('.tune-file').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      let tuning;
      if (/\.kbm$/i.test(f.name)) tuning = applyKbm(store.project.tuning, parseKbm(text, f.name));
      else if (/\.tun$/i.test(f.name)) tuning = parseTun(text, f.name);
      else tuning = parseScala(text, f.name);
      store.checkpoint('匯入 Scala 律制');
      store.project.tuning = tuning;
      store.changed('transport');
      toast(/\.kbm$/i.test(f.name) ? `已套用 .kbm 鍵盤映射：${tuning.kbmName}` : tuning.tun ? `已載入 .tun 律制：${tuning.name}（128 音表）` : `已載入 Scala 律制：${tuning.name}（${tuning.cents.length} 音）`);
      render();
    } catch (err) { toast(/\.kbm$/i.test(f.name) ? '.kbm 檔解析失敗：' + err.message : /\.tun$/i.test(f.name) ? '.tun 檔解析失敗：' + err.message : 'Scala 檔解析失敗：' + err.message, 'error'); }
  };
  render();
  const r = panel.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(innerWidth - 380, innerWidth / 2 - 190)) + 'px';
  panel.style.top = '90px';
  dragHandle(panel, q('.tune-head'));
}

// ---------------- MPE／MIDI 2.0 設定與即時監看 ----------------
export function midiExtSection(t) {
  const sec = document.createElement('div');
  sec.className = 'sec midi-ext-sec';
  sec.innerHTML = `<h4 style="margin-top:0">MPE／MIDI 2.0</h4>
    <div class="row"><label style="display:flex;gap:6px;align-items:center;color:var(--tx1)"><input type="checkbox" class="mpe-on"${t.mpe ? ' checked' : ''}> MPE 模式（每聲道獨立 bend／aftertouch）</label></div>
    <div class="row"><span>Bend 範圍（半音）</span><input type="number" class="mpe-range" min="0" max="48" step="1" value="${t.bendRange ?? 2}" style="width:64px"></div>
    <div class="row midi-ext-live"><span>最近 CC</span><b class="cc-live">—</b></div>
    <div class="row midi-ext-live"><span>Bend</span><b class="bend-live">8192</b><span>Pressure</span><b class="at-live">0</b></div>
    <p class="note">CC、Poly／Channel Aftertouch、Pitch Bend 會錄進 MIDI 片段並在播放與匯出時保留；MPE 模式下每個聲道的 bend／pressure 各自對應同聲道的音符。MIDI 2.0 UMP 輸入（Channel Voice）支援自動解析（<b class="midi2-live">${midiState.midi2 ? '已收到' : '尚無訊息'}</b>）。</p>`;
  const cb = sec.querySelector('.mpe-on');
  cb.onchange = () => { store.checkpoint('切換 MPE 模式'); t.mpe = cb.checked; store.changed('structure'); };
  const rg = sec.querySelector('.mpe-range');
  rg.addEventListener('keydown', e => e.stopPropagation());
  rg.onchange = () => { store.checkpoint('調整 Bend 範圍'); t.bendRange = Math.max(0, Math.min(48, Number(rg.value) || 2)); store.changed('structure'); };
  const ccEl = sec.querySelector('.cc-live'), bendEl = sec.querySelector('.bend-live'), atEl = sec.querySelector('.at-live');
  const live = () => {
    const keys = Object.keys(midiState.cc || {});
    if (keys.length) ccEl.textContent = keys.slice(-4).map(k => `CC${k}=${midiState.cc[k]}`).join(' ');
    bendEl.textContent = String(midiState.bend ?? 8192);
    atEl.textContent = String(midiState.pressure ?? 0);
  };
  live();
  return sec;
}

export function extStatusSection() {
  const sec = document.createElement('div');
  sec.className = 'sec ext-status-sec';
  const st = extStatus();
  sec.innerHTML = `<h4 style="margin-top:0">外部 MIDI</h4>
    <div class="row"><span>時鐘</span><span>${st.clockMode}</span></div>
    <div class="row"><span>控制介面</span><span>${st.surface}</span></div>
    <div class="row"><span>輸出</span><span>${st.output || '未選擇'}</span></div>
    <div class="row"><button class="tbtn" style="width:100%;height:24px">開啟外部 MIDI 設定…</button></div>
    <p class="note">MIDI Clock Master／Slave 與 Mackie Control／HUI；外接控制介面可控制播放、停止、錄音、推桿、Mute／Solo／Arm。</p>`;
  sec.querySelector('button').onclick = () => openExtMidiPanel();
  return sec;
}

export function midiOutSection(t) {
  const sec = document.createElement('div');
  sec.className = 'sec midi-out-sec';
  sec.innerHTML = `<h4 style="margin-top:0">外部 MIDI 輸出 <span style="color:var(--tx2);font-weight:400">（External Instrument）</span></h4>
    <div class="row"><span>輸出埠</span><select class="mo-port"><option value="">（內建音源）</option></select></div>
    <div class="row"><span>聲道</span><select class="mo-ch">${Array.from({ length: 16 }, (_, i) => `<option value="${i}"${(t.midiOutCh || 0) === i ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></div>
    <div class="row"><button class="tbtn ghost mo-refresh" style="width:100%;height:24px">重新整理 MIDI 輸出埠</button></div>
    <p class="note">選一個外部合成器或鼓機後，這一軌的即時彈奏與播放音符會從該埠送出（不再發內建音源）。外部音源的聲音需用音訊界面錄回或直接監聽；離線輸出不含外部 MIDI 音源。</p>`;
  const sel = sec.querySelector('.mo-port');
  const fill = () => {
    const list = midiOutList();
    const cur = t.midiOutId || '';
    sel.innerHTML = '<option value="">（內建音源）</option>' + list.map(o => `<option value="${String(o.id).replace(/[<>&"]/g, '')}">${(o.name || o.id).replace(/[<>&]/g, '')}</option>`).join('');
    if (list.some(o => o.id === cur)) sel.value = cur;
  };
  fill();
  sel.addEventListener('keydown', e => e.stopPropagation());
  sec.querySelector('.mo-ch').addEventListener('keydown', e => e.stopPropagation());
  sel.onchange = () => {
    store.checkpoint('變更外部 MIDI 輸出');
    t.midiOutId = sel.value || null;
    store.changed('structure');
    toast(t.midiOutId ? `外部 MIDI 輸出：${sel.options[sel.selectedIndex].textContent}` : '改用內建音源');
  };
  sec.querySelector('.mo-ch').onchange = e => {
    store.checkpoint('變更外部 MIDI 聲道');
    t.midiOutCh = Number(e.target.value) || 0;
    store.changed('structure');
  };
  sec.querySelector('.mo-refresh').onclick = async () => {
    const r = await initMidiOut(true);
    fill();
    toast(r.denied ? 'MIDI 權限被拒絕' : r.supported ? `找到 ${midiOutList().length} 個 MIDI 輸出埠` : '這個瀏覽器不支援 Web MIDI');
  };
  return sec;
}

export function setupExtrasUi() {
  setupExtMidi();
  initMidiLearn();
  store.on('midi-cc', () => {}) ;
  store.on('midi-bend', () => {});
  store.on('midi-pressure', () => {});
  store.on('ext-midi', () => {});
}
