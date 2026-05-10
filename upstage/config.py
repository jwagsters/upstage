"""show.json reader.

show.json holds producer-only settings: theme name, publisher branding,
timing constants. It travels in assets/ alongside the show.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


DEFAULT_TIMING = {
    "crossfade_duration_ms": 1000,
    "shortlist_stagger_ms": 500,
    "sponsor_slide_duration_ms": 4000,
    "opener_fade_out_ms": 1500,
}


@dataclass(frozen=True)
class ShowConfig:
    theme: str
    publisher_name: str | None = None
    publisher_subbrand: str | None = None
    show_title: str | None = None
    timing: dict[str, int] = field(default_factory=lambda: dict(DEFAULT_TIMING))
    raw: dict[str, Any] = field(default_factory=dict)


def load_show_config(path: Path) -> ShowConfig:
    if not path.exists():
        return ShowConfig(theme="default")
    data = json.loads(path.read_text(encoding="utf-8"))
    timing = dict(DEFAULT_TIMING)
    timing.update(data.get("timing") or {})
    return ShowConfig(
        theme=data.get("theme", "default"),
        publisher_name=data.get("publisher_name"),
        publisher_subbrand=data.get("publisher_subbrand"),
        show_title=data.get("show_title"),
        timing=timing,
        raw=data,
    )
