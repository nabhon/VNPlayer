#!/usr/bin/env python3
"""
Stage 2: Local web server for the interactive Arknights face crop & expression
editor. Serves face_editor.html, streams WebP sprites safely (handling #/$ and
Unicode filenames), and auto-saves edits atomically to face_manifest.json.

Usage:
    python face_editor_server.py
    python face_editor_server.py --port 8765
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_MANIFEST = SCRIPT_DIR / "face_manifest.json"
DEFAULT_HTML = SCRIPT_DIR / "face_editor.html"


class ManifestStore:
    def __init__(self, manifest_path: Path) -> None:
        self.manifest_path = manifest_path
        self.lock = threading.Lock()
        with manifest_path.open("r", encoding="utf-8") as f:
            self.data = json.load(f)
        self.source_root = Path(self.data["source_root"]).resolve()

    def get_manifest_bytes(self) -> bytes:
        with self.lock:
            return json.dumps(self.data, ensure_ascii=False).encode("utf-8")

    def update_character(self, char_id: str, char_payload: dict) -> None:
        with self.lock:
            if char_id not in self.data.get("characters", {}):
                raise KeyError(f"Unknown character id: {char_id}")
            self.data["characters"][char_id] = char_payload
            tmp_path = self.manifest_path.with_suffix(".json.tmp")
            with tmp_path.open("w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False, indent=2)
            os.replace(tmp_path, self.manifest_path)

    def resolve_image(self, rel_dir: str, filename: str) -> Path:
        # Prevent path traversal outside source_root
        candidate = (self.source_root / rel_dir / filename).resolve()
        try:
            candidate.relative_to(self.source_root)
        except ValueError as exc:
            raise PermissionError("Path outside source_root") from exc
        if not candidate.is_file():
            raise FileNotFoundError(str(candidate))
        return candidate


def make_handler(store: ManifestStore, html_path: Path):
    class EditorHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:  # noqa: A002
            # Keep console clean; only log errors
            if args and str(args[1]).startswith(("4", "5")):
                super().log_message(format, *args)

        def send_json(self, status: int, payload: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)

            if parsed.path in ("/", "/index.html"):
                body = html_path.read_bytes()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
                return

            if parsed.path == "/api/manifest":
                self.send_json(HTTPStatus.OK, store.get_manifest_bytes())
                return

            if parsed.path == "/api/image":
                qs = parse_qs(parsed.query)
                rel_dir = qs.get("dir", [""])[0]
                filename = qs.get("file", [""])[0]
                if not rel_dir or not filename:
                    self.send_error(HTTPStatus.BAD_REQUEST, "Missing dir or file parameter")
                    return
                try:
                    img_path = store.resolve_image(rel_dir, filename)
                    body = img_path.read_bytes()
                except PermissionError:
                    self.send_error(HTTPStatus.FORBIDDEN, "Forbidden path")
                    return
                except FileNotFoundError:
                    self.send_error(HTTPStatus.NOT_FOUND, "Image not found")
                    return

                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/webp")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                self.wfile.write(body)
                return

            self.send_error(HTTPStatus.NOT_FOUND, "Not found")

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/api/character":
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                try:
                    body = json.loads(raw.decode("utf-8"))
                    char_id = body["id"]
                    char_data = body["character"]
                    store.update_character(char_id, char_data)
                except Exception as exc:  # noqa: BLE001
                    err = json.dumps({"ok": False, "error": str(exc)}).encode("utf-8")
                    self.send_json(HTTPStatus.BAD_REQUEST, err)
                    return

                ok = json.dumps({"ok": True}).encode("utf-8")
                self.send_json(HTTPStatus.OK, ok)
                return

            self.send_error(HTTPStatus.NOT_FOUND, "Not found")

    return EditorHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Run local web editor for face_manifest.json.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="Path to face_manifest.json")
    parser.add_argument("--html", type=Path, default=DEFAULT_HTML, help="Path to face_editor.html")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open browser")
    args = parser.parse_args()

    if not args.manifest.is_file():
        print(f"Error: manifest not found: {args.manifest}", file=sys.stderr)
        print("Run detect_faces.py first to generate face_manifest.json.", file=sys.stderr)
        return 1
    if not args.html.is_file():
        print(f"Error: editor HTML not found: {args.html}", file=sys.stderr)
        return 1

    store = ManifestStore(args.manifest)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(store, args.html))
    url = f"http://{args.host}:{args.port}"
    print(f"Face Editor running at {url}")
    print(f"Manifest: {args.manifest}")
    print(f"Source:   {store.source_root}")
    print("Press Ctrl+C to stop.", flush=True)

    if not args.no_browser:
        webbrowser.open(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server...")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
