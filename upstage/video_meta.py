"""Read MP4 duration from the mvhd atom. No ffmpeg dependency.

For each .mp4 found in assets/videos/, returns duration in milliseconds.
Used by the launcher to pre-scan videos so the live display can time the
opener fade-out precisely without waiting for the video element's metadata.
"""
from __future__ import annotations

import struct
from pathlib import Path


def _read_box(f) -> tuple[int, bytes, int] | None:
    """Read one MP4 box header. Returns (size, type, body_size) or None at EOF.

    Handles 32-bit and 64-bit (largesize) box headers.
    """
    header = f.read(8)
    if len(header) < 8:
        return None
    size, btype = struct.unpack(">I4s", header)
    body_offset = 8
    if size == 1:
        size = struct.unpack(">Q", f.read(8))[0]
        body_offset = 16
    elif size == 0:
        # extends to end of file - we don't need this
        size = 0
    body_size = size - body_offset if size else 0
    return size, btype, body_size


def mp4_duration_ms(path: Path) -> int | None:
    """Return duration in milliseconds, or None if it can't be parsed."""
    try:
        with path.open("rb") as f:
            # Walk top-level boxes looking for moov.
            while True:
                box = _read_box(f)
                if box is None:
                    return None
                size, btype, body = box
                if btype == b"moov":
                    moov_end = f.tell() + body
                    while f.tell() < moov_end:
                        b2 = _read_box(f)
                        if b2 is None:
                            return None
                        size2, btype2, body2 = b2
                        if btype2 == b"mvhd":
                            data = f.read(body2)
                            version = data[0]
                            if version == 1:
                                # version, flags, c_time(8), m_time(8), timescale(4), duration(8)
                                timescale = struct.unpack(">I", data[20:24])[0]
                                duration = struct.unpack(">Q", data[24:32])[0]
                            else:
                                # version, flags, c_time(4), m_time(4), timescale(4), duration(4)
                                timescale = struct.unpack(">I", data[12:16])[0]
                                duration = struct.unpack(">I", data[16:20])[0]
                            if not timescale:
                                return None
                            return int(duration * 1000 / timescale)
                        f.seek(body2, 1)
                    return None
                f.seek(body, 1)
    except (OSError, struct.error):
        return None


def scan_video_durations(videos_dir: Path) -> dict[str, int]:
    """Return {filename: duration_ms} for every .mp4 in the directory.

    Filenames lacking parseable duration are omitted, not stored as null.
    """
    out: dict[str, int] = {}
    if not videos_dir.exists():
        return out
    for p in sorted(videos_dir.glob("*.mp4")):
        d = mp4_duration_ms(p)
        if d is not None:
            out[p.name] = d
    return out
