"""產生「織音AI線上編曲製作」的 .zyproj 專案檔。

.zyproj 就是一個 zip（ZIP_STORED），裡面只有一個 project.json；
音訊素材是音檔時才需要 audio/<bufferId>.wav，純 MIDI 專案完全不需要音檔。

格式來源：chord-detection/index.html 的 exportToDaw()（線上跑很久了）
        daw-studio/js/state.js 的 newProject()（欄位預設值）
        daw-studio/js/project-io.js 的 applyEmbeddedArrangement()（project.arrange 會自動編曲）
"""
from __future__ import annotations

import io
import json
import re
import zipfile
from dataclasses import dataclass, field

APP_ID = "zhiyin-daw"
PROJECT_VERSION = 5
EXT = ".zyproj"

# ---------------------------------------------------------------------------
# 音名 / 和弦性質
# ---------------------------------------------------------------------------
ROOTS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"]

# 九種和弦性質（daw-studio/js/chords.js 的 QUALITIES，id 必須完全一致）
QUALITIES = {
    "maj": "大三",
    "min": "小三",
    "7": "屬七",
    "maj7": "大七",
    "m7": "小七",
    "dim": "減三",
    "aug": "增三",
    "sus2": "掛二",
    "sus4": "掛四",
}

_NOTE_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_ACCIDENTAL = {"#": 1, "♯": 1, "b": -1, "♭": -1}

_NOTE_RE = re.compile(r"^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(-?\d+)?\s*$")


def note_pc(name: str) -> int:
    """音名 → 0–11 的音級（C = 0）。認得 C、F#、B♭、C♯ 等寫法。"""
    m = _NOTE_RE.match(name)
    if not m:
        raise ValueError(f"看不懂的音名：{name!r}（用 C、C#、Eb、F♯ 這種寫法）")
    pc = _NOTE_PC[m.group(1).upper()] + _ACCIDENTAL.get(m.group(2), 0)
    return pc % 12


def midi_of(name_or_number) -> int:
    """音名（A4）或數字（69）→ MIDI 音高。數字原樣回傳。"""
    if isinstance(name_or_number, (int, float)):
        return int(round(name_or_number))
    m = _NOTE_RE.match(str(name_or_number))
    if not m:
        raise ValueError(f"看不懂的音高：{name_or_number!r}（用 A4、C5、69 這種寫法）")
    octave = int(m.group(3)) if m.group(3) else 4
    return (octave + 1) * 12 + note_pc(name_or_number)


def parse_chord(symbol: str) -> tuple[int, str]:
    """和弦符號 → (根音 0–11, 性質 id)。例如 'Am' → (9, 'min')、'G7' → (7, '7')。"""
    s = symbol.strip()
    m = re.match(r"^([A-Ga-g][#♯b♭]?)(.*)$", s)
    if not m:
        raise ValueError(f"看不懂的和弦：{symbol!r}")
    root = note_pc(m.group(1))
    rest = m.group(2).replace(" ", "")
    low = rest.lower()
    if rest == "" or low in ("maj", "major", "M".lower()):
        q = "maj"
    elif rest in ("M7", "Δ7", "△7") or low in ("maj7", "ma7"):
        q = "maj7"
    elif low in ("m", "min", "minor", "mi", "-"):
        q = "min"
    elif low in ("m7", "min7", "mi7", "-7"):
        q = "m7"
    elif low in ("7", "dom7"):
        q = "7"
    elif low in ("dim", "o", "°", "m7b5"):
        q = "dim"
    elif low in ("aug", "+", "+5"):
        q = "aug"
    elif low in ("sus2",):
        q = "sus2"
    elif low in ("sus4", "sus"):
        q = "sus4"
    else:
        raise ValueError(f"看不懂的和弦性質：{symbol!r}（可用 maj/min/7/maj7/m7/dim/aug/sus2/sus4）")
    return root, q


def chord_name(root: int, q: str) -> str:
    suf = {"maj": "", "min": "m", "7": "7", "maj7": "maj7", "m7": "m7",
           "dim": "dim", "aug": "aug", "sus2": "sus2", "sus4": "sus4"}[q]
    return ROOTS[root % 12] + suf


# ---------------------------------------------------------------------------
# 軌道顏色（daw-studio/js/util.js 的 TRACK_COLORS 取幾個）
# ---------------------------------------------------------------------------
COLORS = ["#4f9dff", "#9bd35a", "#f5b83d", "#ff8a5c", "#b58bff", "#35c9a5",
          "#ffd36b", "#ff6f7d", "#8b95a8", "#5ad1e6", "#e699ff", "#c8d44a"]

SECTION_IDS = ["intro", "verse1", "verse2", "pre", "chorus1", "chorus2",
               "bridge", "break", "ending"]


# ---------------------------------------------------------------------------
# 專案
# ---------------------------------------------------------------------------
@dataclass
class Song:
    """一份進行中的編曲。位置一律用「拍」，樂手習慣的「第幾小節第幾拍」由工具換算。"""

    name: str = "AI 編曲"
    bpm: float = 120
    sig_num: int = 4
    sig_den: int = 4
    tracks: list = field(default_factory=list)
    chords: list = field(default_factory=list)      # [{t, d, root, q}]（拍）
    sections: list = field(default_factory=list)    # [{t, d, sec}]（拍）
    chord_key: dict | None = None
    arrange: dict | None = None
    _n: int = 0

    # --- 基本換算 ---
    @property
    def beats_per_bar(self) -> float:
        return float(self.sig_num)

    def beats(self, bar: int, beat: float = 1) -> float:
        """第 bar 小節（1 起算）第 beat 拍（1 起算）→ 從頭開始數的拍數。"""
        return (int(bar) - 1) * self.beats_per_bar + (float(beat) - 1)

    def _uid(self, prefix: str) -> str:
        self._n += 1
        return f"{prefix}_mcp{self._n}"

    # --- 軌道 ---
    def add_midi_track(self, name: str, instrument: str = "piano",
                       volume_db: float = -6.0, color: str | None = None) -> dict:
        t = {
            "id": self._uid("trk"),
            "kind": "midi",
            "name": name,
            "color": color or COLORS[len(self.tracks) % len(COLORS)],
            "volumeDb": float(volume_db),
            "pan": 0,
            "mute": False,
            "solo": False,
            "arm": False,
            "monitor": False,
            "inserts": [],
            "sends": [-60, -60],
            "auto": {},
            "transpose": 0,
            "instrument": instrument,
            "clips": [],
        }
        self.tracks.append(t)
        return t

    def add_notes(self, track: dict, notes: list) -> int:
        """把音符塞進這條軌（一個片段到底）。notes 內 {p, t, d, v}，t/d 是拍。"""
        if not notes:
            return 0
        end = max(n["t"] + n["d"] for n in notes)
        clip = track["clips"][0] if track["clips"] else None
        if clip is None:
            clip = {"id": self._uid("clip"), "name": track["name"],
                    "startBeat": 0, "lengthBeats": 0, "notes": []}
            track["clips"].append(clip)
        clip["notes"].extend(notes)
        clip["lengthBeats"] = max(clip["lengthBeats"], end)
        return len(notes)

    # --- 和弦軌 ---
    def set_chords(self, entries: list) -> list:
        """entries: [{bar, beat?, chord | root+q, beats?}] → 換算成拍並鋪滿。"""
        out = []
        for e in entries:
            if not isinstance(e, dict):
                raise ValueError("每個和弦要是一個物件：{bar, chord}")
            bar = int(e.get("bar", 1))
            beat = float(e.get("beat", 1))
            t = self.beats(bar, beat)
            if "chord" in e and e["chord"]:
                root, q = parse_chord(str(e["chord"]))
            elif "root" in e:
                r = e["root"]
                root = note_pc(r) if isinstance(r, str) else int(r) % 12
                q = str(e.get("q", e.get("quality", "maj")))
                if q not in QUALITIES:
                    raise ValueError(f"不認得的和弦性質：{q!r}")
            else:
                raise ValueError("每個和弦要給 chord（例如 'Am'）或 root + q")
            d = e.get("beats")
            out.append({"t": round(t, 4),
                        "d": round(float(d), 4) if d is not None else None,
                        "root": root, "q": q})
        out.sort(key=lambda c: c["t"])
        # 沒寫長度的，鋪到下一個和弦為止；最後一個鋪一個小節
        for i, c in enumerate(out):
            if c["d"] is None:
                nxt = out[i + 1]["t"] if i + 1 < len(out) else c["t"] + self.beats_per_bar
                c["d"] = round(max(0.25, nxt - c["t"]), 4)
        self.chords = out
        return out

    # --- 段落軌 ---
    def set_sections(self, entries: list) -> list:
        out = []
        for e in entries:
            sec = str(e.get("sec") or e.get("section") or "").strip()
            if sec not in SECTION_IDS:
                raise ValueError(f"不認得的段落：{sec!r}（可用 {', '.join(SECTION_IDS)}）")
            bar = int(e.get("bar", 1))
            bars = float(e.get("bars", e.get("d", 4)))
            out.append({"t": round(self.beats(bar), 4),
                        "d": round(bars * self.beats_per_bar, 4),
                        "sec": sec})
        out.sort(key=lambda s: s["t"])
        self.sections = out
        return out

    # --- 智慧編曲 ---
    def set_arrange(self, style_id: str, variation: float = 0.5, seed: int = 7,
                    parts: dict | None = None, level: float = 0.8,
                    style_name: str = "") -> dict:
        all_parts = {"drums": True, "bass": True, "keys": True, "guitar": True,
                     "strings": True, "arp": True, "lead": True}
        if parts:
            all_parts.update({k: bool(v) for k, v in parts.items() if k in all_parts})
        self.arrange = {
            "styleId": style_id,
            "styleName": style_name,
            "parts": all_parts,
            "variation": float(variation),
            "level": float(level),
            "seed": int(seed),
        }
        return self.arrange

    # --- 輸出 ---
    def to_project(self) -> dict:
        return {
            "app": APP_ID,
            "version": PROJECT_VERSION,
            "name": self.name,
            "bpm": float(self.bpm),
            "sigNum": int(self.sig_num),
            "sigDen": int(self.sig_den),
            "masterDb": 0,
            "loop": {"on": False, "start": 0, "end": min(8 * self.beats_per_bar, self.length_beats())},
            "metronome": False,
            "countIn": False,
            "snap": True,
            "chords": self.chords,
            "chordKey": self.chord_key,
            "chordView": 0,
            "showChords": bool(self.chords),
            "sections": self.sections,
            "showSections": bool(self.sections),
            "tracks": self.tracks,
            "audio": {},          # 純 MIDI 專案不需要音檔
            "video": {},
            "arrange": self.arrange,
        }

    def length_beats(self) -> float:
        ends = [c["t"] + c["d"] for c in self.chords]
        ends += [s["t"] + s["d"] for s in self.sections]
        for t in self.tracks:
            for c in t.get("clips", []):
                ends.append(c.get("startBeat", 0) + c.get("lengthBeats", 0))
        return round(max(ends) if ends else self.beats_per_bar, 4)

    def to_bytes(self) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
            z.writestr("project.json",
                       json.dumps(self.to_project(), ensure_ascii=False, indent=1))
        return buf.getvalue()

    def write(self, path) -> "object":
        import pathlib
        p = pathlib.Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(self.to_bytes())
        return p
