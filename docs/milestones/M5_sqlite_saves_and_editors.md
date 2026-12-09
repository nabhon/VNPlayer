# Milestone 5: SQLite Persistence, Save Slots & Content Editors

## Objective
Persist all playthrough state in **SQLite (`bun:sqlite`)** so timelines survive server restarts, add rolling timeline memory for long-running sessions, and provide in-app editors for creating custom characters and locations.

---

## Scope & Deliverables

### 1. SQLite Database Layer (`server/src/db/`)
- `connection.ts`: Opens `data/saves/vnplayer.sqlite` with `WAL` mode and `PRAGMA foreign_keys = ON`, running idempotent schema migrations from [DATA_SCHEMA.md](../DATA_SCHEMA.md).
- `queries.ts`: Typed queries for:
  - `saves` (create, list, load, update clock/location, delete)
  - `character_states` (upsert mood, energy, affection, face/base overrides)
  - `chat_messages` (append user/assistant turns with `beats_json` and timeline stamps; fetch history)
  - `character_memories` (read/update rolling summary)
  - `app_settings` (persist provider config and active save ID)

### 2. Rolling Timeline Memory
- Optional "Summarize History" action (or automatic trigger every N turns) that condenses older `chat_messages` into `character_memories.summary` with date/time markers.

### 3. Save / Load Drawer (`client/src/components/drawers/SaveDrawer.tsx`)
- Create new save slot (choose player name & starting location).
- List existing saves showing save name, Day/Time, current Location, and last updated timestamp.
- Load or delete saves cleanly.

### 4. In-App Content Editors
- **Character Editor (`Editors/CharacterEditor.tsx`):**
  - Form for structured attributes: `gender`, `species`, `age`, `height`, `weight`, `eyeColor`, `hairColor`, `hairStyle`, `likes`, `dislikes`, `personality`, `speechStyle`, `backstory`.
  - **2-Layer WebP Sprite Slots:** Upload `.webp` files directly into constant slots:
    - `base`: `default`, `1`, `2`, `3` (with optional outfit label text for each)
    - `face`: `neutral`, `happy`, `blush`, `surprise`, `annoy`, `mad`, `cry`
    - Instant live 2-layer preview (missing faces previewing the automatic `neutral` fallback).
  - **Simple Routine Editor:** Add/edit/remove schedule rows (`days`, `from`, `to`, `locationId`, `base`).
- **Location Editor (`Editors/LocationEditor.tsx`):**
  - Edit location name & description and upload a single background `.webp`.
  - **Visual Slot Placer:** Click directly on the background preview to place/move/resize NPC anchor slots (`xPercent`, `yPercent`, `scale`).

---

## Verification & Test Plan

### Automated (`bun test`)
- SQLite integration tests (using an in-memory `:memory:` DB):
  - Creating a save, advancing clock, updating character mood, and inserting chat turns persist and reload identically.
  - Deleting a save cascades and removes its `character_states`, `chat_messages`, and `character_memories`.
- Asset upload endpoint validates `.webp` files and writes to the exact constant key filenames (`base/default.webp`, `face/happy.webp`, etc.).

### Manual Browser Check
1. Play a few turns, advance time to Day 2, and note an NPC's updated mood and chat log.
2. Restart the Bun server and refresh the browser → load the save → verify Day 2, exact clock, NPC mood, and chat history are restored.
3. Open **Character Editor** → create a new character with structured attributes, upload `base/default.webp` + `face/neutral.webp` + `face/happy.webp`, add a routine for the current time/location → return to Roam Mode and immediately see and talk to the new character.
