"""測試用的示範曲。test_build.py 與 check_daw.py 共用，確保驗的是同一份資料。

三個情境蓋到不同分支：
  ballad      4/4 大調、有旋律、有 arrange → DAW 開檔時要自動編出伴奏
  waltz       6/8 小調、沒有旋律、有 arrange → 只有和弦也要編得出來
  melody_only 沒有任何和弦與 arrange → 只是把 MIDI 開進來，不該長出伴奏
"""
from __future__ import annotations

from . import server as S

SECTIONS = [
    {"bar": 1, "bars": 4, "sec": "intro"},
    {"bar": 5, "bars": 8, "sec": "verse1"},
    {"bar": 13, "bars": 4, "sec": "pre"},
    {"bar": 17, "bars": 8, "sec": "chorus1"},
    {"bar": 25, "bars": 8, "sec": "chorus2"},
    {"bar": 33, "bars": 4, "sec": "ending"},
]

PROGRESSION = ["C", "G", "Am", "Em", "F", "C", "Dm7", "G7"]
SCALE = [60, 62, 64, 65, 67, 69, 71, 72]


def build(name: str = "測試情歌", bpm: float = 92) -> S.Song:
    """4/4、C 大調、36 小節、64 個旋律音、掛 cballad 編曲。"""
    S.new_song(name, bpm=bpm, sig=4, key="C")
    S.set_sections(SECTIONS)
    S.set_chords([{"bar": 1 + i * 2, "beats": 8, "chord": ch}
                  for i, ch in enumerate(PROGRESSION * 2)])
    S.add_melody([{"bar": 1 + i // 4, "beat": 1 + (i % 4), "pitch": SCALE[i % 8],
                   "dur": 0.9, "vel": 88} for i in range(64)], track_name="主旋律")
    S.arrange("cballad", variation=0.4, seed=11)
    return S.SONG


def build_waltz(name: str = "華爾滋測試", bpm: float = 108) -> S.Song:
    """6/8、A 小調、每小節 6 拍、沒有旋律，只靠和弦與段落編曲。"""
    S.new_song(name, bpm=bpm, sig=6, key="A", minor=True)
    S.set_sections([
        {"bar": 1, "bars": 4, "sec": "intro"},
        {"bar": 5, "bars": 8, "sec": "verse1"},
        {"bar": 13, "bars": 8, "sec": "chorus1"},
        {"bar": 21, "bars": 4, "sec": "ending"},
    ])
    prog = ["Am", "Am", "Dm", "E7", "F", "C", "Dm7", "E7"]
    S.set_chords([{"bar": 1 + i, "beats": 6, "chord": ch} for i, ch in enumerate(prog * 3)])
    S.arrange("waltz", variation=0.6, seed=3)
    return S.SONG


def build_melody_only(name: str = "只有旋律", bpm: float = 120) -> S.Song:
    """沒有和弦、沒有段落、沒有 arrange —— 開檔不該冒出任何伴奏。"""
    S.new_song(name, bpm=bpm, sig=4, key="G")
    S.add_melody([{"bar": 1 + i // 4, "beat": 1 + (i % 4), "pitch": 67 + (i % 5),
                   "dur": 1, "vel": 100} for i in range(32)], track_name="主旋律",
                 instrument="epiano")
    return S.SONG


CASES = [
    # 檔名, 產生函式, 期望值（頁面照這個驗）
    ("ballad", build, {"name": "測試情歌", "bpm": 92, "chords": 16, "sections": 6,
                       "melodyNotes": 64, "accTracks": 5, "minTracks": 8}),
    ("waltz", build_waltz, {"name": "華爾滋測試", "bpm": 108, "chords": 24, "sections": 4,
                            "melodyNotes": 0, "accTracks": 3, "minTracks": 5}),
    ("melody_only", build_melody_only, {"name": "只有旋律", "bpm": 120, "chords": 0,
                                        "sections": 0, "melodyNotes": 32, "accTracks": 0,
                                        "minTracks": 1}),
]
