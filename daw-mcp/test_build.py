"""不用連 MCP 也能驗：直接呼叫工具函式，產一份 .zyproj 再拆開檢查。

    python daw-mcp/test_build.py [輸出資料夾]
"""
import json
import pathlib
import sys
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))

from zhiyin_daw_mcp import server as S   # noqa: E402

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent / "_out")
OUT.mkdir(parents=True, exist_ok=True)
S.OUT_DIR = OUT

fails = []


def check(cond, msg):
    print(("  ok   " if cond else "  FAIL ") + msg)
    if not cond:
        fails.append(msg)


print("1. new_song")
r = json.loads(S.new_song("測試情歌", bpm=92, sig=4, key="C"))
check(r["ok"] and r["bpm"] == 92, "開歌，92 BPM")

print("2. list_reference")
ref = json.loads(S.list_reference())
check("cballad" in ref["styles"] and len(ref["styles"]) == 15, "15 種編曲型態")
check(ref["sections"][:3] == ["intro", "verse1", "verse2"], "段落 id")

print("3. set_sections")
r = S.set_sections([
    {"bar": 1, "bars": 4, "sec": "intro"},
    {"bar": 5, "bars": 8, "sec": "verse1"},
    {"bar": 13, "bars": 4, "sec": "pre"},
    {"bar": 17, "bars": 8, "sec": "chorus1"},
    {"bar": 25, "bars": 8, "sec": "chorus2"},
    {"bar": 33, "bars": 4, "sec": "ending"},
])
check(json.loads(r).get("ok"), "排段落")

print("4. set_chords")
prog = ["C", "G", "Am", "Em", "F", "C", "Dm7", "G7"]
chords = []
for i, ch in enumerate(prog * 2):
    chords.append({"bar": 1 + i * 2, "beats": 8, "chord": ch})
r = json.loads(S.set_chords(chords))
check(r.get("ok") and r["count"] == 16, "16 個和弦")
check(r["chords"][6]["name"] == "Dm7", "Dm7 解析正確")

print("5. add_melody")
notes = []
scale = [60, 62, 64, 65, 67, 69, 71, 72]
for i in range(64):
    notes.append({"bar": 1 + i // 4, "beat": 1 + (i % 4) * 1.0,
                  "pitch": scale[i % 8], "dur": 0.9, "vel": 88})
r = json.loads(S.add_melody(notes, track_name="主旋律"))
check(r.get("ok") and r["notes"] == 64, "64 個音符")

print("6. arrange")
r = json.loads(S.arrange("cballad", variation=0.4, seed=11))
check(r.get("ok") and r["parts"]["drums"], "掛上編曲型態")

print("7. status")
st = json.loads(S.status())
check(st["will_generate_accompaniment"], "開檔時會自動編曲")
check(st["bars"] >= 33, f"長度 {st['bars']} 小節")

print("8. export")
r = json.loads(S.export("測試情歌"))
path = pathlib.Path(r["path"])
check(r.get("ok") and path.exists(), f"寫出 {path.name}（{r.get('size_bytes')} bytes）")

print("9. 拆開檢查 project.json")
with zipfile.ZipFile(path) as z:
    names = z.namelist()
    doc = json.loads(z.read("project.json"))
check(names == ["project.json"], "zip 裡只有 project.json（純 MIDI 不需要音檔）")
check(doc["app"] == "zhiyin-daw" and doc["version"] == 5, "app/version")
check(doc["bpm"] == 92 and doc["sigNum"] == 4, "速度與拍號")
check(len(doc["chords"]) == 16 and doc["showChords"] is True, "和弦軌")
check(len(doc["sections"]) == 6 and doc["showSections"] is True, "段落軌")
check(doc["arrange"]["styleId"] == "cballad", "arrange.styleId")
check(doc["audio"] == {} and doc["video"] == {}, "沒有音訊素材")

print("10. 軌道欄位（照 newTrack() 的欄位，缺了 DAW 會讀到 undefined）")
need = ["id", "kind", "name", "color", "volumeDb", "pan", "mute", "solo", "arm",
        "monitor", "inserts", "sends", "auto", "transpose", "instrument", "clips"]
for t in doc["tracks"]:
    missing = [k for k in need if k not in t]
    check(not missing, f"軌道「{t['name']}」欄位完整" + (f"（缺 {missing}）" if missing else ""))
    for c in t["clips"]:
        check(all(k in c for k in ("id", "startBeat", "lengthBeats", "notes")),
              f"  片段「{c['name']}」欄位完整")
        bad = [n for n in c["notes"] if not (0 <= n["p"] <= 127 and n["d"] > 0)]
        check(not bad, f"  音符音高／長度合法（{len(c['notes'])} 個）")

print("11. 和弦性質必須是 DAW 認得的那 9 個")
from zhiyin_daw_mcp.zyproj import QUALITIES   # noqa: E402
qset = set(QUALITIES)
check(all(c["q"] in qset for c in doc["chords"]), f"性質都在 {sorted(qset)}")
check(all(0 <= c["root"] <= 11 and c["d"] > 0 for c in doc["chords"]), "根音 0–11、長度 > 0")

print()
if fails:
    print(f"{len(fails)} 項失敗")
    for f in fails:
        print("  -", f)
    sys.exit(1)
print("全部通過 →", path)
