"""Read show_data.xlsx into typed ShowData and expand the Running Order
into a flat list of Cue records ready for the control tab.

Run as a CLI for inspection:
    python -m upstage.parser show_data.xlsx [assets/show.json]
"""
from __future__ import annotations

import json
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Iterable

from openpyxl import load_workbook

from .config import ShowConfig, load_show_config


# ---------------------------------------------------------------------------
# Dataclasses

@dataclass(frozen=True)
class EventDetails:
    title: str
    extras: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Category:
    id: int
    title: str
    subtitle: str | None
    key: str
    sponsor: str | None
    hc_name: str | None
    winner_name: str | None
    raw: dict[str, Any]


@dataclass(frozen=True)
class ShortlistEntry:
    category_key: str
    raw: dict[str, Any]


@dataclass(frozen=True)
class Sponsor:
    order: int
    name: str
    title: str | None


@dataclass(frozen=True)
class Presenter:
    name: str
    title: str | None


@dataclass(frozen=True)
class Cue:
    index: int
    type: str
    label: str
    source_row: int
    cat_id: int | None
    payload: dict[str, Any]
    notes: str | None
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Warning:
    severity: str   # "warn" | "error"
    where: str
    message: str


@dataclass(frozen=True)
class ShowData:
    config: ShowConfig
    event: EventDetails
    categories: list[Category]
    shortlist: list[ShortlistEntry]
    sponsors: list[Sponsor]
    presenters: list[Presenter]
    cues: list[Cue]
    warnings: list[Warning]


# ---------------------------------------------------------------------------
# Helpers

def _norm(s: str | None) -> str:
    """Normalise a header or text cell to a stable comparison key."""
    if s is None:
        return ""
    return re.sub(r"\s+", " ", str(s).strip().lower())


def _norm_header(s: str | None) -> str:
    """Normalise a header to snake_case for dict keys."""
    if s is None:
        return ""
    s = str(s).strip().lower()
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    return s


def _category_key(title: str | None, subtitle: str | None) -> str:
    """Join key for a category: 'asia equity exc japan' regardless of whether
    'exc japan' was concatenated into the title cell or kept in subtitle."""
    return _norm(f"{title or ''} {subtitle or ''}")


def _is_blank(v: Any) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _read_sheet_dicts(ws) -> list[dict[str, Any]]:
    """Read a sheet whose first row is headers; return a list of dicts keyed by
    normalised header. Trailing all-blank rows skipped."""
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return []
    headers = [_norm_header(h) for h in rows[0]]
    out = []
    for r in rows[1:]:
        if all(_is_blank(c) for c in r):
            continue
        d = {}
        for i, h in enumerate(headers):
            if not h:
                continue
            d[h] = r[i] if i < len(r) else None
        out.append(d)
    return out


# ---------------------------------------------------------------------------
# Sheet readers

def _read_event_details(ws, warnings: list[Warning]) -> EventDetails:
    """Event Details sheet is a free-form key/value pairs sheet, with the
    show title as the first non-blank cell on its own."""
    title = ""
    extras: dict[str, Any] = {}
    for ri, row in enumerate(ws.iter_rows(values_only=True), start=1):
        if all(_is_blank(c) for c in row):
            continue
        cells = list(row)
        first = cells[0] if cells else None
        second = cells[1] if len(cells) > 1 else None
        if not title and second is None:
            title = str(first).strip()
        elif first and second is not None:
            extras[_norm_header(str(first))] = second
    if not title:
        warnings.append(Warning("warn", "Event Details", "no show title found"))
    return EventDetails(title=title or "Untitled Show", extras=extras)


def _read_categories(ws, warnings: list[Warning]) -> list[Category]:
    out: list[Category] = []
    for i, d in enumerate(_read_sheet_dicts(ws), start=1):
        cid_raw = d.get("id")
        if cid_raw is None:
            warnings.append(Warning("warn", f"Categories row {i + 1}", "missing ID; skipped"))
            continue
        try:
            cid = int(cid_raw)
        except (TypeError, ValueError):
            warnings.append(Warning("warn", f"Categories row {i + 1}", f"non-integer ID {cid_raw!r}; skipped"))
            continue
        title = (d.get("category") or "").strip() if isinstance(d.get("category"), str) else d.get("category")
        subtitle = (d.get("subtitle") or "").strip() if isinstance(d.get("subtitle"), str) else d.get("subtitle")
        if not subtitle:
            subtitle = None
        out.append(Category(
            id=cid,
            title=title or "",
            subtitle=subtitle,
            key=_category_key(title, subtitle),
            sponsor=(d.get("sponsor") or None) if not _is_blank(d.get("sponsor")) else None,
            hc_name=(d.get("hc") or None) if not _is_blank(d.get("hc")) else None,
            winner_name=(d.get("winner") or None) if not _is_blank(d.get("winner")) else None,
            raw=d,
        ))
    return out


def _read_shortlist(ws, categories: list[Category], warnings: list[Warning]) -> list[ShortlistEntry]:
    """Join Shortlists rows to Categories by (Category, Subtitle).

    Strict match first; if that fails, try fuzzy concat where the Shortlists
    'Category' cell may already contain the subtitle joined into it.
    """
    cat_by_key = {c.key: c for c in categories}
    out: list[ShortlistEntry] = []
    for i, d in enumerate(_read_sheet_dicts(ws), start=1):
        cat = d.get("category")
        sub = d.get("subtitle")
        if _is_blank(cat):
            warnings.append(Warning("warn", f"Shortlists row {i + 1}", "blank category; skipped"))
            continue
        key = _category_key(cat, sub)
        if key not in cat_by_key:
            # Fuzzy fallback: maybe 'Category' already contains the subtitle.
            fuzzy_key = _category_key(cat, None)
            if fuzzy_key in cat_by_key:
                key = fuzzy_key
            else:
                warnings.append(Warning(
                    "warn", f"Shortlists row {i + 1}",
                    f"category {cat!r} (subtitle {sub!r}) not found in Categories",
                ))
                continue
        out.append(ShortlistEntry(category_key=key, raw=d))
    return out


def _read_sponsors(ws, warnings: list[Warning]) -> list[Sponsor]:
    out: list[Sponsor] = []
    for order, d in enumerate(_read_sheet_dicts(ws), start=1):
        name = d.get("sponsor")
        if _is_blank(name):
            continue
        out.append(Sponsor(
            order=order,
            name=str(name).strip(),
            title=str(d.get("title")).strip() if not _is_blank(d.get("title")) else None,
        ))
    return out


def _read_presenters(ws, warnings: list[Warning]) -> list[Presenter]:
    out: list[Presenter] = []
    for ri, row in enumerate(ws.iter_rows(values_only=True), start=1):
        if all(_is_blank(c) for c in row):
            continue
        cells = list(row)
        name = cells[0] if cells else None
        title = cells[1] if len(cells) > 1 else None
        if _is_blank(name):
            continue
        out.append(Presenter(
            name=str(name).strip(),
            title=str(title).strip() if not _is_blank(title) else None,
        ))
    return out


# ---------------------------------------------------------------------------
# Cue expansion

# Special textual items recognised in the Running Order Item column.
SPECIAL_ITEMS = {
    "holding slide": "holding",
    "sponsor loop": "sponsor_loop",
    "sting": "sting",
    "clear": "clear",
}


def _expand_running_order(
    ws,
    categories: list[Category],
    shortlist: list[ShortlistEntry],
    presenters: list[Presenter],
    warnings: list[Warning],
) -> list[Cue]:
    cat_by_id = {c.id: c for c in categories}
    presenters_by_norm = {_norm(p.name): p for p in presenters}
    shortlist_by_cat = _group_by(shortlist, lambda s: s.category_key)

    cues: list[Cue] = []

    def add(type_: str, label: str, source_row: int, *,
            cat_id: int | None = None, payload: dict[str, Any] | None = None,
            notes: str | None = None, warns: list[str] | None = None) -> None:
        cues.append(Cue(
            index=len(cues),
            type=type_,
            label=label,
            source_row=source_row,
            cat_id=cat_id,
            payload=payload or {},
            notes=notes,
            warnings=list(warns or []),
        ))

    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return cues
    # First row is headers (Time | Item | Note); skip it.
    for ri, row in enumerate(rows[1:], start=2):
        if all(_is_blank(c) for c in row):
            continue
        cells = list(row)
        item = cells[1] if len(cells) > 1 else None
        note = cells[2] if len(cells) > 2 else None
        note_str = str(note).strip() if not _is_blank(note) else None
        if _is_blank(item):
            warnings.append(Warning("warn", f"Running Order row {ri}", "blank item; skipped"))
            continue

        # 1. Numeric -> category sub-cue expansion
        cid = _try_int(item)
        if cid is not None:
            cat = cat_by_id.get(cid)
            if cat is None:
                warnings.append(Warning("warn", f"Running Order row {ri}",
                                        f"category id {cid} not in Categories; skipped"))
                continue
            label_base = cat.title.strip() + (f" - {cat.subtitle}" if cat.subtitle else "")
            payload_base = {"cat_id": cat.id, "category_title": cat.title.strip(),
                            "category_subtitle": cat.subtitle, "sponsor": cat.sponsor,
                            "raw": dict(cat.raw)}
            add("category_title", f"{label_base}", ri, cat_id=cat.id,
                payload=payload_base, notes=note_str)

            entries = shortlist_by_cat.get(cat.key, [])
            shortlist_payload = dict(payload_base)
            shortlist_payload["entries"] = [dict(e.raw) for e in entries]
            sl_warns = []
            if not entries:
                sl_warns.append("no shortlist entries found for this category")
            add("shortlist", f"{label_base} - shortlist", ri, cat_id=cat.id,
                payload=shortlist_payload, notes=note_str, warns=sl_warns)

            if cat.hc_name:
                hc_payload = dict(payload_base)
                hc_payload["recipient"] = cat.hc_name
                add("highly_commended", f"{label_base} - HC: {cat.hc_name}", ri,
                    cat_id=cat.id, payload=hc_payload, notes=note_str)

            winner_warns: list[str] = []
            if not cat.winner_name:
                winner_warns.append("winner not yet specified")
            winner_payload = dict(payload_base)
            winner_payload["recipient"] = cat.winner_name
            add("winner",
                f"{label_base} - Winner: {cat.winner_name or '(TBD)'}",
                ri, cat_id=cat.id, payload=winner_payload, notes=note_str,
                warns=winner_warns)
            continue

        # 2. Special keyword
        item_str = str(item).strip()
        special = SPECIAL_ITEMS.get(_norm(item_str))
        if special is not None:
            add(special, item_str, ri, notes=note_str)
            continue

        # 3. Presenter name
        presenter = presenters_by_norm.get(_norm(item_str))
        if presenter is not None:
            add("nameplate", presenter.name, ri,
                payload={"name": presenter.name, "title": presenter.title},
                notes=note_str)
            continue

        warnings.append(Warning("warn", f"Running Order row {ri}",
                                f"unrecognised item {item_str!r}; skipped"))

    return cues


def _try_int(v: Any) -> int | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    if isinstance(v, float) and v.is_integer():
        return int(v)
    if isinstance(v, str):
        s = v.strip()
        if s.isdigit():
            return int(s)
    return None


def _group_by(items: Iterable, key) -> dict:
    out: dict[Any, list] = {}
    for x in items:
        out.setdefault(key(x), []).append(x)
    return out


# ---------------------------------------------------------------------------
# Top-level

REQUIRED_SHEETS = {
    "event details": "Event Details",
    "running order": "Running Order",
    "categories": "Categories",
    "shortlists": "Shortlists",
    "sponsor loop": "Sponsor Loop",
    "presenters": "Presenters",
}


def load_show_data(xlsx_path: Path, config: ShowConfig) -> ShowData:
    wb = load_workbook(xlsx_path, data_only=True, read_only=True)
    sheet_by_norm = {_norm(name): name for name in wb.sheetnames}

    warnings: list[Warning] = []
    missing = [label for key, label in REQUIRED_SHEETS.items() if key not in sheet_by_norm]
    if missing:
        warnings.append(Warning("error", "workbook",
                                f"missing required sheet(s): {', '.join(missing)}"))

    def ws(label_key: str):
        actual = sheet_by_norm.get(label_key)
        return wb[actual] if actual else None

    event = (_read_event_details(ws("event details"), warnings)
             if ws("event details") else EventDetails(title="Untitled"))
    categories = (_read_categories(ws("categories"), warnings)
                  if ws("categories") else [])
    shortlist = (_read_shortlist(ws("shortlists"), categories, warnings)
                 if ws("shortlists") else [])
    sponsors = (_read_sponsors(ws("sponsor loop"), warnings)
                if ws("sponsor loop") else [])
    presenters = (_read_presenters(ws("presenters"), warnings)
                  if ws("presenters") else [])
    cues = (_expand_running_order(ws("running order"), categories, shortlist,
                                  presenters, warnings)
            if ws("running order") else [])

    return ShowData(
        config=config,
        event=event,
        categories=categories,
        shortlist=shortlist,
        sponsors=sponsors,
        presenters=presenters,
        cues=cues,
        warnings=warnings,
    )


# ---------------------------------------------------------------------------
# CLI for inspection

def _to_jsonable(obj: Any) -> Any:
    if hasattr(obj, "__dataclass_fields__"):
        return {k: _to_jsonable(v) for k, v in asdict(obj).items()}
    if isinstance(obj, dict):
        return {str(k): _to_jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_to_jsonable(x) for x in obj]
    if isinstance(obj, Path):
        return str(obj)
    return obj


def main(argv: list[str]) -> int:
    if len(argv) < 1:
        print("usage: python -m upstage.parser <show_data.xlsx> [assets/show.json]", file=sys.stderr)
        return 2
    xlsx = Path(argv[0])
    cfg_path = Path(argv[1]) if len(argv) > 1 else Path("assets/show.json")
    config = load_show_config(cfg_path)
    data = load_show_data(xlsx, config)
    out = _to_jsonable(data)
    print(json.dumps(out, indent=2, default=str, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
