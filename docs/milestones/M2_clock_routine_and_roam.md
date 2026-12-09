# Milestone 2: World Clock, Routine Engine & Roam Mode

## Objective
Implement the persistent Date & Time system, NPC daily routines, mood defaults, and the playable **Roam Mode** UI where characters dynamically appear in the background of locations based on the current time.

---

## Scope & Deliverables

### 1. World Clock Engine (`server/src/engine/clock.ts`)
- Pure functions operating on `{ day, weekdayIndex, minuteOfDay }`:
  - `advanceClock(clock, minutes)` — handles midnight rollover, increments `day`, wraps `weekdayIndex` (`0..6`).
  - `sleepUntilMorning(clock, wakeMinute = 480)` — jumps to next day at `08:00`.
  - `getTimePeriod(minuteOfDay)` → `"morning" | "afternoon" | "evening" | "night"`.
  - `formatTime(minuteOfDay)` → `"HH:MM"` (`"08:30"`).

### 2. Routine & Slot Resolver (`server/src/engine/routine.ts`)
- Given `(characters, location, clock, characterStates)`:
  - Matches each character's active `RoutineBlock` for the current `weekday` and `minuteOfDay`.
  - Filters characters whose active block matches `location.id`.
  - Assigns each present NPC an **Anchor Slot**:
    - Respects explicit `slotId` if available.
    - Assigns an unused slot randomly (seeded or shuffled) if `slotId` is `null` or already occupied.
  - Resolves display `base` (routine's `base` unless overridden) and `face` (derived from current `mood` or `defaultFace`).

### 3. World State API (`server/src/routes/world.ts`)
- In-memory active world state (persisted to SQLite in M5, or backed by a default SQLite slot early).
- `GET /api/world/scene` → returns `{ clock, location, presentNpcs }`.
- `POST /api/world/move` `{ targetLocationId }` → validates exit, advances clock by `travelMinutes`, returns updated scene.
- `POST /api/world/wait` `{ minutes }` and `POST /api/world/sleep` → advances clock, returns updated scene.

### 4. Roam Mode UI (`client/src/components/RoamView.tsx` & `TopHud.tsx`)
- **Top HUD:** Shows `Day X (Mon) • 08:30 • Morning`, current Location name, and Wait (`+30m`, `+1h`) / Sleep buttons.
- **Roam Stage:**
  - Full-bleed location `.webp` background (switches automatically by `period` if variant exists).
  - Renders each present NPC at their assigned `(xPercent, yPercent, scale, zIndex)` anchor slot using `<SpriteRenderer />`.
  - Hover highlight + nameplate tooltip showing character name and current activity (e.g. `"Hana — Attending morning lecture"`).
  - Clicking an NPC emits `onSelectNpc(characterId)` (wired to VN Interact Mode in M3).
- **Navigation Bar:** Clickable exit buttons showing destination name and travel time (`Walk to Cafe • 10m`).

---

## Verification & Test Plan

### Automated (`bun test`)
- Clock rollover tests: `23:50 + 20m` → `Day + 1`, next weekday, `00:10`, period `"night"`.
- Routine window tests: character matches `classroom` at `09:00` (`uniform`) and `cafe` at `13:00` (`casual`).
- Slot collision tests: 2 NPCs both requesting `slotId: null` or the same slot receive distinct anchor slots without overlapping.

### Manual Browser Check
1. Open Roam Mode at `08:30` in `classroom` → confirm `hana` appears at the `desk` slot in `uniform`.
2. Click `+1h` until `12:30` → confirm `hana` leaves `classroom`.
3. Travel to `cafe` (`+10m`) → confirm clock advances, background switches, and `hana` appears in `cafe` wearing `casual`.
