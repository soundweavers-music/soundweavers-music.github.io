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
    "vocal": ["pitch", "rhythm", "pitch", "interval"],
    "digitalmusic": ["harmonics", "rhythm", "harmonics", "keys"],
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
    ("pitch", ("音準", "共鳴", "發聲", "呼吸", "氣息", "支撐", "丹田", "音域", "真音", "假音",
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
}


# 彈撥樂器課：只給「在琴上做得到」或「跟樂器無關」的工具。把吉他的和弦章
# 換成鋼琴鍵盤會讓人以為點錯課，所以和弦／音階／音程一律回到指板。
PLUCK_OK = {"fretboard", "rhythm", "circle"}


def pick(course: str, num: int, title: str) -> str:
    low = (title or "").lower()
    for kind, words in TITLE_RULES:
        if any(w.lower() in low for w in words):
            # 指板只給彈撥樂器；其他課遇到「調音」就用鍵盤
            if kind == "fretboard" and course not in TUNING:
                continue
            if kind == "pitch" and course != "vocal":
                continue
            if course in TUNING and kind not in PLUCK_OK:
                return "fretboard"
            return kind
    opts = COURSE_DEFAULT.get(course, ["keys"])
    return opts[(num - 1) % len(opts)]


def html(course: str, num: int, title: str, lang: str = "zh") -> str:
    kind = pick(course, num, title)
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
    會離圖太遠；整章沒有圖時才接在最後。
    """
    if 'class="cw"' in body or "data-cw=" in body:
        return body
    widget = html(course, num, title, lang)
    at = body.find("</figure>")
    if at != -1:
        return body[:at + len("</figure>")] + widget + body[at + len("</figure>"):]
    return body + widget
