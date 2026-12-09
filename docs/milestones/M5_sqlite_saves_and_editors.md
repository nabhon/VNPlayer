# Milestone 5: SQLite Persistence, Save Slots & Content Editors

## Objective
Persist all playthrough state in **SQLite (`bun:sqlite`)** so timelines survive server restarts, add rolling timeline memory for long-running sessions, and provide in-app editors for creating custom characters (with `.webp` sprite uploads) and locations (with visual anchor slot placement).

---

## Scope & Deliverables

### 1. SQLite Database Layer (`server/src/db/`)
- `connection.ts`: Opens `data/saves/vnplayer.sqlite` with `WAL` mode and `PRAGMA foreign_keys = ON`, running idempotent schema migrations from [DATA_SCHEMA.md](../DATA_SCHEMA.md).
- `queries.ts`: Typed queries for:
  - `saves` (create, list, load, update clock/location, delete)
  - `character_states` (upsert mood, energy, affection, face/base overrides)
  - `chat_messages` (append user/assistant turns with `beats_json` and timeline stamps; fetch paginated history)
  - `character_memories` (read/update rolling summary)
  - `app_settings` (persist provider config and active save ID)

### 2. Rolling Timeline Memory
- Optional "Summarize History" action (or automatic trigger every N turns) that asks the active LLM to condense older `chat_messages` into `character_memories.summary` with date/time markers.
- Keeps long multi-day playthroughs consistent without exceeding model context limits.

### 3. Save / Load Drawer (`client/src/components/drawers/SaveDrawer.tsx`)
- Create new save slot (choose player name & starting location).
- List existing saves showing save name, Day/Time, current Location, and last updated timestamp.
- Load or delete saves cleanly.

### 4. In-App Content Editors
- **Character Editor (`Editors/CharacterEditor.tsx`):**
  - Edit attributes (`appearance`, `personality`, `speechStyle`, `backstory`).
  - Upload `.webp` files directly into `sprites/base/` and `sprites/face/` with instant 2-layer preview.
  - Add/edit/remove routine schedule rows (`days`, `from`, `to`, `locationId`, `slotId`, `base`, `activity`).
- **Location Editor (`Editors/LocationEditor.tsx`):**
  - Upload background `.webp` files (`default`, `morning`, `afternoon`, `evening`, `night`).
  - Connect exits and set travel minutes.
  - **Visual Slot Placer:** Click directly on the location background preview to place/drag NPC anchor slots (`xPercent`, `yPercent`, `scale`).

---

## Verification & Test Plan

### Automated (`bun test`)
- SQLite integration tests (using an in-memory `:memory:` DB):
  - Creating a save, advancing clock, updating character mood, and inserting chat turns persist and reload identically.
  - Deleting a save cascades and removes its `character_states`, `chat_messages`, and `character_memories`.
- Asset upload endpoint validates `.webp` extension and updates `character.json` / `location.json` safely.

### Manual Browser Check
1. Play a few turns, advance time to Day 2, and note an NPC's updated mood and chat log.
2. Restart the Bun server and refresh the browser → load the save → verify Day 2, exact clock, NPC mood, and chat history are restored.
3. Open **Character Editor** → create a new character, upload a `base` + `face` `.webp`, add a routine for the current time/location → return to Roam Mode and immediately see and talk to the new character.
