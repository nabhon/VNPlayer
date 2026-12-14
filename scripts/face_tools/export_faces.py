#!/usr/bin/env python3
"""
Stage 3: Batch-extract assigned expressions from face_manifest.json as
full-canvas transparent WebP overlays (keeping original canvas size e.g.
1024x1024 with only the face box visible at its exact original position) and
copy the chosen neutral sprite (uncut) as the base body sprite.

Output layout:
    sorted_faces/
      Amiya/
        sprites/
          base/
            default.webp      (uncut copy of the neutral sprite)
          face/
            neutral.webp
            happy.webp
            ...
        meta.json
      _npc/
        avg_npc_001/
          sprites/
            base/
              default.webp
            face/
              neutral.webp
          meta.json

Usage:
    python export_faces.py
    python export_faces.py --only-reviewed
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_MANIFEST = SCRIPT_DIR / "face_manifest.json"
DEFAULT_OUT = Path(r"D:\Develop\akresource\sorted_faces")


def crop_one(
    src_path: Path,
    dest_path: Path,
    crop: dict[str, int],
    method: int,
    overwrite: bool,
) -> str:
    if dest_path.exists() and not overwrite:
        return "skipped"

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src_path) as im:
        rgba = im.convert("RGBA")
        w, h = rgba.size
        x1 = max(0, min(w - 1, int(crop["x"])))
        y1 = max(0, min(h - 1, int(crop["y"])))
        x2 = max(x1 + 1, min(w, x1 + int(crop["w"])))
        y2 = max(y1 + 1, min(h, y1 + int(crop["h"])))
        face_patch = rgba.crop((x1, y1, x2, y2))
        canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        canvas.paste(face_patch, (x1, y1))
        canvas.save(dest_path, format="WEBP", lossless=True, method=method)
    return "exported"


def copy_base(src_path: Path, dest_path: Path, overwrite: bool) -> str:
    if dest_path.exists() and not overwrite:
        return "skipped"
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_path, dest_path)
    return "copied"


def main() -> int:
    parser = argparse.ArgumentParser(description="Export verified face crops at original resolution.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="Path to face_manifest.json")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output folder for cut faces")
    parser.add_argument("--only-reviewed", action="store_true", help="Only export characters marked as reviewed")
    parser.add_argument("--category", choices=["all", "operator", "npc"], default="all", help="Filter by category")
    parser.add_argument("--method", type=int, default=4, help="WebP lossless compression method 0-6 (default: 4)")
    parser.add_argument("--workers", type=int, default=min(6, os.cpu_count() or 4), help="Parallel worker threads")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing exported WebP files")
    args = parser.parse_args()

    if not args.manifest.is_file():
        print(f"Error: manifest not found: {args.manifest}", file=sys.stderr)
        return 1

    with args.manifest.open("r", encoding="utf-8") as f:
        manifest = json.load(f)

    source_root = Path(manifest["source_root"])
    characters: dict[str, Any] = manifest.get("characters", {})

    crop_jobs: list[tuple[Path, Path, dict[str, int]]] = []
    base_jobs: list[tuple[Path, Path]] = []
    meta_writes: list[tuple[Path, dict[str, Any]]] = []
    missing_neutral: list[str] = []

    for ch in characters.values():
        if args.category != "all" and ch.get("category") != args.category:
            continue
        if ch.get("skipped", False):
            continue
        if args.only_reviewed and not ch.get("reviewed", False):
            continue

        expressions = ch.get("expressions", {})
        neutral_assigned = expressions.get("neutral")
        if not isinstance(neutral_assigned, dict) or not neutral_assigned.get("file"):
            if ch.get("reviewed", False) or any(isinstance(v, dict) for v in expressions.values()):
                missing_neutral.append(ch["name"])
            continue

        char_out_dir = args.out / ch["rel_dir"]
        face_dir = char_out_dir / "sprites" / "face"
        base_dir = char_out_dir / "sprites" / "base"

        char_meta: dict[str, Any] = {
            "name": ch["name"],
            "category": ch["category"],
            "base": None,
            "expressions": {},
        }

        has_neutral = False
        for expr_name, assigned in expressions.items():
            if not isinstance(assigned, dict):
                continue
            pose_key = assigned.get("pose")
            filename = assigned.get("file")
            pose = ch.get("poses", {}).get(pose_key)
            if not pose or not filename:
                continue

            src_path = source_root / ch["rel_dir"] / filename
            if not src_path.is_file():
                print(f"Warning: missing source file {src_path}", file=sys.stderr)
                continue

            crop = pose["crop"]
            dest_path = face_dir / f"{expr_name}.webp"
            crop_jobs.append((src_path, dest_path, crop))
            char_meta["expressions"][expr_name] = {
                "file": f"sprites/face/{expr_name}.webp",
                "source_file": filename,
                "pose": pose_key,
                "x": int(crop["x"]),
                "y": int(crop["y"]),
                "w": int(crop["w"]),
                "h": int(crop["h"]),
                "canvas_width": int(pose["width"]),
                "canvas_height": int(pose["height"]),
            }

            if expr_name == "neutral":
                base_dest = base_dir / "default.webp"
                base_jobs.append((src_path, base_dest))
                char_meta["base"] = {
                    "file": "sprites/base/default.webp",
                    "source_file": filename,
                    "pose": pose_key,
                    "width": int(pose["width"]),
                    "height": int(pose["height"]),
                }
                has_neutral = True

        if has_neutral:
            face_dir.mkdir(parents=True, exist_ok=True)
            base_dir.mkdir(parents=True, exist_ok=True)
            meta_writes.append((char_out_dir / "meta.json", char_meta))
        else:
            missing_neutral.append(ch["name"])

    if missing_neutral:
        print(
            f"Skipped {len(missing_neutral)} character(s) missing required 'neutral' face: "
            + ", ".join(missing_neutral[:15])
            + (" ..." if len(missing_neutral) > 15 else ""),
            file=sys.stderr,
        )

    if not crop_jobs:
        print("No assigned expressions found to export.")
        return 0

    print(
        f"Exporting {len(crop_jobs)} face cutouts + {len(base_jobs)} base sprites "
        f"across {len(meta_writes)} character(s)...",
        flush=True,
    )

    exported = 0
    skipped = 0
    errors = 0

    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = {
            executor.submit(crop_one, src, dst, crop, args.method, args.overwrite): dst
            for src, dst, crop in crop_jobs
        }
        for idx, future in enumerate(as_completed(futures), start=1):
            dst = futures[future]
            try:
                status = future.result()
                if status == "exported":
                    exported += 1
                else:
                    skipped += 1
            except Exception as exc:  # noqa: BLE001
                errors += 1
                print(f"Error exporting {dst}: {exc}", file=sys.stderr, flush=True)

            if idx % 100 == 0 or idx == len(crop_jobs):
                print(
                    f"Faces progress: {idx}/{len(crop_jobs)} "
                    f"(exported: {exported}, skipped: {skipped}, errors: {errors})",
                    flush=True,
                )

    base_copied = 0
    base_skipped = 0
    for src, dst in base_jobs:
        try:
            status = copy_base(src, dst, args.overwrite)
            if status == "copied":
                base_copied += 1
            else:
                base_skipped += 1
        except Exception as exc:  # noqa: BLE001
            errors += 1
            print(f"Error copying base {dst}: {exc}", file=sys.stderr, flush=True)

    for meta_path, meta_data in meta_writes:
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        with meta_path.open("w", encoding="utf-8") as f:
            json.dump(meta_data, f, ensure_ascii=False, indent=2)

    print(
        f"\nDone! Faces: {exported} exported, {skipped} skipped | "
        f"Base default.webp: {base_copied} copied, {base_skipped} skipped | "
        f"Output: {args.out}",
        flush=True,
    )
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
