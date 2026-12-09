# Milestone 2: World Clock, Routine Engine & Roam Mode

## Objective
Implement the persistent Date & Time system, simple NPC schedules, and the playable **Roam Mode** UI where characters appear randomly in empty background slots of their scheduled location.

---

## Scope & Deliverables

### 1. World Clock Engine (`server/src/engine/clock.ts`)
- Pure functions operating on `{ day, weekdayIndex, minuteOfDay }`:
  - `advanceClock(clock, minutes)` — handles midnight rollover, increments `day`, wraps `weekdayIndex` (`0..6`).
  - `sleepUntilMorning(clock, wakeMinute = 480)` — jumps to next day at `08:00`.
  - `getTimePeriod(minuteOfDay)` → `"morning" | "afternoon" | "evening" | "night"`.
  - `formatTime(minuteOfDay)` → `"HH:MM"` (`"08:30"`).

### 2. Simple Routine & Random Slot Resolver (`server/src/engine/routine.ts`)
- Given `(characters, location, clock, characterStates)`:
  - Matches each character's active `RoutineBlock` (`days`, `from`, `to`, `locationId`, optional `base`).
  - Filters characters scheduled to be in `location.id`.
  - Places each present NPC into a **random empty slot** from `location.slots` so NPCs never collide or overlap.
  - Resolves display `base` (routine's `base` or `"default"`) and `face` (current `face` or `"neutral"`).

### 3. World State API (`server/src/routes/world.ts`)
- `GET /api/world/scene` → returns `{ clock, location, allLocations, presentNpcs }`.
- `POST /api/world/move` `{ targetLocationId }` → moves directly to any valid location, advances clock by default travel time (e.g. `+10` minutes), returns updated scene.
- `POST /api/world/wait` `{ minutes }` and `POST /api/world/sleep` → advances clock, returns updated scene.

### 4. Roam Mode UI (`client/src/components/RoamView.tsx` & `TopHud.tsx`)
- **Top HUD:** Shows `Day X (Mon) • 08:30 • Morning`, current Location name, and Wait (`+30m`, `+1h`) / Sleep buttons.
- **Roam Stage:**
  - Displays the location's single `.webp` background.
  - Renders each present NPC at their randomly assigned empty anchor slot using `<SpriteRenderer />`.
  - Hover highlight + nameplate showing character name.
  - Clicking an NPC emits `onSelectNpc(characterId)` (wired to VN Interact Mode in M3).
- **Location Bar:** Simple clickable list of all locations to travel directly (no exit graph required).

---

## Verification & Test Plan

### Automated (`bun test`)
- Clock rollover tests: `23:50 + 20m` → `Day + 1`, next weekday, `00:10`, period `"night"`.
- Routine window tests: character matches `classroom` (`base: "default"`) at `09:00` and `cafe` (`base: "1"`) at `13:00`.
- Random empty slot tests: multiple NPCs in the same location always receive distinct empty slots with zero overlap.

### Manual Browser Check
1. Open Roam Mode at `08:30` in `classroom` → confirm `hana` appears in an empty background slot wearing `default`.
2. Click `+1h` until `12:30` → confirm `hana` leaves `classroom`.
3. Click `Corner Cafe` in the location bar → confirm clock advances `+10m`, `cafe.webp` loads, and `hana` appears in a random empty slot wearing `1`.
