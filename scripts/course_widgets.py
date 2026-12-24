#!/usr/bin/env python3
"""每一章都配一個互動小工具（assets/courses/cw.js）。

手寫在教材裡的（data-cw）優先保留；沒有的話，這裡依「課程＋章節主題」挑一個，
在**建置時**接到章節 HTML 的後面。不修改 Markdown 原稿，所以 231 章不必手動編輯。

用法（建置腳本呼叫）：
    import course_widgets as cw
    html_body = cw.inject(html_body, "guitar", num, title, lang="zh")
"""
from __future__ import annotations

import json

# 各課程預設工具（循環使用）與專屬參數
COURSE_DEFAULT = {
    "theory": ["keys", "interval", "rhythm", "scale", "chord", "circle"],
    "vocal": ["pitch", "formant", "breath", "vibrato"],
    "digitalmusic": ["eq", "comp", "reverb", "delay", "harmonics"],
    "songwriting": ["chord", "scale", "circle", "rhythm"],
    "dawcourse": ["rhythm", "keys", "harmonics"],
    "guitar": ["fretboard"],
    "ukulele": ["fretboard"],
    "mandolin": ["fretboard"],
}

TUNING = {
    "guitar": [64, 59, 55, 50, 45, 40],
    "ukulele": [69, 64, 60, 67],
    "mandolin": [76, 69, 62, 55],     # E5 A4 D4 G3（成對弦取上面那一條）
}

# 由章節標題選工具：越前面越優先
TITLE_RULES = [
    ("fretboard", ("指板", "調音", "按弦", "刷弦", "六線", "fretboard", "tuning", "strum")),
    # 後製／聲學模擬器：先比對專有名詞，才輪到通用的「頻率」之類
    ("timbre", ("音色", "timbre", "tone color", "音色的配方")),
    ("eq", ("等化", "均衡", "遮蔽", "tone shaping", "eq:", "equalizer", "equalization")),
    ("comp", ("壓縮", "動態控制", "限幅", "limiter", "響度", "loudness", "compressor", "compression")),
    ("reverb", ("殘響", "reverb", "空間營造", "ambient")),
    ("alias", ("取樣率", "取樣", "sampling", "sample rate", "nyquist")),
    ("bit", ("位元深度", "bit depth", "dither")),
    ("latency", ("緩衝", "buffer", "延遲消除", "監聽延遲", "latency")),
    ("delay", ("延遲", "delay", "回音", "echo", "立體聲寬度", "調變效果", "chorus")),
    ("sat", ("飽和", "失真", "saturation", "distortion", "gain staging", "諧波注入")),
    ("pan", ("聲像", "panning", " pan ", "stereo", "立體", "三維")),
    ("vibrato", ("顫音", "vibrato", "轉音")),
    ("formant", ("共鳴腔", "胸腔", "鼻腔", "頭腔", "咽喉", "軟顎", "共振", "共鳴", "resonance")),
    ("breath", ("呼吸", "氣息", "丹田", "支撐", "漏氣", "聲帶閉合")),
    ("pitch", ("音準", "發聲", "音域", "真音", "假音",
               "pitch", "resonance", "breath", "support", "range")),
    ("circle", ("調號", "五度圈", "轉調", "移調", "key signature", "circle of fifths", "transpose")),
    ("scale", ("音階", "調式", "五聲", "scale", "mode")),
    ("chord", ("和弦", "和聲", "進行", "終止", "chord", "harmony", "cadence")),
    ("rhythm", ("節奏", "拍", "速度", "律動", "節拍", "rhythm", "beat", "tempo", "groove")),
    ("interval", ("音程", "音高", "距離", "interval")),
    ("harmonics", ("音色", "泛音", "頻率", "共鳴", "timbre", "overtone", "harmonic")),
]

INTRO = {
    "zh": "\n<p><strong>動手試試看</strong>（點下去會在瀏覽器裡發聲，不用安裝任何東西）：</p>\n",
    "en": "\n<p><strong>Try it</strong> — click and it plays right in the browser; nothing to install:</p>\n",
}

PARAMS = {
    "keys": {"labels": "note", "lo": 60, "n": 15},
    "interval": {"pool": [2, 3, 4, 5, 7, 9, 12], "root": 60},
    "chord": {"root": 60, "kinds": ["major", "minor", "dim", "aug"]},
    "scale": {"root": 60, "modes": ["major", "minor"]},
    "circle": {},
    "rhythm": {"bpm": 80, "beats": 8},
    "pitch": {"notes": [57, 60, 62, 64, 65, 67], "tol": 25},
    "harmonics": {"base": 110, "n": 8},
    "eq": {}, "comp": {}, "reverb": {}, "delay": {}, "alias": {}, "bit": {}, "timbre": {},
    "sat": {}, "latency": {}, "pan": {}, "formant": {}, "breath": {}, "vibrato": {},
}


# 彈撥樂器課：只給「在琴上做得到」或「跟樂器無關」的工具。把吉他的和弦章
# 換成鋼琴鍵盤會讓人以為點錯課，所以和弦／音階／音程一律回到指板。
PLUCK_OK = {"fretboard", "rhythm", "circle"}
# 只有人聲課會出現的模擬器
VOCAL_ONLY = {"pitch", "formant", "breath", "vibrato"}


CHAPTER_OVERRIDE = {
    ("mandolin", 1): "circle",      # 五度調弦：用五度圈看調弦關係
    ("mandolin", 6): "rhythm",      # 顫音與樂句：用節奏器練穩定重複
    ("songwriting", 3): "scale",    # 旋律與四個音：音階工具取代誤配的五度圈
    # 依章節主題重新對齊；None = 這一章沒有真正相關的互動工具，就不硬塞。
    ("vocal", 14): "breath", ("vocal", 22): "breath", ("vocal", 24): "pitch",
    ("vocal", 25): None, ("vocal", 31): "formant", ("vocal", 33): "formant",
    ("vocal", 38): "breath", ("vocal", 41): None, ("vocal", 42): None,
    ("vocal", 43): None, ("vocal", 44): None, ("vocal", 45): None,
    ("vocal", 46): None, ("vocal", 49): None,
    ("digitalmusic", 1): None, ("digitalmusic", 2): "eq", ("digitalmusic", 4): "eq",
    ("digitalmusic", 5): "pan", ("digitalmusic", 6): "comp", ("digitalmusic", 8): "pan",
    ("digitalmusic", 9): None, ("digitalmusic", 11): None, ("digitalmusic", 13): "pan",
    ("digitalmusic", 23): "eq", ("digitalmusic", 24): "comp", ("digitalmusic", 26): "pan",
    ("digitalmusic", 29): "eq",
    ("theory", 6): "keys", ("theory", 8): "keys", ("theory", 9): "keys",
    ("theory", 11): "rhythm", ("theory", 21): "scale", ("theory", 30): None,
    ("theory", 31): None, ("theory", 32): None, ("theory", 33): None,
    ("theory", 34): None, ("theory", 35): None, ("theory", 36): None,
    ("theory", 37): "keys", ("theory", 38): None,
    ("songwriting", 1): None, ("songwriting", 2): None, ("songwriting", 6): None,
    ("mandolin", 3): None, ("mandolin", 4): None, ("mandolin", 5): None,
    ("mandolin", 7): None, ("mandolin", 8): None, ("mandolin", 9): None,
    ("mandolin", 10): None, ("mandolin", 11): None, ("mandolin", 12): None,
    ("mandolin", 13): None, ("mandolin", 14): None, ("mandolin", 15): None,
    ("mandolin", 16): None, ("mandolin", 17): None, ("mandolin", 18): None,
    ("mandolin", 19): None, ("mandolin", 20): None, ("mandolin", 21): None,
    ("mandolin", 22): "fretboard", ("mandolin", 23): "fretboard", ("mandolin", 24): "circle",
    ("mandolin", 25): "fretboard", ("mandolin", 26): "fretboard", ("mandolin", 27): "rhythm",
    ("mandolin", 28): "rhythm", ("mandolin", 29): "fretboard", ("mandolin", 30): "fretboard",
    ("mandolin", 31): "fretboard", ("mandolin", 32): "fretboard", ("mandolin", 33): "fretboard",
    ("mandolin", 34): "fretboard", ("mandolin", 35): "fretboard", ("mandolin", 36): "rhythm",
    ("mandolin", 37): None, ("mandolin", 38): None, ("mandolin", 39): None,
    ("mandolin", 40): None, ("mandolin", 41): None, ("mandolin", 42): None,
    ("mandolin", 43): None, ("mandolin", 44): None, ("mandolin", 45): None,
    ("dawcourse", 1): None, ("dawcourse", 2): None, ("dawcourse", 3): None,
    ("dawcourse", 4): None, ("dawcourse", 5): "alias", ("dawcourse", 6): "rhythm",
    ("dawcourse", 7): "latency", ("dawcourse", 8): "latency", ("dawcourse", 9): "rhythm",
    ("dawcourse", 10): "keys", ("dawcourse", 11): "rhythm", ("dawcourse", 12): "timbre",
    ("dawcourse", 13): "harmonics", ("dawcourse", 14): "keys", ("dawcourse", 15): "chord",
    ("dawcourse", 16): "rhythm", ("dawcourse", 17): "chord", ("dawcourse", 18): "chord",
    ("dawcourse", 19): "timbre", ("dawcourse", 20): "chord", ("dawcourse", 21): "chord",
    ("dawcourse", 22): "eq", ("dawcourse", 23): "eq", ("dawcourse", 24): "comp",
    ("dawcourse", 25): "reverb", ("dawcourse", 26): "pan", ("dawcourse", 27): "pan",
    ("dawcourse", 28): "interval", ("dawcourse", 29): "keys", ("dawcourse", 30): "chord",
    ("dawcourse", 31): "pan", ("dawcourse", 32): None, ("dawcourse", 33): "comp",
    ("dawcourse", 34): None, ("dawcourse", 35): None,
    ("dawcourse", 36): "rhythm", ("dawcourse", 37): "rhythm",
    ("dawcourse", 38): "timbre", ("dawcourse", 39): "timbre",
    ("dawcourse", 40): "harmonics", ("dawcourse", 41): None,
}


def pick(course: str, num: int, title: str):
    if (course, num) in CHAPTER_OVERRIDE:
        return CHAPTER_OVERRIDE[(course, num)]
    low = (title or "").lower()
    for kind, words in TITLE_RULES:
        if any(w.lower() in low for w in words):
            # 指板只給彈撥樂器；其他課遇到「調音」就用鍵盤
            if kind == "fretboard" and course not in TUNING:
                continue
            if kind in VOCAL_ONLY and course != "vocal":
                continue
            if course in TUNING and kind not in PLUCK_OK:
                return "fretboard"
            return kind
    opts = COURSE_DEFAULT.get(course, ["keys"])
    return opts[(num - 1) % len(opts)]


def html(course: str, num: int, title: str, lang: str = "zh") -> str:
    kind = pick(course, num, title)
    if not kind:
        return ""
    params = dict(PARAMS.get(kind, {}))
    if kind == "fretboard":
        params = {"tuning": TUNING.get(course, TUNING["guitar"]), "frets": 12}
    if kind == "pitch":
        params = {"notes": [57, 60, 62, 64, 65, 67], "tol": 25}
    data = json.dumps(params, ensure_ascii=False).replace("'", "&#39;")
    return INTRO.get(lang, INTRO["zh"]) + f'<div class="cw" data-cw="{kind}" data-json=\'{data}\'></div>'


def inject(body: str, course: str, num: int, title: str, lang: str = "zh") -> str:
    """章節 HTML 沒已經有小工具就補一個；有就尊重原本的。

    放在第一個圖之後：小工具是拿來操作前面那張示意圖的，貼在章節最尾巴
    會離圖太遠；整章沒有圖時才接在最後。沒有相關工具（None）時不硬塞。
    """
    if 'class="cw"' in body or "data-cw=" in body:
        return body
    widget = html(course, num, title, lang)
    if not widget:
        return body
    at = body.find("</figure>")
    if at != -1:
        return body[:at + len("</figure>")] + widget + body[at + len("</figure>"):]
    return body + widget
