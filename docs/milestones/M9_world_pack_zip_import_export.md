# Milestone 9: Full World Pack (.zip) Export & Import

## Objective
Package an entire VNPlayer world — **Characters + `.webp` Sprites + Locations + `.webp` Backgrounds + Prompt Presets** — into a single portable `.zip` file that can be exported, backed up, shared, and imported back in with one click.

---

## Scope & Deliverables

### 1. World Pack `.zip` Format
```text
my_world_pack.zip
├── manifest.json            # { formatVersion: 1, name, author, description, exportedAt, counts }
├── characters/<id>/
│   ├── character.json
│   └── sprites/
│       ├── base/*.webp
│       └── face/*.webp
├── locations/<id>/
│   ├── location.json
│   └── <background>.webp
└── presets/<id>.json
```

### 2. Server Export & Import API (`server/src/routes/packs.ts`)
- **Export (`POST /api/packs/export`):**
  - Accepts optional selection filters (`packName`, `characterIds[]`, `locationIds[]`, `presetIds[]` — defaults to exporting everything).
  - Bundles selected JSON configs and `.webp` assets + generated `manifest.json` into a valid `.zip` buffer and streams it as `application/zip`.
- **Import Preview (`POST /api/packs/inspect`):**
  - Accepts a `.zip` upload, validates `manifest.json` and safe paths (preventing zip-slip path traversal), and returns a preview of what's inside + which IDs conflict with existing local data.
- **Import Apply (`POST /api/packs/import`):**
  - Accepts the `.zip` + conflict strategy (`skip` | `overwrite` | `rename`).
  - Extracts characters, sprites, locations, backgrounds, and presets into `data/` safely and returns a summary of imported items.

### 3. World Pack Drawer UI (`client/src/components/drawers/WorldPackDrawer.tsx`)
- Accessible from **Editors** (or a **Packs** button in `TopHud`):
  - **Export Tab:** Enter pack name/author, toggle which characters, locations, and presets to include (Select All by default), and click **Download `.zip` Pack**.
  - **Import Tab:** Drop or pick a `.zip` file → see live preview (N characters, N locations, N presets + conflict badges) → choose `Skip` / `Overwrite` / `Rename` → click **Import World Pack** → Roam Mode immediately refreshes with the new world ready to play!

---

## Verification & Test Plan

### Automated (`bun test`)
- Export a populated temp `dataRoot` into a `.zip` buffer, import it into a completely empty temp `dataRoot`, and verify `loadAllGameData` loads identical characters, `.webp` sprites, locations, `.webp` backgrounds, and presets.
- Conflict strategy tests verify `skip` preserves existing files, `overwrite` replaces them, and `rename` creates a suffixed copy.
- Security test verifies a malicious `.zip` containing `../evil.txt` is rejected cleanly with `400`.

### Manual Browser Check
1. Open **World Packs** → click **Download `.zip` Pack** and verify the downloaded `.zip` contains `manifest.json`, characters, locations, presets, and `.webp` assets.
2. Import the `.zip` with `Rename` mode → verify the duplicated characters/locations appear immediately in Roam Mode and Editors.
