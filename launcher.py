"""Upstage launcher.

Boots a local HTTP server, parses show.xlsx + show.json, pre-scans video
durations, and opens Chrome/Edge with the control and live tabs.

Run from source:    python launcher.py
After PyInstaller:  show.exe
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from upstage.config import load_show_config
from upstage.parser import load_show_data, _to_jsonable
from upstage.video_meta import scan_video_durations

# Line-buffer stdout/stderr so launcher output is visible in real time when
# running attached to a terminal or piped (default is block-buffered).
try:
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)
except AttributeError:
    pass

PORT_RANGE = range(8765, 8801)


def app_root() -> Path:
    """Directory containing the bundled web/ folder.

    PyInstaller --onefile extracts to a temp dir exposed as sys._MEIPASS.
    Running from source it's the script's parent.
    """
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).parent


def show_root() -> Path:
    """Directory containing the client-touchable files: show.json, show.xlsx, assets/.

    This is always the directory the user launched from, never the bundle.
    """
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).parent


def find_browser() -> tuple[str, Path] | None:
    """Return (name, path) for Chrome or Edge, preferring Chrome. None if neither found."""
    if sys.platform == "win32":
        candidates = [
            ("Chrome", Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Google/Chrome/Application/chrome.exe"),
            ("Chrome", Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Google/Chrome/Application/chrome.exe"),
            ("Chrome", Path(os.environ.get("LocalAppData", "")) / "Google/Chrome/Application/chrome.exe"),
            ("Edge",   Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe"),
            ("Edge",   Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe"),
        ]
    elif sys.platform == "darwin":
        candidates = [
            ("Chrome", Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")),
            ("Edge",   Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")),
        ]
    else:
        candidates = [
            ("Chrome", Path("/usr/bin/google-chrome")),
            ("Chrome", Path("/usr/bin/chromium")),
            ("Edge",   Path("/usr/bin/microsoft-edge")),
        ]
    for name, p in candidates:
        if p.exists():
            return name, p
    return None


def pick_port() -> int:
    for port in PORT_RANGE:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"No free port in {PORT_RANGE.start}-{PORT_RANGE.stop - 1}")


def make_handler(web_dir: Path, show_dir: Path, json_endpoints: dict[str, bytes]):
    """SimpleHTTPRequestHandler subclass with three roots:
       /api/<name>     -> in-memory JSON blob
       /assets/*       -> show_dir/assets/*  (client ZIP - logos, videos, photos)
       everything else -> web_dir            (bundled app + themes)
    """
    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            clean = self.path.split("?", 1)[0].split("#", 1)[0]
            if clean.startswith("/api/"):
                name = clean[len("/api/"):]
                blob = json_endpoints.get(name)
                if blob is None:
                    self.send_error(404, f"Unknown api endpoint: {name}")
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(blob)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(blob)
                return
            return super().do_GET()

        def translate_path(self, path: str) -> str:
            clean = path.split("?", 1)[0].split("#", 1)[0]
            if clean.startswith("/assets/"):
                rel = clean[len("/assets/"):]
                return str((show_dir / "assets" / rel).resolve())
            if clean in ("/", ""):
                clean = "/control.html"
            return str((web_dir / clean.lstrip("/")).resolve())

        def end_headers(self):
            # Avoid stale JS/CSS during development (hard refresh not always enough).
            clean = self.path.split("?", 1)[0].split("#", 1)[0]
            if not clean.startswith("/api/"):
                lower = clean.lower()
                if lower.endswith((".html", ".js", ".css")):
                    self.send_header("Cache-Control", "no-store, max-age=0")
            super().end_headers()

        def log_message(self, format, *args):
            sys.stdout.write("[http] " + (format % args) + "\n")

    return Handler


def serve(port: int, web_dir: Path, show_dir: Path, json_endpoints: dict[str, bytes]) -> ThreadingHTTPServer:
    handler_cls = make_handler(web_dir, show_dir, json_endpoints)
    server = ThreadingHTTPServer(("127.0.0.1", port), handler_cls)
    t = threading.Thread(target=server.serve_forever, name="http", daemon=True)
    t.start()
    return server


def open_tabs(browser_path: Path, port: int) -> None:
    base = f"http://127.0.0.1:{port}"
    args = [
        str(browser_path),
        "--new-window",
        f"{base}/control.html",
        f"{base}/live.html",
    ]
    subprocess.Popen(args, close_fds=True)


def _find_show_xlsx(show_dir: Path) -> Path | None:
    """Client ZIP uses show.xlsx; dev repo may use show_data.xlsx."""
    for name in ("show.xlsx", "show_data.xlsx"):
        p = show_dir / name
        if p.exists():
            return p
    return None


def _build_endpoints(show_dir: Path) -> dict[str, bytes]:
    """Parse show.json + show workbook + scan video durations, return
    JSON blobs ready to serve under /api/."""
    endpoints: dict[str, bytes] = {}

    config_path = show_dir / "assets" / "show.json"
    config = load_show_config(config_path)
    print(f"[launcher] theme: {config.theme}")

    xlsx_path = _find_show_xlsx(show_dir)
    if xlsx_path is not None:
        try:
            data = load_show_data(xlsx_path, config)
            print(
                f"[launcher] parsed {xlsx_path.name}: {len(data.cues)} cues, "
                f"{len(data.categories)} categories, {len(data.warnings)} warnings"
            )
            endpoints["show.json"] = json.dumps(_to_jsonable(data), default=str, ensure_ascii=False).encode("utf-8")
        except Exception as e:
            print(f"[launcher] WARN failed to parse {xlsx_path.name}: {e}", file=sys.stderr)
            endpoints["show.json"] = json.dumps({"error": str(e)}).encode("utf-8")
    else:
        print(
            f"[launcher] WARN no workbook found (expected show.xlsx or show_data.xlsx in {show_dir})",
            file=sys.stderr,
        )
        endpoints["show.json"] = json.dumps({"error": "show.xlsx not found"}).encode("utf-8")

    durations = scan_video_durations(show_dir / "assets" / "videos")
    print(f"[launcher] scanned {len(durations)} video durations")
    endpoints["video_durations.json"] = json.dumps(durations).encode("utf-8")

    return endpoints


def main() -> int:
    web_dir = app_root() / "web"
    show_dir = show_root()
    if not web_dir.exists():
        print(f"[fatal] web/ directory not found at {web_dir}", file=sys.stderr)
        return 2

    browser = find_browser()
    if browser is None:
        print("[fatal] Chrome or Edge not found. Install one and try again.", file=sys.stderr)
        return 3
    name, path = browser
    print(f"[launcher] using {name}: {path}")

    endpoints = _build_endpoints(show_dir)

    port = pick_port()
    print(f"[launcher] serving web/ on http://127.0.0.1:{port}")
    print(f"[launcher] serving assets/ from {show_dir / 'assets'}")
    server = serve(port, web_dir, show_dir, endpoints)

    time.sleep(0.2)
    open_tabs(path, port)
    print("[launcher] tabs opened. Ctrl+C to stop.")

    try:
        while True:
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n[launcher] shutting down")
        server.shutdown()
        return 0


if __name__ == "__main__":
    sys.exit(main())
