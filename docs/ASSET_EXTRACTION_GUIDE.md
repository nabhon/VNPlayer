# Arknights PC Asset Extraction Guide

This guide covers extracting **Spine SD chibis**, **AVG talk sprites**, and **3D dorm furniture/floor textures** from the Arknights PC client using the bundled `tools/Ark-Unpacker` and importing them into VNPlayer.

> **Note:** `data/*` (except starter assets) and unpacked output folders are gitignored so raw game dumps never bloat the repository.

---

## 1. Prerequisites & Setup

`Ark-Unpacker` requires **Python 3.10 – 3.12** and Poetry:

```powershell
cd tools\Ark-Unpacker
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install poetry
poetry install
```

Launch the interactive CLI anytime from `tools\Ark-Unpacker`:

```powershell
poetry run python Main.py
```

---

## 2. Where PC Client Assets Live

On the Yostar PC client, most downloadable assets live under **`PersistentData\Bundles\`** rather than `StreamingAssets`:

```text
<GameInstall>\Arknights_EN\Arknights_Data\PersistentData\Bundles\
├── chararts\        # Operator art & Building Spine SDs (Option 5)
├── skinpack\        # Alternate outfit Spine SDs (Option 5)
├── avg\             # Story / talk sprites & CGs (Option 2 + 3)
└── building\diy\    # 3D dorm furniture (.obj), floor/wall textures (Option 2)
```

---

## 3. Extracting Spine SD Chibis (3D Roam Mode)

1. Run `poetry run python Main.py` and select **`5` (Custom Spine Export / 自定义 Spine 模型导出)**.
2. **Input directory:** `<Bundles>\chararts` (or `<Bundles>\skinpack` for skins).
3. **Output directory:** e.g. `D:\Develop\akresource\spine_sd`.
4. **Group by source:** `y`.
5. Look inside `<output>\<char_code>\Building\build_char_*\` — each folder contains `.skel`, `.atlas`, and `.png` (Spine `3.8.99`).

### Importing into VNPlayer
- **Batch import (mapped characters):**
  ```powershell
  python scripts/import_ak_sd.py --src D:\Develop\akresource\spine_sd
  ```
- **Single character (manual):**
  Copy the 3 files (`*.skel`, `*.atlas`, `*.png`) into:
  ```text
  data/characters/<charId>/sprites/sd/
  ```
  *(Do not rename the `.png` file — `.atlas` references it by exact filename.)*

`server/src/loaders/dataLoader.ts` auto-discovers `sprites/sd/` on startup with no code changes needed.

---

## 4. Extracting Talk / AVG Sprites (`VNStage`)

1. Run `poetry run python Main.py` and select **`2` (Custom Resource Unpack / 自定义资源解包)**.
2. **Input directory:** `<Bundles>\avg` (or `<Bundles>\avg\characters`).
3. **Resource types:** `i` (Images).
4. **Output directory:** e.g. `D:\Develop\akresource\avg_raw`.
5. If the output contains split `name.png` + `name[alpha].png` pairs, run **`3` (Custom Image Merge / 自定义图片合并)** on `D:\Develop\akresource\avg_raw` → `D:\Develop\akresource\avg_merged`.
6. Convert & sort into character WebP folders:
   ```powershell
   python scripts/sort_ak_characters.py --src D:\Develop\akresource\avg_merged --quality 95
   ```

---

## 5. Extracting 3D Dorm Furniture & Floor Textures

1. Run `poetry run python Main.py` and select **`2` (Custom Resource Unpack / 自定义资源解包)**.
2. **Input directory:** `<Bundles>\building\diy`.
3. **Resource types:** `imj` (Images + `.obj` Meshes + TypeTree JSON).
4. **Output directory:** e.g. `D:\Develop\akresource\building_scrape`.
5. Generate the searchable prop & texture catalog:
   ```powershell
   python scripts/build_furniture_catalog.py --src D:\Develop\akresource\building_scrape --out D:\Develop\akresource\furniture_catalog.json
   ```
   This outputs `furniture_catalog.json` (with scaled bounding boxes, matched textures, `canSit`, `canSleep`) and `furniture_catalog_summary.json`.

### Generating and reviewing Roam rooms

Run from the repository root with Python 3.10+, Pillow, NumPy, Bun and the client dependencies installed. Keep the extracted `TT_*.json` files beside their meshes. The scripts default to the sibling `akresource` directory. Both commands accept `--catalog-dir` for another catalog location.

```powershell
python scripts/generate_roam3d.py --analyze
python scripts/generate_roam3d.py --all --dry-run
python scripts/generate_roam3d.py --all
python scripts/generate_roam3d.py --validate --report data/roam3d-usage.json
python scripts/preview_roam3d.py
python scripts/preview_roam3d.py --models "plant|bonsai" --page 1 --output data/plants.html
python scripts/preview_roam3d.py --floors --output data/floors.html
python scripts/test_roam3d.py
```

Open `data/roam3d-preview.html` in a WebGL browser for the generated rooms. The model query searches prefab IDs and themes with a regular expression, 60 results per page. The sheets embed the assets and use the same Three.js loader and floor mapping as the game.

- `scripts/roam3d_catalog.py` follows each prefab's child transforms, mesh filters and material references to its main texture. It skips ambiguous submeshes and helpers. Older standalone art meshes fall back to the theme's first numbered atlas. The index is cached in `data/roam3d-index.json` and rebuilt when the catalog, type tree timestamps or indexer change.
- `scripts/roam3d_rooms.py` contains reviewed furniture roles and anchors. `scripts/roam3d_selection.py` specifies preferred themes, footprint ranges and floor families. The generator compares the bottom of the reference image with the usable strip of each candidate floor and penalizes repeated assets. The room composition itself is authored by hand.
- `--location greenhouse` writes just that location. All rooms are planned in stable order so reuse penalties are consistent. The generator checks transformed bounds and waypoint access before deployment. It preserves the original Doctor's Office props and waypoints, replacing generated extras. In other rooms it replaces `scene3d`. It does not delete old files from `props/`.
- Git tracks location configs, background PNGs and the referenced OBJ and PNG files under each room's `props/` directory. The extracted resource library is needed only to rebuild the rooms. Local saves, preview sheets and the generated catalog index stay out of Git.

### Adding Props to a Location (`scene3d`)
1. Copy the desired `.obj` and `.png` files into `data/locations/<locId>/props/`.
2. Add a `"scene3d"` block to `data/locations/<locId>/location.json`:
   - `props`: `{ id, objUrl, textureUrl, x, y?, z, scale, rotY?, matrix?, cutout?, parts? }`
     - `parts` holds additional `{ objUrl, textureUrl, matrix?, cutout? }` meshes. Each optional matrix is a column-major 4×4 transform. All parts share one centered pivot and obstacle.
     - `arts/models/furni/` meshes (`furni_s1_*`) use `scale` around **`34`**
     - `prefabs/furnitures/` meshes (`furni_office_*`, etc.) are in centimeters and use `scale` around **`0.34`**
   - `waypoints`: `{ id, x, z, y?, facing?, anim?: "Relax" | "Sit" | "Sleep" }`
