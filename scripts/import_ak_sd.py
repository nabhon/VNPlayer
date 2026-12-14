#!/usr/bin/env python3
"""
Copy Arknights Building SD Spine files (.skel, .atlas, .png) from an
Ark-Unpacker output directory into VNPlayer's data/characters/<id>/sprites/sd/.

Usage:
    python scripts/import_ak_sd.py
    python scripts/import_ak_sd.py --src D:/Develop/akresource/spine_sd --dry-run
"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

DEFAULT_SRC = Path(r"D:\Develop\akresource\spine_sd")
DEFAULT_CHARS = Path(__file__).resolve().parent.parent / "data" / "characters"

# Map VNPlayer character folder IDs (lowercased) -> Arknights char_* bundle folder name
CHAR_ID_MAP: dict[str, str] = {
    "angelina_the_mellow_wish": "char_291_aglina",
    "ascalon": "char_4132_ascln",
    "bison": "char_325_bison",
    "blaze": "char_017_huang",
    "blemishine": "char_423_blemsh",
    "chen": "char_010_chen",
    "civilight_eterna": "char_4134_cetsyr",
    "closure": "char_4228_closur",
    "exusiai": "char_103_angel",
    "gravel": "char_237_gravel",
    "haruka": "char_4202_haruka",
    "hoshiguma": "char_136_hsguma",
    "ines": "char_4087_ines",
    "kaltsit": "char_003_kalts",
    "kjera": "char_4013_kjera",
    "lappland": "char_140_whitew",
    "mon3tr": "char_4179_monstr",
    "mostima": "char_213_mostma",
    "nearl": "char_148_nearl",
    "necrass": "char_450_necras",
    "penance": "char_4065_judge",
    "platinum": "char_204_platnm",
    "pramanix": "char_174_slbell",
    "ptilopsis": "char_128_plosis",
    "reed": "char_261_sddrag",
    "robin": "char_451_robin",
    "savage": "char_230_savage",
    "silverash_the_reignfrost": "char_1045_svash2",
    "texas": "char_102_texas",
    "vulpisfoglia": "char_4026_vulpis",
    "w": "char_113_cqbw",
    "whislash": "char_265_sophia",
}


def find_building_sd_dir(src_root: Path, ak_code: str) -> Path | None:
    building_dir = src_root / ak_code / "Building"
    if not building_dir.is_dir():
        return None
    for sub in sorted(building_dir.iterdir()):
        if not sub.is_dir():
            continue
        has_skel = any(p.suffix.lower() == ".skel" for p in sub.iterdir())
        has_atlas = any(p.suffix.lower() == ".atlas" for p in sub.iterdir())
        if has_skel and has_atlas:
            return sub
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Import Arknights Building SDs into VNPlayer characters")
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC, help="Path to Ark-Unpacker spine_sd directory")
    parser.add_argument("--chars", type=Path, default=DEFAULT_CHARS, help="Path to VNPlayer data/characters")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without copying")
    args = parser.parse_args()

    if not args.src.is_dir():
        raise SystemExit(f"Source directory not found: {args.src}")

    copied = 0
    missing: list[str] = []

    for char_dir in sorted(args.chars.iterdir()):
        if not char_dir.is_dir():
            continue
        key = char_dir.name.lower()
        ak_code = CHAR_ID_MAP.get(key)
        if not ak_code:
            missing.append(f"{char_dir.name} (unmapped)")
            continue
        sd_src = find_building_sd_dir(args.src, ak_code)
        if not sd_src:
            missing.append(f"{char_dir.name} -> {ak_code} (no Building SD)")
            continue

        dest_dir = char_dir / "sprites" / "sd"
        files = [p for p in sd_src.iterdir() if p.is_file() and p.suffix.lower() in {".skel", ".atlas", ".png"}]
        if args.dry_run:
            print(f"[DRY-RUN] {char_dir.name}: {sd_src.name} ({len(files)} files) -> {dest_dir}")
        else:
            dest_dir.mkdir(parents=True, exist_ok=True)
            for f in files:
                shutil.copy2(f, dest_dir / f.name)
            print(f"[OK] {char_dir.name}: copied {len(files)} files from {ak_code}/{sd_src.name}")
        copied += 1

    print(f"\nDone: {copied} character(s) imported, {len(missing)} skipped.")
    if missing:
        print("Skipped:", ", ".join(missing))


if __name__ == "__main__":
    main()
