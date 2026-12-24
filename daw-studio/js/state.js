// 專案資料模型 + 事件 + 復原堆疊
// 音訊資料（AudioBuffer）不放進 JSON，另存在 buffers Map，以 bufferId 參照。
import { uid, TRACK_COLORS } from './util.js';
import { beatToSec, secToBeat, tempoMapOf } from './tempo.js';
import { defaultMastering } from './mastering.js';

export const MAX_TRACKS = 64;
export const DEFAULT_TRACKS = 3;   // 新專案：2 條音訊 + 1 條 MIDI，其他用「＋」再加

// 片段時間單位：
//  - 音訊片段：start / duration / offset 以「秒」為單位（音訊本身是秒）
//  - MIDI 片段：startBeat / lengthBeats，notes[] 內 { p:音高, t:起點拍, d:長度拍, v:力度 }（相對於片段起點）
//    MIDI 用拍數儲存，改 BPM 時音符會跟著小節走；engine 會換算成秒。
const KIND_NAME = { audio: '音訊', midi: 'MIDI', video: '影片', text: '文字', sub: '字幕', folder: '資料夾' };

export function newTrack(index, kind = 'audio') {
  const t = {
    id: uid('trk'),
    kind,
    name: `${KIND_NAME[kind] || '音訊'} ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    volumeDb: 0,
    pan: 0,
    mute: false,
    solo: false,
    arm: false,
    monitor: false,
    inserts: [],             // 插入效果器 [{ id, type, on, params }]
    sends: [-60, -60],       // 送到 Bus A / Bus B 的量（dB，-60 = 關），post-fader
    auto: {},                // 自動化：{ volume: { on, points:[{t:拍, v, c?}] }, pan: …, send0: …, send1: … }
    autoMode: 'read',        // 自動化模式：read / touch / latch / write
    clips: [],
    transpose: 0,            // MIDI 軌專用：這一軌整體升降幾個半音
    parentId: null,          // 所屬資料夾（folder 軌）
    outBus: null,            // 輸出路由：null = Master；數字 = buses 索引
    mpe: false,              // MPE／每聲道表情
    bendRange: 2,            // pitch bend 範圍（半音）
    midiOutId: null,         // 外部 MIDI 輸出埠（External Instrument）；null = 用內建音源
    midiOutCh: 0,            // 外部輸出聲道 0–15
  };
  if (kind === 'midi') t.instrument = 'piano';
  if (kind === 'video') t.h = 74;      // 影片軌預設高一點，看得到畫面
  if (kind === 'folder') { t.h = 30; t.collapsed = false; t.isVCA = true; }
  return t;
}

// 兩條 Send 匯流排：預設 A = 殘響、B = 延遲（100% 濕）
export function defaultBuses() {
  return [
    { name: 'Bus A 殘響', volumeDb: 0, mute: false, inserts: [{ id: 'busA_verb', type: 'reverb', on: true, params: { size: 2.4, predelay: 20, damp: 6500, mix: 100 } }] },
    { name: 'Bus B 延遲', volumeDb: 0, mute: false, inserts: [{ id: 'busB_delay', type: 'delay', on: true, params: { time: 0.75, feedback: 35, tone: 4500, pingpong: 1, mix: 100 } }] },
  ];
}

// 前 12 軌音訊、後 4 軌 MIDI（預先選好常用音色）
const DEFAULT_MIDI = [['piano', '鋼琴']];

export function newProject() {
  const tracks = [];
  for (let i = 0; i < DEFAULT_TRACKS - DEFAULT_MIDI.length; i++) tracks.push(newTrack(i));
  DEFAULT_MIDI.forEach(([inst, name], k) => {
    const t = newTrack(tracks.length, 'midi');
    t.instrument = inst; t.name = name;
    tracks.push(t);
  });
  return {
    version: 7,
    video: { w: 1280, h: 720, fps: 30, bg: '#000000' },
    tuning: null,            // 微分音律制：{ name, cents:[0,...], refMidi:60, refHz:440 }；null = 12 平均律
    buses: defaultBuses(),
    masterInserts: [],
    mastering: defaultMastering(),
    mixSnapshots: [],        // 混音快照（只存混音設定）[{ id, name, at, tracks, buses, … }]
    abCompare: null,         // 全域 A/B 比對：{ active: 'A'|'B', A, B }
    name: '未命名專案',
    bpm: 120,
    tempoMap: [{ beat: 0, bpm: 120 }],
    sigNum: 4,
    sigDen: 4,
    masterDb: 0,
    loop: { on: false, start: 0, end: 8 },
    metronome: false,
    countIn: false,
    snap: true,
    chords: [],              // 和弦軌 [{ t, d, root, q }]（拍）
    chordKey: null,          // 推測的調性 { key, minor }
    chordView: 0,            // 0 音名、1 級數、2 首調（簡譜）
    showChords: false,       // 尺規下方顯示和弦軌
    sections: [],            // 段落軌 [{ t, d, sec }]（拍；sec 是 arranger-styles 的段落 id）
    showSections: false,     // 尺規下方顯示段落軌
    tracks,
  };
}

class Store extends EventTarget {
  constructor() {
    super();
    this.project = newProject();
    this.buffers = new Map();      // bufferId -> AudioBuffer
    this.bufferMeta = new Map();   // bufferId -> { name, peaks }
    this.selection = { trackId: null, clipIds: new Set() };
    this.undoStack = [];
    this.redoStack = [];
    this.undoLabels = [];
    this.redoLabels = [];
    this.lastUndoLabel = '';
    this.lastRedoLabel = '';
    this.dirty = false;
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  on(type, fn) { this.addEventListener(type, e => fn(e.detail)); }

  // 修改前呼叫：把目前狀態推進復原堆疊（最多 200 步，記住動作名稱）
  checkpoint(label = '') {
    this.pushUndo(JSON.stringify(this.project), label || '編輯');
  }

  pushUndo(snapshot, label = '編輯') {
    this.undoStack.push(snapshot);
    this.undoLabels.push(label || '編輯');
    if (this.undoStack.length > 200) { this.undoStack.shift(); this.undoLabels.shift(); }
    this.redoStack.length = 0;
    this.redoLabels.length = 0;
    this.dirty = true;
  }

  dropUndo() {
    this.undoStack.pop();
    this.undoLabels.pop();
  }

  historyInfo() {
    return {
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      undoLabel: this.undoLabels[this.undoLabels.length - 1] || '',
      redoLabel: this.redoLabels[this.redoLabels.length - 1] || '',
      lastUndoLabel: this.lastUndoLabel,
      lastRedoLabel: this.lastRedoLabel,
    };
  }

  undo() {
    if (!this.undoStack.length) return false;
    const label = this.undoLabels.pop() || '';
    this.lastUndoLabel = label;
    this.redoStack.push(JSON.stringify(this.project));
    this.redoLabels.push(label);
    if (this.redoStack.length > 200) { this.redoStack.shift(); this.redoLabels.shift(); }
    this.project = JSON.parse(this.undoStack.pop());
    this.pruneSelection();
    this.changed('structure');
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    const label = this.redoLabels.pop() || '';
    this.lastRedoLabel = label;
    this.undoStack.push(JSON.stringify(this.project));
    this.undoLabels.push(label);
    if (this.undoStack.length > 200) { this.undoStack.shift(); this.undoLabels.shift(); }
    this.project = JSON.parse(this.redoStack.pop());
    this.pruneSelection();
    this.changed('structure');
    return true;
  }

  // 復原／刪軌之後，選取可能還指著已經不存在的軌道或片段；
  // 留著的話接下來按 Del、Ctrl+C、拖曳都會對著幽靈片段做事。
  pruneSelection() {
    const ids = new Set();
    for (const t of this.project.tracks) for (const c of t.clips) ids.add(c.id);
    for (const id of [...this.selection.clipIds]) if (!ids.has(id)) this.selection.clipIds.delete(id);
    if (this.selection.trackId && !this.track(this.selection.trackId)) {
      this.selection.trackId = this.project.tracks[0]?.id ?? null;
    }
    return this.selection;
  }

  // kind: 'structure'（軌道/片段增減）| 'mix'（音量等參數）| 'transport'
  changed(kind = 'structure', detail = {}) {
    this.dirty = true;
    this.emit('change', { kind, ...detail });
  }

  replaceProject(project, buffers, meta) {
    this.project = project;
    this.buffers = buffers;
    this.bufferMeta = meta;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.undoLabels.length = 0;
    this.redoLabels.length = 0;
    this.lastUndoLabel = '';
    this.lastRedoLabel = '';
    this.selection = { trackId: project.tracks[0]?.id ?? null, clipIds: new Set() };
    this.dirty = false;
    this.changed('structure');
  }

  track(id) { return this.project.tracks.find(t => t.id === id); }

  findClip(clipId) {
    for (const t of this.project.tracks) {
      const c = t.clips.find(c => c.id === clipId);
      if (c) return { track: t, clip: c };
    }
    return null;
  }

  addTrack(kind = 'audio') {
    if (this.project.tracks.length >= MAX_TRACKS) return null;
    this.checkpoint();
    const t = newTrack(this.project.tracks.length, kind);
    this.project.tracks.push(t);
    this.changed('structure');
    return t;
  }

  removeTrack(id) {
    const i = this.project.tracks.findIndex(t => t.id === id);
    if (i < 0) return;
    this.checkpoint();
    this.project.tracks.splice(i, 1);
    // 移除資料夾：子軌道回到主層；移除一般軌道：其他軌道不受影響
    for (const t of this.project.tracks) if (t.parentId === id) t.parentId = null;
    if (this.selection.trackId === id) this.selection.trackId = this.project.tracks[0]?.id ?? null;
    this.pruneSelection();
    this.changed('structure');
  }

  // 片段結尾（秒）
  projectEnd() {
    let end = 0;
    for (const t of this.project.tracks) for (const c of t.clips) end = Math.max(end, clipStart(c) + clipDur(c));
    return end;
  }

  // 刪掉沒有任何片段參照的音訊（存檔前清理）
  usedBufferIds() {
    const s = new Set();
    for (const t of this.project.tracks) {
      for (const c of t.clips) if (c.bufferId) s.add(c.bufferId);
      // 取樣器 zone 與 IR 卷積脈衝響應也存在 buffers 裡，存檔時要一起打包
      for (const z of (t.sampler?.zones || [])) if (z.bufferId) s.add(z.bufferId);
      for (const d of (t.inserts || [])) if (d?.params?.irBufferId) s.add(d.params.irBufferId);
    }
    for (const b of (this.project.buses || [])) for (const d of (b.inserts || [])) if (d?.params?.irBufferId) s.add(d.params.irBufferId);
    for (const d of (this.project.masterInserts || [])) if (d?.params?.irBufferId) s.add(d.params.irBufferId);
    return s;
  }

  // 影片素材（存在 IndexedDB）參照到的 id
  usedMediaIds() {
    const s = new Set();
    for (const t of this.project.tracks) for (const c of t.clips) if (c.mediaId) s.add(c.mediaId);
    return s;
  }
}

export const store = new Store();

// 正在錄 MIDI 的片段 id（執行期狀態，不存進專案）
export const recordingClips = new Set();

// ---- 拍 ↔ 秒（支援速度地圖；沒有速度變化時與 60 / bpm 相同）----
export const spb = () => 60 / store.project.bpm;
export const isMidiClip = c => Array.isArray(c.notes);
// 統一以秒取得片段起點/長度，讓編排視窗不必分兩套邏輯
export const clipStart = c => (isMidiClip(c) ? beatToSec(store.project, c.startBeat) : c.start);
export const clipDur = c => (isMidiClip(c) ? beatToSec(store.project, c.startBeat + c.lengthBeats) - beatToSec(store.project, c.startBeat) : c.duration);
export function setClipStart(c, sec) {
  if (isMidiClip(c)) c.startBeat = Math.max(0, secToBeat(store.project, sec)); else c.start = Math.max(0, sec);
}

export function newMidiClip(startBeat, lengthBeats, notes = []) {
  return { id: uid('clip'), name: 'MIDI 片段', startBeat, lengthBeats, notes };
}

// 舊版（version 1）專案沒有 MIDI 欄位，補齊即可
export function migrateProject(p) {
  if (!Array.isArray(p.buses)) p.buses = defaultBuses();
  for (const t of p.tracks) {
    if (t.kind === 'midi' && !t.instrument) t.instrument = 'piano';
    if (typeof t.transpose !== 'number') t.transpose = 0;
    if (!Array.isArray(t.inserts)) t.inserts = [];
    if (!Array.isArray(t.sends)) t.sends = [-60, -60];
    while (t.sends.length < p.buses.length) t.sends.push(-60);
    if (!t.autoMode) t.autoMode = 'read';
    if (t.parentId === undefined) t.parentId = null;
    if (t.outBus === undefined) t.outBus = null;
    if (typeof t.mpe !== 'boolean') t.mpe = false;
    if (typeof t.bendRange !== 'number') t.bendRange = 2;
    if (t.midiOutId === undefined) t.midiOutId = null;
    if (typeof t.midiOutCh !== 'number') t.midiOutCh = 0;
    if (typeof t.isVCA !== 'boolean') t.isVCA = t.kind === 'folder';
    if (t.kind === 'midi' && t.instrument === 'sampler' && !t.sampler) {
      t.sampler = { preset: 'kalimba', zones: [{ id: 'zone_default', preset: 'kalimba', root: 60, low: 0, high: 127, gainDb: 0, pan: 0, tuneCents: 0, loop: false, name: '卡林巴 Kalimba' }], attack: 0.003, release: 0.08 };
    }
  }
  // 清理指向不存在資料夾／Bus 的參照
  const folderIds = new Set(p.tracks.filter(t => t.kind === 'folder').map(t => t.id));
  for (const t of p.tracks) {
    if (t.parentId && !folderIds.has(t.parentId)) t.parentId = null;
    if (t.outBus != null && (!Number.isInteger(t.outBus) || t.outBus < 0 || t.outBus >= p.buses.length)) t.outBus = null;
  }
  if (!Array.isArray(p.masterInserts)) p.masterInserts = [];
  if (!p.mastering) p.mastering = defaultMastering();
  for (const t of p.tracks) if (!t.auto) t.auto = {};
  if (!Array.isArray(p.chords)) p.chords = [];
  if (typeof p.chordView !== 'number') p.chordView = 0;
  if (typeof p.showChords !== 'boolean') p.showChords = false;
  if (!Array.isArray(p.sections)) p.sections = [];
  if (typeof p.showSections !== 'boolean') p.showSections = false;
  if (!p.video) p.video = { w: 1280, h: 720, fps: 30, bg: '#000000' };
  if (!Array.isArray(p.mixSnapshots)) p.mixSnapshots = [];
  if (!p.abCompare) p.abCompare = null;
  if (p.tuning === undefined) p.tuning = null;
  if (!Array.isArray(p.tempoMap) || !p.tempoMap.length) p.tempoMap = [{ beat: 0, bpm: p.bpm || 120 }];
  else { p.tempoMap = tempoMapOf(p); p.bpm = p.tempoMap[0].bpm; }
  p.version = 7;
  return p;
}
