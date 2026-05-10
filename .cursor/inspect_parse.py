"""One-shot inspection of parsed show data. Plan/dev only."""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from upstage.config import load_show_config
from upstage.parser import load_show_data, _to_jsonable

cfg = load_show_config(Path("assets/show.json"))
data = load_show_data(Path("show_data.xlsx"), cfg)

print("=== WARNINGS ({}) ===".format(len(data.warnings)))
for w in data.warnings:
    print(f"  [{w.severity}] {w.where}: {w.message}")

print()
print("=== CUES ({}) ===".format(len(data.cues)))
for c in data.cues:
    flag = ""
    if c.warnings:
        flag = "   ! " + "; ".join(c.warnings)
    print(f"  {c.index:3d} [{c.type:18s}] {c.label}{flag}")

print()
print("=== CATEGORIES ===")
for cat in data.categories:
    sl_count = sum(1 for s in data.shortlist if s.category_key == cat.key)
    sub = f" / {cat.subtitle}" if cat.subtitle else ""
    print(f"  cat {cat.id}: {cat.title.strip()}{sub}  shortlist={sl_count}  hc={cat.hc_name!r}  win={cat.winner_name!r}")

print()
print("=== SPONSORS ===")
for s in data.sponsors:
    print(f"  {s.order}: {s.name}  ({s.title})")

print()
print("=== PRESENTERS ===")
for p in data.presenters:
    print(f"  {p.name}  ({p.title})")
