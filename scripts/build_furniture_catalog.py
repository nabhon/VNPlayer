#!/usr/bin/env python3
"""
Scan an Ark-Unpacker building_scrape directory and build a structured
JSON catalog of all 3D furniture props (.obj + textures + bounding boxes),
floor textures, and wall textures for VNPlayer's Three.js 3D Roam pipeline.

Usage:
    python scripts/build_furniture_catalog.py
    python scripts/build_furniture_catalog.py --src D:/Develop/akresource/building_scrape --out D:/Develop/akresource/furniture_catalog.json
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

DEFAULT_SRC = Path(r"D:\Develop\akresource\building_scrape")
DEFAULT_OUT = Path(r"D:\Develop\akresource\furniture_catalog.json")
DEFAULT_SCALE = 34.0

# Skip helper / VFX / shadow / light-cone sub-meshes
SKIP_OBJ_RE = re.compile(
    r"(^shadow\d*$|[_\-]shadow\d*$|[_\-]light(_\d+)?$|[_\-]glow(_\d+)?$|[_\-]fx(_\d+)?$|^light\d*$|^plane\d*$)",
    re.IGNORECASE,
)

# Skip utility textures that aren't furniture albedo maps
SKIP_TEX_RE = re.compile(
    r"(^TX_Light|^TX_Shadow|^grid_|_mask$|_alpha$|LightLut)",
    re.IGNORECASE,
)

CATEGORY_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("bed", re.compile(r"(bed|bunk|hammock|cot|futon)", re.IGNORECASE)),
    ("seating", re.compile(r"(chair|sofa|couch|stool|bench|throne|seat|ottoman|beanbag)", re.IGNORECASE)),
    ("table", re.compile(r"(table|desk|counter|bar|barcounter|stand|nightstand|tea)", re.IGNORECASE)),
    ("storage", re.compile(r"(cabinet|bookcase|bookshelf|shelf|rack|locker|closet|wardrobe|chest|box|crate|fridge|drawer)", re.IGNORECASE)),
    ("carpet", re.compile(r"(carpet|rug|mat|floor)", re.IGNORECASE)),
    ("lighting", re.compile(r"(lamp|chandelier|lantern|neon|candle|spotlight)", re.IGNORECASE)),
    ("plant", re.compile(r"(plant|tree|flower|bonsai|cactus|pot|bush)", re.IGNORECASE)),
    ("tech", re.compile(r"(tv|monitor|computer|console|screen|terminal|arcade|speaker|radio|machine|server|device|instrument)", re.IGNORECASE)),
    ("partition", re.compile(r"(partition|pillar|column|arch|screenwall|fence|rail|door|window|curtain|divider)", re.IGNORECASE)),
    ("wall_decor", re.compile(r"(poster|painting|picture|clock|board|banner|sign|plaque|frame|flag|trophy|mirror|calendar|tapestry|wall)", re.IGNORECASE)),
]


def infer_category(stem: str) -> str:
    for cat, pat in CATEGORY_RULES:
        if pat.search(stem):
            return cat
    return "misc"


def parse_obj_bounds(obj_path: Path) -> tuple[int, list[float], list[float]] | None:
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    v_count = 0
    try:
        with obj_path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.startswith("v "):
                    parts = line.split()
                    if len(parts) < 4:
                        continue
                    x, y, z = float(parts[1]), float(parts[2]), float(parts[3])
                    if x < min_x: min_x = x
                    if x > max_x: max_x = x
                    if y < min_y: min_y = y
                    if y > max_y: max_y = y
                    if z < min_z: min_z = z
                    if z > max_z: max_z = z
                    v_count += 1
    except OSError:
        return None
    if v_count == 0:
        return None
    return v_count, [min_x, min_y, min_z], [max_x, max_y, max_z]


def rel_posix(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def pick_theme_textures(folder: Path, root: Path) -> list[str]:
    texs: list[str] = []
    for p in sorted(folder.glob("*.png")):
        if SKIP_TEX_RE.search(p.stem):
            continue
        if "_floor_" in p.stem.lower() or "_room_" in p.stem.lower():
            continue
        texs.append(rel_posix(p, root))
    return texs


def main() -> None:
    parser = argparse.ArgumentParser(description="Build JSON catalog of Arknights 3D furniture")
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC, help="Path to building_scrape root")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output catalog JSON path")
    parser.add_argument("--scale", type=float, default=DEFAULT_SCALE, help="World scale factor (default 34)")
    args = parser.parse_args()

    root: Path = args.src
    if not root.is_dir():
        raise SystemExit(f"Source directory not found: {root}")

    props: list[dict] = []
    floors: list[dict] = []
    walls: list[dict] = []
    seen_prop_ids: set[str] = set()

    # 1. Collect floor & wall textures from materials/ and arts/[uc]texture + arts/[uc]materials
    for png in sorted(root.rglob("*.png")):
        stem_lower = png.stem.lower()
        if SKIP_TEX_RE.search(png.stem):
            continue
        rel = rel_posix(png, root)
        parent_name = png.parent.name
        if "_floor_" in stem_lower or "floor" in parent_name.lower():
            floors.append({"id": png.stem, "theme": parent_name, "path": rel})
        elif "_room_" in stem_lower or "wallpaper" in parent_name.lower():
            walls.append({"id": png.stem, "theme": parent_name, "path": rel})

    # 2. Collect furniture from prefabs/furnitures/<theme>/*.obj
    prefab_furni = root / "prefabs" / "furnitures"
    if prefab_furni.is_dir():
        for theme_dir in sorted(p for p in prefab_furni.iterdir() if p.is_dir()):
            theme = theme_dir.name
            theme_texs = pick_theme_textures(theme_dir, root)
            for obj in sorted(theme_dir.glob("*.obj")):
                if SKIP_OBJ_RE.search(obj.stem):
                    continue
                parsed = parse_obj_bounds(obj)
                if not parsed:
                    continue
                v_count, bmin, bmax = parsed
                prop_id = obj.stem
                if prop_id in seen_prop_ids:
                    prop_id = f"{theme}__{obj.stem}"
                seen_prop_ids.add(prop_id)

                w = round((bmax[0] - bmin[0]) * args.scale, 3)
                h = round((bmax[1] - bmin[1]) * args.scale, 3)
                d = round((bmax[2] - bmin[2]) * args.scale, 3)
                cat = infer_category(obj.stem)

                props.append({
                    "id": prop_id,
                    "theme": theme,
                    "category": cat,
                    "canSit": cat == "seating",
                    "canSleep": cat == "bed",
                    "objPath": rel_posix(obj, root),
                    "textures": theme_texs,
                    "size": {"w": w, "h": h, "d": d},
                    "vertexCount": v_count,
                })

    # 3. Also collect base sets under arts/models/furni/<theme>/<item>/*.obj
    arts_furni = root / "arts" / "models" / "furni"
    arts_tex_dir = root / "arts" / "[uc]texture"
    arts_texs = sorted(arts_tex_dir.glob("*.png")) if arts_tex_dir.is_dir() else []
    if arts_furni.is_dir():
        for theme_dir in sorted(p for p in arts_furni.iterdir() if p.is_dir()):
            theme = theme_dir.name
            theme_key = theme.split("_")[0].lower()
            matched_texs = [
                rel_posix(t, root)
                for t in arts_texs
                if theme_key in t.stem.lower() and "_furni_" in t.stem.lower()
            ]
            for obj in sorted(theme_dir.rglob("*.obj")):
                if SKIP_OBJ_RE.search(obj.stem):
                    continue
                parsed = parse_obj_bounds(obj)
                if not parsed:
                    continue
                v_count, bmin, bmax = parsed
                prop_id = obj.stem
                if prop_id in seen_prop_ids:
                    prop_id = f"{theme}__{obj.stem}"
                seen_prop_ids.add(prop_id)

                w = round((bmax[0] - bmin[0]) * args.scale, 3)
                h = round((bmax[1] - bmin[1]) * args.scale, 3)
                d = round((bmax[2] - bmin[2]) * args.scale, 3)
                cat = infer_category(obj.stem)

                props.append({
                    "id": prop_id,
                    "theme": theme,
                    "category": cat,
                    "canSit": cat == "seating",
                    "canSleep": cat == "bed",
                    "objPath": rel_posix(obj, root),
                    "textures": matched_texs,
                    "size": {"w": w, "h": h, "d": d},
                    "vertexCount": v_count,
                })

    cat_counts = Counter(p["category"] for p in props)
    themes_map: dict[str, list[str]] = defaultdict(list)
    for p in props:
        themes_map[p["theme"]].append(p["id"])

    catalog = {
        "sourceRoot": str(root),
        "defaultScale": args.scale,
        "stats": {
            "totalProps": len(props),
            "totalThemes": len(themes_map),
            "totalFloors": len(floors),
            "totalWalls": len(walls),
            "categories": dict(cat_counts.most_common()),
        },
        "floors": floors,
        "walls": walls,
        "props": props,
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(catalog, indent=2), encoding="utf-8")

    # Compact summary for LLM prompting (theme list + category counts)
    summary_path = args.out.with_name(args.out.stem + "_summary.json")
    summary = {
        "stats": catalog["stats"],
        "themes": {t: {"count": len(ids), "sampleIds": ids[:6]} for t, ids in sorted(themes_map.items())},
    }
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print(f"Wrote {args.out} ({len(props)} props across {len(themes_map)} themes, {len(floors)} floors, {len(walls)} walls)")
    print(f"Wrote {summary_path}")
    print("Categories:", dict(cat_counts.most_common()))


if __name__ == "__main__":
    main()
