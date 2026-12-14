#!/usr/bin/env python3
"""
Stage 1: Scan sorted Arknights WebP character folders, detect one face bounding
box per unique base pose using lbpcascade_animeface.xml (with RGBA alpha-mask
fallback), and write face_manifest.json for the HTML editor.

Usage:
    python detect_faces.py
    python detect_faces.py --workers 6
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_SRC = Path(r"D:\Develop\akresource\sorted_characters")
DEFAULT_MANIFEST = SCRIPT_DIR / "face_manifest.json"
DEFAULT_CASCADE = SCRIPT_DIR / "lbpcascade_animeface.xml"

EXPRESSIONS = ["neutral", "happy", "blush", "mad", "annoy", "surprise", "cry"]


def natural_sort_key(text: str) -> list[Any]:
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", text)]


def get_pose_key(filename: str) -> str:
    stem = Path(filename).stem
    return re.split(r"[#$]", stem, maxsplit=1)[0]


def alpha_head_fallback(alpha: np.ndarray, width: int, height: int) -> dict[str, int]:
    """Estimate head crop box from the top-center of non-transparent pixels."""
    ys, xs = np.where(alpha > 20)
    if len(xs) == 0:
        size = max(64, min(width, height) // 3)
        return {
            "x": (width - size) // 2,
            "y": max(0, height // 6),
            "w": size,
            "h": size,
        }

    x_min, x_max = int(xs.min()), int(xs.max())
    y_min, y_max = int(ys.min()), int(ys.max())
    body_h = max(1, y_max - y_min)
    body_w = max(1, x_max - x_min)

    # Find horizontal center of the upper 25% of the visible sprite (head area)
    top_band_y = y_min + max(1, int(body_h * 0.25))
    top_mask = (ys <= top_band_y)
    if np.any(top_mask):
        cx = int(np.median(xs[top_mask]))
    else:
        cx = (x_min + x_max) // 2

    size = int(min(max(body_h * 0.24, 120), body_w * 0.85, width, height))
    x = max(0, min(width - size, cx - size // 2))
    y = max(0, min(height - size, y_min + int(body_h * 0.04)))
    return {"x": int(x), "y": int(y), "w": int(size), "h": int(size)}


def detect_face_in_image(
    img_path: Path,
    cascade_path: Path,
    padding: float,
) -> tuple[int, int, dict[str, int], str]:
    """Return (width, height, crop_dict, source) for a single representative sprite."""
    with Image.open(img_path) as im:
        rgba = im.convert("RGBA")
        width, height = rgba.size
        arr = np.array(rgba)

    alpha = arr[:, :, 3]
    # Composite onto light neutral background so transparent regions don't confuse cascade
    rgb = arr[:, :, :3].astype(np.float32)
    a = (alpha.astype(np.float32) / 255.0)[:, :, None]
    comp = (rgb * a + 220.0 * (1.0 - a)).astype(np.uint8)
    gray = cv2.cvtColor(comp, cv2.COLOR_RGB2GRAY)
    gray = cv2.equalizeHist(gray)

    # Create a thread-local CascadeClassifier (OpenCV cascades aren't strictly thread-safe)
    cascade = cv2.CascadeClassifier(str(cascade_path))
    min_dim = max(36, int(min(width, height) * 0.05))
    faces = cascade.detectMultiScale(
        gray,
        scaleFactor=1.08,
        minNeighbors=3,
        minSize=(min_dim, min_dim),
    )

    if len(faces) > 0:
        # Prefer larger faces in the upper 65% of the visible sprite
        ys, _ = np.where(alpha > 20)
        y_top = int(ys.min()) if len(ys) else 0
        y_bot = int(ys.max()) if len(ys) else height
        y_cutoff = y_top + (y_bot - y_top) * 0.65

        upper_faces = [f for f in faces if (f[1] + f[3] * 0.5) <= y_cutoff]
        candidates = upper_faces if upper_faces else list(faces)
        fx, fy, fw, fh = max(candidates, key=lambda f: int(f[2]) * int(f[3]))

        pad_x = int(fw * padding)
        pad_y = int(fh * padding)
        x1 = max(0, int(fx) - pad_x)
        y1 = max(0, int(fy) - pad_y)
        x2 = min(width, int(fx + fw) + pad_x)
        y2 = min(height, int(fy + fh) + pad_y)
        return width, height, {"x": x1, "y": y1, "w": max(1, x2 - x1), "h": max(1, y2 - y1)}, "detected"

    return width, height, alpha_head_fallback(alpha, width, height), "fallback"


def scan_characters(src_root: Path) -> list[dict[str, Any]]:
    """Collect operator and NPC character folders from sorted_characters."""
    entries: list[dict[str, Any]] = []

    for child in sorted(src_root.iterdir(), key=lambda p: natural_sort_key(p.name)):
        if not child.is_dir():
            continue
        if child.name == "_unknown":
            continue
        if child.name == "_npc":
            for npc_dir in sorted(child.iterdir(), key=lambda p: natural_sort_key(p.name)):
                if not npc_dir.is_dir():
                    continue
                files = sorted(
                    (p.name for p in npc_dir.iterdir() if p.is_file() and p.suffix.lower() == ".webp"),
                    key=natural_sort_key,
                )
                if files:
                    entries.append(
                        {
                            "id": f"npc:{npc_dir.name}",
                            "name": npc_dir.name,
                            "category": "npc",
                            "rel_dir": f"_npc/{npc_dir.name}",
                            "dir_path": npc_dir,
                            "files": files,
                        }
                    )
        else:
            files = sorted(
                (p.name for p in child.iterdir() if p.is_file() and p.suffix.lower() == ".webp"),
                key=natural_sort_key,
            )
            if files:
                entries.append(
                    {
                        "id": f"operator:{child.name}",
                        "name": child.name,
                        "category": "operator",
                        "rel_dir": child.name,
                        "dir_path": child,
                        "files": files,
                    }
                )
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description="Detect face boxes per pose and build face_manifest.json.")
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC, help="Path to sorted_characters")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="Output face_manifest.json path")
    parser.add_argument("--cascade", type=Path, default=DEFAULT_CASCADE, help="Path to lbpcascade_animeface.xml")
    parser.add_argument("--padding", type=float, default=0.15, help="Padding fraction around detected face (default: 0.15)")
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 4), help="Parallel worker threads")
    parser.add_argument("--reset", action="store_true", help="Ignore existing manifest and re-detect everything")
    args = parser.parse_args()

    if not args.src.is_dir():
        print(f"Error: source directory not found: {args.src}", file=sys.stderr)
        return 1
    if not args.cascade.is_file():
        print(f"Error: cascade XML not found: {args.cascade}", file=sys.stderr)
        return 1

    existing_chars: dict[str, Any] = {}
    if args.manifest.is_file() and not args.reset:
        try:
            with args.manifest.open("r", encoding="utf-8") as f:
                existing_chars = json.load(f).get("characters", {})
            print(f"Loaded existing manifest ({len(existing_chars)} characters); preserving manual edits.")
        except Exception as exc:  # noqa: BLE001
            print(f"Warning: could not read existing manifest ({exc}); starting fresh.")

    entries = scan_characters(args.src)
    op_count = sum(1 for e in entries if e["category"] == "operator")
    npc_count = sum(1 for e in entries if e["category"] == "npc")
    print(f"Found {len(entries)} characters ({op_count} operators, {npc_count} NPCs).")

    # Build pose detection jobs
    characters_out: dict[str, Any] = {}
    jobs: list[tuple[str, str, Path]] = []

    for entry in entries:
        char_id = entry["id"]
        prev_char = existing_chars.get(char_id, {})
        prev_poses = prev_char.get("poses", {})

        pose_groups: dict[str, list[str]] = {}
        for fn in entry["files"]:
            pose_key = get_pose_key(fn)
            pose_groups.setdefault(pose_key, []).append(fn)

        poses_out: dict[str, Any] = {}
        for pose_key, pose_files in pose_groups.items():
            prev_pose = prev_poses.get(pose_key)
            if prev_pose and prev_pose.get("source") == "manual":
                poses_out[pose_key] = {
                    "width": prev_pose["width"],
                    "height": prev_pose["height"],
                    "crop": prev_pose["crop"],
                    "source": "manual",
                    "files": pose_files,
                }
            else:
                poses_out[pose_key] = {
                    "width": 0,
                    "height": 0,
                    "crop": {"x": 0, "y": 0, "w": 0, "h": 0},
                    "source": "pending",
                    "files": pose_files,
                }
                jobs.append((char_id, pose_key, entry["dir_path"] / pose_files[0]))

        # Preserve expression assignments if files still exist
        file_set = set(entry["files"])
        prev_exprs = prev_char.get("expressions", {})
        expressions_out: dict[str, Any] = {}
        for expr in EXPRESSIONS:
            assigned = prev_exprs.get(expr)
            if isinstance(assigned, dict) and assigned.get("file") in file_set:
                expressions_out[expr] = assigned
            else:
                expressions_out[expr] = None

        characters_out[char_id] = {
            "id": char_id,
            "name": entry["name"],
            "category": entry["category"],
            "rel_dir": entry["rel_dir"],
            "reviewed": bool(prev_char.get("reviewed", False)),
            "skipped": bool(prev_char.get("skipped", False)),
            "expressions": expressions_out,
            "poses": poses_out,
        }

    total_jobs = len(jobs)
    detected_count = 0
    fallback_count = 0
    errors = 0

    print(f"Running anime face detection on {total_jobs} unique poses using {args.workers} workers...", flush=True)

    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        future_map = {
            executor.submit(detect_face_in_image, img_path, args.cascade, args.padding): (char_id, pose_key)
            for char_id, pose_key, img_path in jobs
        }

        for idx, future in enumerate(as_completed(future_map), start=1):
            char_id, pose_key = future_map[future]
            try:
                w, h, crop, source = future.result()
                pose_obj = characters_out[char_id]["poses"][pose_key]
                pose_obj["width"] = w
                pose_obj["height"] = h
                pose_obj["crop"] = crop
                pose_obj["source"] = source
                if source == "detected":
                    detected_count += 1
                else:
                    fallback_count += 1
            except Exception as exc:  # noqa: BLE001
                errors += 1
                print(f"Error detecting {char_id}/{pose_key}: {exc}", file=sys.stderr, flush=True)

            if idx % 100 == 0 or idx == total_jobs:
                print(
                    f"Progress: {idx}/{total_jobs} "
                    f"(detected: {detected_count}, fallback: {fallback_count}, errors: {errors})",
                    flush=True,
                )

    manifest = {
        "version": 1,
        "source_root": str(args.src),
        "expressions": EXPRESSIONS,
        "characters": characters_out,
    }

    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    with args.manifest.open("w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"\nSaved manifest to: {args.manifest}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
