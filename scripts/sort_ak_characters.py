#!/usr/bin/env python3
"""
Convert Arknights AVG character PNG sprites to WebP and sort them into
<Character Name>/ folders using chardict.json.

Example:
    python scripts/sort_ak_characters.py
    python scripts/sort_ak_characters.py --quality 90 --workers 8
    python scripts/sort_ak_characters.py --dry-run
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from PIL import Image

DEFAULT_SRC = Path(r"D:\Develop\akresource\arkdata\assets\avg\characters")
DEFAULT_CHARDICT = Path(r"D:\Develop\akresource\chardict.json")
DEFAULT_OUT = Path(r"D:\Develop\akresource\sorted_characters")

INVALID_WIN_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
PREFIX_TOKENS = {"avg", "avgnew", "char"}


def sanitize_folder_name(name: str) -> str:
    """Make a character display name safe as a Windows directory name."""
    cleaned = INVALID_WIN_CHARS.sub("_", name).strip().rstrip(".")
    return cleaned or "_unknown"


def load_chardict(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    """Return (code_to_name, id_to_name) lookup dicts from chardict.json."""
    with path.open("r", encoding="utf-8") as f:
        raw = json.load(f)

    code_to_name: dict[str, str] = {}
    id_to_name: dict[str, str] = {}
    for code, info in raw.items():
        name = info.get("name")
        if not name:
            continue
        code_to_name[code.lower()] = name
        char_id = info.get("id")
        if char_id:
            id_to_name[str(char_id)] = name
    return code_to_name, id_to_name


def resolve_target_folder(
    stem: str,
    code_to_name: dict[str, str],
    id_to_name: dict[str, str],
) -> tuple[str, str]:
    """
    Resolve a sprite filename stem to (category, relative_folder_path).
    Categories: 'operator', 'npc', 'unknown'.
    """
    base = re.split(r"[#$]", stem, maxsplit=1)[0]
    parts = base.lower().split("_")

    # 1. NPC sprites (avg_npc_001, avgnew_npc_140_1, npc_10002, npc_2001_aya_1)
    if "npc" in parts:
        # Strip trailing numeric outfit/variant suffix if there are >= 4 parts
        # e.g. avg_npc_001_1 -> avg_npc_001, npc_2001_aya_1 -> npc_2001_aya
        if len(parts) >= 4 and parts[-1].isdigit():
            npc_group = "_".join(parts[:-1])
        elif len(parts) == 3 and parts[0] == "npc" and parts[-1].isdigit():
            # e.g. npc_10003_1 -> npc_10003
            npc_group = "_".join(parts[:-1])
        else:
            npc_group = base.lower()
        return "npc", os.path.join("_npc", sanitize_folder_name(npc_group))

    # 2. Match operator code token against chardict.json
    for token in parts:
        if token in PREFIX_TOKENS or token.isdigit():
            continue
        if token in code_to_name:
            return "operator", sanitize_folder_name(code_to_name[token])

    # 3. Fallback: match numeric ID token against chardict.json
    for token in parts:
        if token.isdigit() and token in id_to_name:
            return "operator", sanitize_folder_name(id_to_name[token])

    # 4. Unmatched sprites (e.g. char_empty, avg_doc_1, avg_6d5_1)
    return "unknown", os.path.join("_unknown", sanitize_folder_name(base.lower()))


def convert_and_save(
    src_file: Path,
    dest_file: Path,
    quality: int,
    lossless: bool,
    method: int,
    overwrite: bool,
) -> str:
    if dest_file.exists() and not overwrite:
        return "skipped"

    dest_file.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src_file) as img:
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA")
        img.save(
            dest_file,
            format="WEBP",
            quality=quality,
            lossless=lossless,
            method=method,
        )
    return "converted"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Convert Arknights AVG character PNGs to WebP and sort by character name."
    )
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC, help="Source PNG directory")
    parser.add_argument("--chardict", type=Path, default=DEFAULT_CHARDICT, help="Path to chardict.json")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output directory for sorted WebP files")
    parser.add_argument("--quality", type=int, default=85, help="WebP quality 0-100 (default: 85)")
    parser.add_argument("--lossless", action="store_true", help="Use lossless WebP compression")
    parser.add_argument("--method", type=int, default=4, help="WebP compression method 0-6 (default: 4)")
    parser.add_argument("--workers", type=int, default=os.cpu_count() or 4, help="Parallel worker threads")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing WebP files")
    parser.add_argument("--dry-run", action="store_true", help="Preview sorting counts without converting")
    args = parser.parse_args()

    if not args.src.is_dir():
        print(f"Error: source directory not found: {args.src}", file=sys.stderr)
        return 1
    if not args.chardict.is_file():
        print(f"Error: chardict.json not found: {args.chardict}", file=sys.stderr)
        return 1

    code_to_name, id_to_name = load_chardict(args.chardict)
    png_files = sorted(p for p in args.src.iterdir() if p.is_file() and p.suffix.lower() == ".png")

    if not png_files:
        print(f"No PNG files found in {args.src}")
        return 0

    tasks: list[tuple[Path, Path]] = []
    category_counts: Counter[str] = Counter()
    folder_counts: Counter[str] = Counter()

    for src_file in png_files:
        category, rel_folder = resolve_target_folder(src_file.stem, code_to_name, id_to_name)
        category_counts[category] += 1
        folder_counts[rel_folder] += 1
        dest_file = args.out / rel_folder / f"{src_file.stem}.webp"
        tasks.append((src_file, dest_file))

    print(f"Found {len(png_files)} PNG files -> {len(folder_counts)} folders")
    print(
        f"  Operators: {category_counts['operator']} | "
        f"NPCs (_npc/): {category_counts['npc']} | "
        f"Unknown (_unknown/): {category_counts['unknown']}"
    )

    if args.dry_run:
        print("\nDry run complete (no files written). Sample folders:")
        for folder, count in folder_counts.most_common(15):
            print(f"  {folder}: {count}")
        return 0

    status_counts: Counter[str] = Counter()
    errors: list[tuple[Path, str]] = []
    total = len(tasks)

    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = {
            executor.submit(
                convert_and_save,
                src_file,
                dest_file,
                args.quality,
                args.lossless,
                args.method,
                args.overwrite,
            ): src_file
            for src_file, dest_file in tasks
        }

        for idx, future in enumerate(as_completed(futures), start=1):
            src_file = futures[future]
            try:
                status = future.result()
                status_counts[status] += 1
            except Exception as exc:  # noqa: BLE001
                errors.append((src_file, str(exc)))

            if idx % 500 == 0 or idx == total:
                print(
                    f"Progress: {idx}/{total} "
                    f"(converted: {status_counts['converted']}, "
                    f"skipped: {status_counts['skipped']}, "
                    f"errors: {len(errors)})"
                )

    print(f"\nDone! Output saved to: {args.out}")
    if errors:
        print(f"Encountered {len(errors)} error(s). First 10:")
        for path, msg in errors[:10]:
            print(f"  {path.name}: {msg}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
