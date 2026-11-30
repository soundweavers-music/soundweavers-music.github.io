"""織音AI線上編曲製作 — MCP server（stdio）。

讓 Claude 直接產出 .zyproj 專案檔，拖進 https://.../tools/daw/ 就開得起來。

    claude mcp add zhiyin-daw -- python -m zhiyin_daw_mcp.server
"""
from __future__ import annotations

import json
import os
import pathlib
import time

try:                                             # mcp 2.x
    from mcp.server.mcpserver import MCPServer as _Server
except ImportError:                              # mcp 1.x（舊版叫 FastMCP）
    from mcp.server.fastmcp import FastMCP as _Server

from .zyproj import (COLORS, QUALITIES, SECTION_IDS, Song, chord_name, midi_of,
                     note_pc, parse_chord)

mcp = _Server(
    "zhiyin-daw",
    instructions=(
        "產生「織音AI線上編曲製作」的 .zyproj 專案檔。典型流程：\n"
        "1. list_reference() 看有哪些編曲型態（styleId）、段落 id、音色 id\n"
        "2. new_song(name, bpm, sig, key) 開歌\n"
        "3. set_sections([...]) 排段落、set_chords([...]) 寫和弦（位置用第幾小節）\n"
        "4. add_melody([...]) 寫主旋律 MIDI（可省略，只給和弦也能編）\n"
        "5. arrange(style) 指定編曲型態 → DAW 一開啟就自己配好鼓、貝斯、鋼琴、吉他、弦樂\n"
        "6. export() 輸出到 Downloads，使用者拖進 DAW 開啟\n"
        "和弦一律用符號（'C'、'Am'、'G7'、'Fmaj7'、'Dm7'、'Bsus4'），位置用 1 起算的小節。"
    ),
)

# ---------------------------------------------------------------------------
# 編曲型態（daw-studio/js/arranger-styles.js 的 STYLES）
# ---------------------------------------------------------------------------
STYLES = {
    "cballad":  {"name": "華語抒情（8 分鋼琴）", "bpm": 72,  "sig": 4},
    "cpop":     {"name": "華語流行（中板 8 Beat）", "bpm": 92, "sig": 4},
    "folk":     {"name": "校園民謠（木吉他）", "bpm": 96,  "sig": 4},
    "rock":     {"name": "流行搖滾（8 Beat Rock）", "bpm": 120, "sig": 4},
    "rnb":      {"name": "R&B／靈魂樂（Soul）", "bpm": 88,  "sig": 4},
    "waltz":    {"name": "6/8 抒情（搖擺慢歌）", "bpm": 108, "sig": 6},
    "slowrock": {"name": "慢搖滾（Slow Rock）", "bpm": 76,  "sig": 4},
    "citypop":  {"name": "City Pop（城市流行）", "bpm": 104, "sig": 4},
    "funk":     {"name": "Funk／Disco", "bpm": 112, "sig": 4},
    "bossa":    {"name": "Bossa Nova", "bpm": 96,  "sig": 4},
    "swing":    {"name": "爵士搖擺（Swing）", "bpm": 132, "sig": 4},
    "pop16":    {"name": "華語流行（16 Beat）", "bpm": 100, "sig": 4},
    "ballad16": {"name": "抒情（16 Beat 鋼琴）", "bpm": 68,  "sig": 4},
    "guofeng":  {"name": "中國風（古箏・二胡・笛）", "bpm": 84, "sig": 4},
    "acoustic": {"name": "清新民謠（鈴鼓）", "bpm": 92,  "sig": 4},
}

# 音色（daw-studio/js/synth.js 的 PRESETS id）
INSTRUMENTS = {
    "piano": "平台鋼琴", "epiano": "電鋼琴", "organ": "管風琴",
    "strings": "弦樂合奏", "pizz": "弦樂撥奏",
    "pad": "溫暖 Pad", "lead": "方波 Lead", "pluck": "合成撥弦",
    "aguitar": "木吉他（指彈）", "aguitarStrum": "木吉他（刷弦）",
    "aguitarMute": "木吉他（悶音）", "nguitar": "古典吉他", "eguitar": "清音電吉他",
    "dguitar": "破音吉他", "bass": "合成貝斯", "fbass": "指彈電貝斯",
    "bells": "鐘琴", "marimba": "木琴", "drums": "鼓組（GM 鼓位）",
}

SONG = Song()
OUT_DIR = pathlib.Path(os.environ.get("ZHIYIN_DAW_OUT") or (pathlib.Path.home() / "Downloads"))


def _json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=1)


def _err(msg: str) -> str:
    return _json({"error": msg})


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------
@mcp.tool()
def list_reference() -> str:
    """列出可用的編曲型態、段落 id、音色、和弦性質。開始編曲前先看這個。"""
    return _json({
        "styles": {k: f"{v['name']}（{v['bpm']} BPM・{v['sig']}/4）" for k, v in STYLES.items()},
        "sections": SECTION_IDS,
        "instruments": INSTRUMENTS,
        "chord_qualities": QUALITIES,
        "notes": "和弦寫成 'C'、'Am'、'G7'、'Fmaj7'、'Dm7'、'Bsus4'；位置用 1 起算的小節。",
    })


@mcp.tool()
def new_song(name: str, bpm: float = 120, sig: int = 4, key: str = "", minor: bool = False) -> str:
    """開一首新歌（會蓋掉目前的內容）。

    Args:
        name: 專案名稱（會出現在 DAW 的標題列與檔名）
        bpm: 速度
        sig: 每小節幾拍（4 或 6；6/8 的華爾滋請用 6）
        key: 調名，例如 "C"、"G"、"Bb"（可省略）
        minor: key 是否為小調
    """
    global SONG
    SONG = Song(name=name or "AI 編曲", bpm=float(bpm), sig_num=int(sig), sig_den=4 if int(sig) != 6 else 8)
    if key:
        SONG.chord_key = {"key": note_pc(key), "minor": bool(minor)}
    return _json({"ok": True, "name": SONG.name, "bpm": SONG.bpm, "sig": f"{sig}/4",
                  "key": key or None, "beats_per_bar": SONG.beats_per_bar})


@mcp.tool()
def set_sections(sections: list[dict]) -> str:
    """排段落（主歌、副歌…）。智慧編曲會照段落決定要不要進鼓、上不上弦樂。

    每筆：{"bar": 1, "bars": 8, "sec": "intro"}
    sec 用 list_reference() 的 id：intro / verse1 / verse2 / pre / chorus1 / chorus2 / bridge / break / ending
    """
    try:
        out = SONG.set_sections(sections)
    except Exception as e:
        return _err(str(e))
    return _json({"ok": True, "sections": [{"bar": round(s["t"] / SONG.beats_per_bar) + 1,
                                            "bars": round(s["d"] / SONG.beats_per_bar),
                                            "sec": s["sec"]} for s in out]})


@mcp.tool()
def set_chords(chords: list[dict]) -> str:
    """寫和弦軌。每筆：{"bar": 3, "beats": 4, "chord": "Am"}（beats 可省略，會鋪到下一個和弦）。

    也可以 {"bar": 3, "beats": 2, "root": "A", "q": "min"}。
    """
    try:
        out = SONG.set_chords(chords)
    except Exception as e:
        return _err(str(e))
    ppb = SONG.beats_per_bar
    return _json({"ok": True, "count": len(out),
                  "chords": [{"bar": round(c["t"] / ppb) + 1,
                              "beats": c["d"],
                              "name": chord_name(c["root"], c["q"])} for c in out]})


@mcp.tool()
def add_melody(notes: list[dict], track_name: str = "主旋律",
               instrument: str = "piano", volume_db: float = -6) -> str:
    """加一條 MIDI 旋律軌（智慧編曲的「主旋律」聲部會直接複製這條軌）。

    每個音符：{"bar": 1, "beat": 1, "pitch": "A4", "dur": 1, "vel": 90}
      pitch 可以用音名（"A4"、"C#5"）或 MIDI 數字（69）
      dur 是長度（拍）；beat 從 1 起算，可以有小數（2.5）
    """
    n_ok = 0
    try:
        track = SONG.add_midi_track(track_name, instrument=instrument, volume_db=volume_db)
        parsed = []
        for n in notes:
            bar = int(n.get("bar", 1))
            beat = float(n.get("beat", 1))
            p = midi_of(n["pitch"] if "pitch" in n else n.get("p", 60))
            d = float(n.get("dur", n.get("d", 1)))
            v = int(n.get("vel", n.get("v", 90)))
            parsed.append({"p": p, "t": round(SONG.beats(bar, beat), 4),
                           "d": max(0.0625, d), "v": max(1, min(127, v))})
        n_ok = SONG.add_notes(track, sorted(parsed, key=lambda x: x["t"]))
    except Exception as e:
        if SONG.tracks and SONG.tracks[-1].get("name") == track_name and not SONG.tracks[-1]["clips"]:
            SONG.tracks.pop()
        return _err(str(e))
    return _json({"ok": True, "track": track_name, "notes": n_ok,
                  "length_beats": SONG.length_beats()})


@mcp.tool()
def arrange(style: str = "cpop", variation: float = 0.5, seed: int = 7,
            parts: dict | None = None) -> str:
    """指定編曲型態。DAW 開啟專案時會自己把鼓、貝斯、鋼琴、吉他、弦樂等聲部編好。

    Args:
        style: list_reference() 的 styleId，例如 "cballad"、"cpop"、"folk"
        variation: 0–1，越大越花
        seed: 換一個數字就是換一種變化
        parts: 要哪些聲部，例如 {"drums": true, "strings": false}（可省略＝全部）
    """
    if style not in STYLES:
        return _err(f"不認得的編曲型態 {style!r}，可用：{', '.join(STYLES)}")
    SONG.set_arrange(style, variation=variation, seed=seed, parts=parts,
                     style_name=STYLES[style]["name"])
    if not SONG.chords:
        return _err("還沒有和弦軌，先 set_chords()，不然 DAW 開啟時沒有東西可以編")
    return _json({"ok": True, "style": STYLES[style]["name"],
                  "parts": SONG.arrange["parts"], "variation": variation, "seed": seed})


@mcp.tool()
def status() -> str:
    """看目前這首歌的狀態（速度、段落、和弦、軌道），輸出前確認一下。"""
    ppb = SONG.beats_per_bar
    return _json({
        "name": SONG.name, "bpm": SONG.bpm, "sig": f"{SONG.sig_num}/{SONG.sig_den}",
        "bars": round(SONG.length_beats() / ppb, 2),
        "key": SONG.chord_key,
        "sections": [{"bar": round(s["t"] / ppb) + 1, "bars": round(s["d"] / ppb), "sec": s["sec"]}
                     for s in SONG.sections],
        "chords": [{"bar": round(c["t"] / ppb) + 1, "beats": c["d"],
                    "chord": chord_name(c["root"], c["q"])} for c in SONG.chords],
        "tracks": [{"name": t["name"], "instrument": t.get("instrument"),
                    "notes": sum(len(c.get("notes", [])) for c in t.get("clips", []))}
                   for t in SONG.tracks],
        "arrange": SONG.arrange,
        "will_generate_accompaniment": bool(SONG.arrange and SONG.chords),
    })


@mcp.tool()
def export(filename: str = "") -> str:
    """輸出 .zyproj。預設寫到 ~/Downloads，回傳完整路徑，使用者拖進 DAW 開啟即可。"""
    if not SONG.chords and not SONG.tracks:
        return _err("這首歌是空的，至少要有和弦或旋律")
    name = filename.strip() or SONG.name or "AI 編曲"
    if name.endswith(".zyproj"):
        name = name[: -len(".zyproj")]
    safe = "".join(ch for ch in name if ch not in '\\/:*?"<>|').strip() or "AI 編曲"
    path = OUT_DIR / f"{safe}.zyproj"
    if path.exists():
        stamp = time.strftime("%H%M%S")
        path = OUT_DIR / f"{safe}_{stamp}.zyproj"
    try:
        SONG.write(path)
    except Exception as e:
        return _err(f"寫檔失敗：{e}")
    return _json({
        "ok": True,
        "path": str(path),
        "size_bytes": path.stat().st_size,
        "how_to_open": "打開「織音AI線上編曲製作」→ 檔案 → 開啟專案（或 Ctrl+O）→ 選這個檔",
        "bars": round(SONG.length_beats() / SONG.beats_per_bar, 2),
        "will_generate_accompaniment": bool(SONG.arrange and SONG.chords),
    })


def main() -> None:
    mcp.run()          # stdio


if __name__ == "__main__":
    main()
