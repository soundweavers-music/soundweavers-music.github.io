"""建「押韻小幫手」的離線索引：CC-CEDICT（CC BY-SA 4.0）→ 中華新韻十四韻的分片 JSON。

    python scripts/build_rhyme_index.py            # 需要 work/cedict.gz（見下方 download）
    python scripts/build_rhyme_index.py --download  # 順便抓 CC-CEDICT（4 MB）

輸出 assets/rhyme/
    index.json          韻部清單、每片檔名、詞數、版本
    r<韻部>.json        該韻的詞（已按字數／詞性分組、按常用度排）

為什麼選 CC-CEDICT：jieba 的 dict.txt 來自北大語料、只有學術授權，放公開網站有風險；
CC-CEDICT 是 CC BY-SA 4.0（可商用、要標來源），12.5 萬條含繁簡與拼音，但**沒有詞性**，
所以詞性用規則推（定義字串開頭是 "to " → 動詞、…的/…性 → 形容詞/名詞…），並附少量人工覆寫。
詞頻：CC-CEDICT 沒有詞頻，這裡用「字數短優先＋是否有常用字」排序，前端另可按使用者的輸入排序。
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import pathlib
import re
import urllib.request
from collections import Counter, defaultdict

from pypinyin import Style, lazy_pinyin

from rhyme_lexicon import DEMOTE, LYRIC_LEX

BASE = pathlib.Path(__file__).resolve().parent.parent
WORK = BASE / "work"
OUT = BASE / "assets" / "rhyme"
CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"

# 中華新韻十四韻（韵母 → 韻部）
RHYME = {
    "麻": {"a", "ia", "ua"},
    "波": {"o", "e", "uo"},
    "皆": {"ie", "üe"},
    "開": {"ai", "uai"},
    "微": {"ei", "ui"},
    "豪": {"ao", "iao"},
    "尤": {"ou", "iu"},
    "寒": {"an", "ian", "uan", "üan"},
    "文": {"en", "in", "un", "ün"},
    "唐": {"ang", "iang", "uang"},
    "庚": {"eng", "ing", "ong", "iong"},
    "齊": {"i", "ü", "er"},
    "支": {"-i"},
    "姑": {"u"},
}
FINAL2RHYME = {f: k for k, fs in RHYME.items() for f in fs}
RHYME_HINT_TEXT = {
    "麻": "a、ia、ua（花、家、華）", "波": "o、e、uo（歌、河、說）", "皆": "ie、üe（謝、月、別）",
    "開": "ai、uai（愛、來、快）", "微": "ei、ui（誰、飛、美）", "豪": "ao、iao（好、笑、老）",
    "尤": "ou、iu（手、走、留）", "寒": "an、ian、uan（天、年、願）", "文": "en、in、un（心、真、春）",
    "唐": "ang、iang、uang（光、想、忘）", "庚": "eng、ing、ong（風、夢、星）",
    "齊": "i、ü、er（你、雨、兒）", "支": "zhi、chi、shi、ri、zi（時、是、子）", "姑": "u（路、哭、孤）",
}

INITIALS = ("zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l",
            "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w")
HAN = re.compile(r"^[一-鿿]+$")
SKIP_DEF = ("surname ", "place name", "variant of", "old variant", "abbr. for", "see ",
            "(of a person)", "used in ", "Japanese ", "Korean ", "Taiwan pr.")

# 常見英文形容詞（CC-CEDICT 的釋義是英文，用「單字釋義＋這張表」推形容詞最有效）
ADJ_GLOSS = set("""
beautiful pretty lovely gentle tender soft hard cold warm hot cool sweet bitter sad happy
lonely lonely quiet noisy bright dark dim deep shallow wide narrow tall short long heavy light
fast slow quick swift calm peaceful silent still bright shining glowing glittering dazzling
pure clear vague faint hollow empty full rich poor young old fresh stale clean dirty wet dry
sweet sour spicy salty bland smooth rough sharp blunt tight loose warm chilly freezing burning
fragile broken whole lost free wild fierce bold shy brave timid proud humble honest cruel kind
lively vivid gloomy dreary bleak merry joyful sorrowful painful bitter gentle delicate
bright-colored colorful pale faded shining glowing sparkling shining eternal fleeting
""".split())
ADJ_SUFFIX = ("ous", "ful", "ive", "able", "ible", "less", "al", "ic", "ish", "ent", "ant", "ary", "ory", "y")

# 人工覆寫：常見歌詞用詞的詞性（CC-CEDICT 的定義推不準的那些）
POS_OVERRIDE = {
    "思念": "動詞", "寂寞": "形容詞", "溫柔": "形容詞", "燦爛": "形容詞", "孤單": "形容詞",
    "自由": "名詞", "眼淚": "名詞", "回憶": "名詞", "永遠": "副詞", "天空": "名詞",
    "流浪": "動詞", "擁抱": "動詞", "微笑": "名詞", "沉默": "形容詞", "雨後": "名詞",
    "夜色": "名詞", "月光": "名詞", "心跳": "名詞", "心痛": "形容詞", "幸福": "名詞",
}


FIN_FIX = {"ve": "üe", "v": "ü", "uei": "ui", "uen": "un", "iou": "iu", "ueng": "eng"}

# 注音符號：从嚴版韻母（ㄥ 與 ㄨㄥ 分開、ㄓㄔㄕ…的空韻母歸「帀」）
BPM_INIT = set("ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙ")
BPM_TONE = set("ˊˇˋ˙")


def zhuyin_final(text: str) -> str:
    """最後一個字的注音韻母（去掉聲調與聲母）。思＝ㄙ → 帀（舌尖韻，等於拼音的 -i）。"""
    syl = lazy_pinyin(text, style=Style.BOPOMOFO)[-1]
    syl = "".join(ch for ch in syl if ch not in BPM_TONE)
    if syl and syl[0] in BPM_INIT:
        syl = syl[1:]
    return syl or "帀"


def final_of(text: str) -> str:
    """取最後一個字的韵母（用 pypinyin 的 INITIALS/FINALS，已經正規化：夜→ie、月→üe、誰→ui）"""
    ini = lazy_pinyin(text, style=Style.INITIALS, strict=False)[-1]
    fin = lazy_pinyin(text, style=Style.FINALS, strict=True)[-1]
    if fin == "i" and ini in ("zh", "ch", "sh", "r", "z", "c", "s"):
        return "-i"                     # 知、時、子…（支韻）
    return FIN_FIX.get(fin, fin)


def split_final(syl: str) -> str:
    s = syl.rstrip("012345")
    for ini in INITIALS:
        if s.startswith(ini):
            rest = s[len(ini):]
            if ini in ("zh", "ch", "sh", "r", "z", "c", "s") and rest == "i":
                return "-i"
            return rest or "i"
    return s


def infer_pos(word: str, defs: list[str]) -> str:
    if word in POS_OVERRIDE:
        return POS_OVERRIDE[word]
    d0 = defs[0].lower().strip() if defs else ""
    to_verb = any(d.lower().startswith("to ") for d in defs)
    # 形容詞：釋義是單一英文詞、而且在形容詞表裡或長得像形容詞
    first = re.split(r"[;,()]| and ", d0)[0].strip()
    if first and " " not in first:
        if first in ADJ_GLOSS or (len(first) > 3 and first.endswith(ADJ_SUFFIX)):
            return "形容詞"
    if d0.endswith("ly") and " " not in d0:
        return "副詞"
    if to_verb:
        return "動詞"
    if word.endswith(("然", "亮", "暗", "冷", "暖", "美", "醜", "濃", "淡", "澀", "甜")):
        return "形容詞"
    return "名詞"


# jieba 的詞頻與詞性只拿來「排序」與「標詞性」，詞本身一律取自 CC-CEDICT（見檔頭說明）
PROPER = {"nr", "ns", "nt", "nz", "nrt", "nw", "nl"}   # 人名、地名、機構、其他專名 → 不進詞庫
JIEBA_POS = {
    "n": "名詞", "ng": "名詞",
    "v": "動詞", "vn": "動詞", "vd": "動詞", "vg": "動詞", "vi": "動詞",
    "a": "形容詞", "ad": "形容詞", "an": "形容詞", "ag": "形容詞",
    "d": "副詞", "z": "形容詞", "o": "擬聲詞",
    "i": "名詞", "l": "名詞",   # i/l 是成語/習用語，但 2–3 字幾乎都是誤標 → 併回名詞
}


def load_jieba_meta() -> dict[str, tuple[int, str]]:
    """word → (詞頻, 詞性)。只當後設資料用。"""
    import jieba
    out = {}
    for base in jieba.__path__:
        p = pathlib.Path(base) / "dict.txt"
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            a = line.split()
            if len(a) >= 3:
                out[a[0]] = (int(a[1]), a[2])
        break
    return out


def load_cedict() -> list[tuple[str, str, str, list[str]]]:
    p = WORK / "cedict.gz"
    if not p.exists():
        print("下載 CC-CEDICT…")
        urllib.request.urlretrieve(CEDICT_URL, p)
    out = []
    with gzip.open(p, "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("#"):
                continue
            m = re.match(r"^(\S+)\s+(\S+)\s+\[(.*?)\]\s+/(.*)/\s*$", line)
            if not m:
                continue
            trad, simp, py, defs = m.groups()
            out.append((trad, simp, py, [d for d in defs.split("/") if d]))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--download", action="store_true")
    ap.add_argument("--min-len", type=int, default=2)
    ap.add_argument("--max-len", type=int, default=3)
    args = ap.parse_args()

    entries = load_cedict()
    meta = load_jieba_meta()
    print(f"CC-CEDICT {len(entries)} 條、jieba 後設 {len(meta)} 條")

    # 用「有多少 CC-CEDICT 詞用到這個字」當字頻代理（自己算的、沒有額外授權問題）
    char_freq = Counter()
    for trad, simp, _py, _defs in entries:
        for w in (trad, simp):          # 繁簡都要（使用者兩種都可能打）
            if HAN.match(w) and 2 <= len(w) <= 4:
                for ch in set(w):
                    char_freq[ch] += 1

    buckets: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    stats = Counter()
    for trad, simp, py, defs in entries:
        word = trad            # 網站是繁體：一律輸出繁體形
        if not (args.min_len <= len(word) <= args.max_len) or not HAN.match(word):
            stats["非漢字或長度不合"] += 1
            continue
        low = " ".join(defs).lower()
        if any(k in low for k in SKIP_DEF):
            stats["人名地名／異體字"] += 1
            continue
        pys = lazy_pinyin(word, style=Style.TONE3, neutral_tone_with_five=True)
        if len(pys) != len(word):
            stats["拼音長度不合"] += 1
            continue
        last = pys[-1]
        group = FINAL2RHYME.get(final_of(word))
        if not group:
            stats["韵母無法歸類"] += 1
            continue
        jm = meta.get(simp)
        lex_pos = LYRIC_LEX.get(word) or LYRIC_LEX.get(simp)
        if jm and jm[1] in PROPER and not lex_pos:
            stats["專有名詞"] += 1
            continue          # jieba 是簡體詞表 → 用簡體欄查後設
        pos = lex_pos or (JIEBA_POS.get(jm[1]) if jm else None)
        if not pos:
            if jm:                     # jieba 有這個詞但不是我們要的分類（代詞、數詞…）→ 跳過
                stats["非實詞"] += 1
                continue
            pos = infer_pos(word, defs)
        tone = int(last[-1]) if last[-1].isdigit() else 5
        # 排序：策展詞大幅加分、技術／新聞詞扣分，其餘用通用詞頻
        base = math.log1p(jm[0]) if jm else math.log1p(min(char_freq.get(ch, 1) for ch in word))
        score = base + (8.0 if lex_pos else 0.0) - (4.0 if word in DEMOTE else 0.0)
        zy = zhuyin_final(word)
        if any(e["w"] == word for e in buckets[group][pos]):
            continue
        buckets[group][pos].append({
            "w": word,
            "p": " ".join(pys),
            "t": tone,
            "c": pos,
            "n": len(simp),
            "d": defs[0][:40],
            "s": score,
            "z": zy,
        })
        stats["收錄"] += 1

    # 字 → 韻部（前端查「這個字押什麼韻」用；只收常用字，控制大小）
    char_group, char_z = {}, {}
    for ch, freq in char_freq.items():
        if freq < 30:                      # 太冷僻的字不收
            continue
        g = FINAL2RHYME.get(final_of(ch))
        if g:
            char_group[ch] = g
            char_z[ch] = zhuyin_final(ch)

    OUT.mkdir(parents=True, exist_ok=True)
    index = {"version": 1, "source": "CC-CEDICT (CC BY-SA 4.0) 詞表；詞頻與詞性為 jieba 後設資料",
             "scheme": "中華新韻十四韻", "hints": {}, "char": char_group, "zhuyin": char_z,
             "groups": {}}
    total = 0
    for g, bypos in sorted(buckets.items()):
        for pos in bypos:
            # 短的先、常見字多的先
            bypos[pos].sort(key=lambda e: (-e["s"], e["n"]))   # s＝jieba 詞頻（沒有就用字頻代理）
        flat = sum(len(v) for v in bypos.values())
        total += flat
        name = f"r{g}.json"
        # 每組最多 4000 個，控制檔案大小（每韻都夠用）
        trimmed = {pos: v[:4000] for pos, v in bypos.items()}
        (OUT / name).write_text(json.dumps(trimmed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        size = (OUT / name).stat().st_size
        index["hints"][g] = RHYME_HINT_TEXT.get(g, "")
        index["groups"][g] = {"file": name, "count": sum(len(v) for v in trimmed.values()),
                              "pos": {p: len(v) for p, v in trimmed.items()}, "bytes": size}
        print(f"  {g}：{flat} 詞（{ {p: len(v) for p, v in trimmed.items()} }）→ {name} {size/1024:.0f} KB")
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"共 {total} 詞；index.json {(OUT / 'index.json').stat().st_size/1024:.1f} KB")
    print("過濾統計：", dict(stats))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
