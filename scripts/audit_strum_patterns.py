#!/usr/bin/env python3
"""指版頁與自動伴奏的「指彈／刷弦型」有沒有走鐘。

同一組節奏型存在兩個地方：

  tools/fretboard/play-ui.js     patternsFor()：指版圖頁的循環型（T1213121、53231323、8 分刷弦…）
  daw-studio/js/arranger-styles.js  G：自動伴奏電子琴的吉他聲部

兩邊的寫法不同（指版頁寫 T／i／m／a／弦號，伴奏寫 P6／P3／P2／P1／P…），但**順序必須一樣**，
不然同一首歌在指版頁聽到的分解跟電子琴彈出來的會是兩種東西。

這支腳本把兩邊解析出來、換成同一種符號再逐格比對。只讀檔，不改任何東西。

    python scripts/audit_strum_patterns.py
"""
from __future__ import annotations

import io
import re
import sys
from pathlib import Path

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent.parent
FRET = BASE / "tools" / "fretboard" / "play-ui.js"
ARR = BASE / "daw-studio" / "js" / "arranger-styles.js"

# 兩邊的 id 對照（指版頁 id → 伴奏 id）。只比對「同一件事」的那幾組。
PAIRS = [
    ("t1213121", "t1213121"),
    ("53231323", "pick53231323"),
    ("43231323", "pick43231323"),
    ("bass-alt", "pickBassAlt"),
    ("strum8", "strum"),
    ("strum16", "strum16"),
]

# 指版頁的 token → 伴奏的 token
TOK = {"T": "P6", "i": "P3", "m": "P2", "a": "P1"}


def normalise(tokens: list[str]) -> list[str]:
    out = []
    for t in tokens:
        if t in ("-", "X"):
            out.append(t)
        elif t in TOK:
            out.append(TOK[t])
        elif re.fullmatch(r"[1-6]", t):
            out.append("P" + t)
        elif t.upper() in ("D", "U"):
            out.append(t.upper())
        else:
            out.append(t)
    return out


def fret_patterns(src: str) -> dict[str, list[str]]:
    """從 play-ui.js 取出 { id: tokens }（steps 或 strum 都可以）。"""
    out: dict[str, list[str]] = {}
    for m in re.finditer(r"id:\s*'([^']+)'[^}]*?(?:steps|strum):\s*\[([^\]]*)\]", src, re.S):
        pid, body = m.group(1), m.group(2)
        toks = re.findall(r"'([^']*)'", body)
        out[pid] = toks
    return out


def arr_patterns(src: str) -> dict[str, list[str]]:
    """從 arranger-styles.js 取出 { id: tokens }：pat8([...]) 與 ev([[t,d,'X'],…]) 兩種寫法。"""
    out: dict[str, list[str]] = {}
    # pat8(['P5', …])、pat16([…]) 這種
    for m in re.finditer(r"^\s{2}([A-Za-z0-9_]+):\s*pat\d+\((?:fingers\()?\[([^\]]*)\]", src, re.M):
        out[m.group(1)] = re.findall(r"'([^']*)'", m.group(2))
    # ev([[0, 0.9, 'D'], …]) 這種（刷弦多半是這樣寫）
    for m in re.finditer(r"^\s{2}([A-Za-z0-9_]+):\s*ev\(\[(.*?)\]\)", src, re.M | re.S):
        toks = re.findall(r"\[\s*[\d.]+\s*,\s*[\d.]+\s*,\s*'([^']*)'", m.group(2))
        if toks:
            out.setdefault(m.group(1), toks)
    return out


def main() -> int:
    fret = fret_patterns(FRET.read_text(encoding="utf-8"))
    arr = arr_patterns(ARR.read_text(encoding="utf-8"))
    bad = 0
    print(f"指版頁 {len(fret)} 組、伴奏 {len(arr)} 組")
    for fid, aid in PAIRS:
        a, b = fret.get(fid), arr.get(aid)
        if not a:
            print(f"!! 指版頁找不到 {fid}")
            bad += 1
            continue
        if not b:
            print(f"!! 伴奏找不到 {aid}")
            bad += 1
            continue
        na, nb = normalise(a), normalise(b)
        # 刷弦兩邊的長度可能不同（指版頁一格＝八分、伴奏可能有 16 格）→ 只比前綴
        n = min(len(na), len(nb))
        if na[:n] != nb[:n]:
            print(f"!! {fid} ↔ {aid} 不一樣")
            print(f"   指版頁：{' '.join(na)}")
            print(f"   伴奏　：{' '.join(nb)}")
            bad += 1
        else:
            print(f"OK {fid:<10} ↔ {aid:<14} {' '.join(nb)}")
    print(f"\n{len(PAIRS)} 組比對；{bad} 組不一致。")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
