"""Image filename resolution.

Per producer convention: images are named after what they show, lower-case
and underscore-separated, with a mixture of png/jpg/jpeg/svg depending on
what the team could obtain. Resolver tries each extension in turn.
"""
from __future__ import annotations

import re
from pathlib import Path

EXTS = (".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif")


def snake_name(name: str) -> str:
    """Convert 'Morgan Stanley' -> 'morgan_stanley'.

    Strips quotes/punctuation, collapses whitespace, lower-cases.
    Preserves the producer's actual underscoring: keep alphanumerics
    and convert any run of separators (whitespace, dashes, slashes,
    quotes, dots, commas) into a single underscore.
    """
    s = name.strip().lower()
    s = re.sub(r"[\s\-\/\\.,'\"`]+", "_", s)
    s = re.sub(r"[^a-z0-9_]+", "", s)
    s = re.sub(r"_+", "_", s).strip("_")
    return s


def resolve_image(name: str, search_dir: Path) -> Path | None:
    """Find an image file in `search_dir` matching the snake-cased name.

    Returns the absolute path or None if no match.
    """
    if not name or not search_dir.exists():
        return None
    base = snake_name(name)
    if not base:
        return None
    for ext in EXTS:
        candidate = search_dir / f"{base}{ext}"
        if candidate.exists():
            return candidate
    # Also tolerate case differences on case-sensitive filesystems
    lower_map = {p.name.lower(): p for p in search_dir.iterdir() if p.is_file()}
    for ext in EXTS:
        hit = lower_map.get(f"{base}{ext}")
        if hit:
            return hit
    return None


def relative_url(asset_path: Path, show_root: Path) -> str | None:
    """Return a URL like '/assets/logos/foo.png' for the served path."""
    if asset_path is None:
        return None
    try:
        rel = asset_path.relative_to(show_root)
    except ValueError:
        return None
    return "/" + rel.as_posix()
