#!/usr/bin/env python3
"""自動伴奏（電子琴）的三角度程式審查。

subagent 在這台機器上跑不起來（transcript 一直是 0 bytes），所以改成直接呼叫模型：
三個角度各問一次，全部只讀檔、不改檔，結果寫到 work/review-arranger/<角度>.json。

    python scripts/review_arranger.py               # 預設 fast
    REVIEW_MODEL=expert python scripts/review_arranger.py
"""
from __future__ import annotations

import io
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import anthropic

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent.parent
OUT = BASE / "work" / "review-arranger"
MODEL = os.environ.get("REVIEW_MODEL", os.environ.get("REWRITE_MODEL", "fast"))

FILES = {
    "arranger.js": BASE / "daw-studio" / "js" / "arranger.js",
    "arranger-styles.js": BASE / "daw-studio" / "js" / "arranger-styles.js",
    "arranger-ui.js": BASE / "daw-studio" / "js" / "arranger-ui.js",
    "ai-arrange.js": BASE / "daw-studio" / "js" / "ai-arrange.js",
}

ANGLES = {
    "code": (
        "你是嚴格的 JavaScript 審查員，只找**真正的 bug**（不是風格偏好）。",
        """重點：
1. arranger.js 的 setStyle()／applyStyleInstruments(styleId)／ensureTracks(styleId)：三種呼叫來源（面板開啟、換風格、ai-arrange 的 applyArrangement）下會不會「該換沒換」或「使用者手選的音色被蓋掉」。特別注意 arrInstFrom 是空字串、undefined、舊風格 id 三種狀態。
2. 吉他聲部：`/^P\\d$/` 那段把弦號換成 voicing 索引（voicing 由低到高，第 6 弦最低）。voicing 只有 4 個音時 P1/P6 會對到什麼？合理嗎？
3. 刷弦偏移 `(e.r === 'U' ? notes.length - 1 - i : i) * 0.012`：D 與 X 行為一致嗎？
4. gtrPatId()（arranger-ui.js）用 JSON.stringify 比對事件陣列，正常情況會不會誤判。""",
    ),
    "music": (
        "你是懂編曲的樂理審查員，只找**資料與說明不一致**的地方。",
        """檔案是 15 個伴奏風格的資料：`desc` 是卡片上的說明，鼓型／貝斯型／和弦型／吉他型是實際彈的東西。
逐個風格對照：desc 講的樂器、節奏、手法，資料有沒有做到？
例如 desc 寫 walking bass 但貝斯只有全音符、寫 16 分切音但鼓是 8 分、寫 ride 三連音但用 hi-hat、寫「副歌加弦樂」但副歌沒有 strings 聲部。
只列 desc 與資料明顯不合的，不要建議新風格。""",
    ),
    "ui": (
        "你是介面／資料一致性審查員，只找**會讓畫面壞掉或顯示錯**的問題。",
        """重點：
1. arranger-ui.js 的 registerTerms(...) 英文對照，鍵是不是跟 arranger-styles.js 的 name／desc／GUITAR_PATTERNS label 一字不差（差一個字就不會被翻到）。
2. styleGlyph()／partsStrip()／gtrLine()／instIcon()：有沒有拿不到資料就爆掉或顯示 undefined 的情況。
3. 風格卡片、聲部列、LCD 的 CSS 類別有沒有跟站上既有樣式衝突。""",
    ),
}


def client() -> anthropic.Anthropic:
    return anthropic.Anthropic(
        api_key=os.environ.get("ANTHROPIC_AUTH_TOKEN") or os.environ.get("ANTHROPIC_API_KEY"))


def corpus(names: tuple[str, ...]) -> str:
    parts = []
    for name in names:
        parts.append(f"\n\n===== {name} =====\n{FILES[name].read_text(encoding='utf-8')}")
    return "".join(parts)


def review(key: str, angle: tuple[str, str], text: str) -> tuple[str, str]:
    role, focus = angle
    system = (
        f"{role}\n\n{focus}\n\n"
        "輸出規則：只輸出 JSON 陣列，每項 {\"file\":\"檔名:行號\",\"problem\":\"一句話\","
        "\"trigger\":\"什麼情況會踩到\",\"fix\":\"怎麼改\"}。最多 6 項；沒問題就輸出 []。"
        "不要輸出 JSON 以外的任何字。"
    )
    try:
        resp = client().messages.create(
            model=MODEL, max_tokens=8000, temperature=0.2,
            # 這個代理上無上限的 thinking 會吃掉整個 max_tokens，什麼都不回。
            thinking={"type": "enabled", "budget_tokens": 2000},
            system=system,
            messages=[{"role": "user", "content": text}],
        )
        body = "".join(b.text for b in resp.content if getattr(b, "type", "") == "text").strip()
        return key, body
    except Exception as e:  # noqa: BLE001
        return key, f"ERROR {e}"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    # 每個角度只送它真的需要的檔（整包一次送，code／ui 那兩個角度會回不出東西）
    wants = {"code": ("arranger.js", "ai-arrange.js"),
             "music": ("arranger-styles.js",),
             "ui": ("arranger-ui.js", "arranger-styles.js")}
    jobs = []
    for key, angle in ANGLES.items():
        text = corpus(wants[key])
        print(f"{key}: {len(text)} 字元")
        jobs.append((key, angle, text))
    with ThreadPoolExecutor(max_workers=len(jobs)) as ex:
        results = list(ex.map(lambda j: review(j[0], j[1], j[2]), jobs))
    for key, body in results:
        (OUT / f"{key}.json").write_text(body, encoding="utf-8")
        print(f"\n=== {key} ===\n{body[:1200]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
