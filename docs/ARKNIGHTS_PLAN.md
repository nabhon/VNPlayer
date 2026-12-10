# Arknights Overhaul Plan (`arknights` branch)

This document tracks the full redesign of VNPlayer into a dedicated **Arknights / Rhodes Island** visual novel and roaming experience.

---

## Phase 1: Core UI & Visual Identity Overhaul (Arknights Style)

Establish a consistent Rhodes Island tactical / industrial aesthetic across the entire UI.

- **Palette & Geometry**:
  - Charcoal / tactical obsidian surfaces (`#0a0c10`, `#12151b`, `#181c24`), crisp white primary text, muted steel secondary text, Arknights electric cyan (`#22d3ee`) and tactical amber (`#f59e0b`) accents.
  - Sharp edges, hairline 1px borders, monospace technical tags (`RHODES ISLAND`, `PRTS`, `TRUST`), removing bubbly rounded pills and navy VN frames.
- **Target Files**:
  - `client/src/index.css` — Arknights theme variables, hairline borders, tactical choice-bar accent ticks, and gradient utilities.
  - `client/src/App.tsx` — Global shell, `PRTS // INITIALIZING...` loading state, and hiding/coordinating top-right HUD icons when entering VN dialogue mode.
  - `client/src/components/FloatingHud.tsx` — Tactical Rhodes Island top-left status HUD (Sector, Day/Weekday, Shift/Period, 24h clock) and sharp monochrome top-right icon buttons (Operators, Settings).
  - `client/src/components/drawers/SettingsModal.tsx` — Restyle as a Rhodes Island System Terminal and trim generic sandbox options that conflict with strict Arknights rules.

---

## Phase 2: Arknights Dialogue UI Redesign (`VNStage`)

Rebuild the conversation screen (`client/src/components/VNStage.tsx`) to match authentic **Arknights story cutscenes**:

### 1. Bottom Black Gradient Dialogue Bar (No Box)
- Replace the floating bordered navy dialogue card with a **full-width black bar at the bottom** that **smoothly gradients out upward** into transparency (`from-black via-black/90 to-transparent`).
- **Two-column layout inside the black bar**:
  - **Left column**: Character name (muted light-gray, right-aligned to the gutter, e.g. `Exusiai` / `Amiya`), with optional subtle mood/Trust % sub-label underneath.
  - **Center/Main column**:
    - Character action (`*italicized muted*`) and crisp white spoken dialogue text directly beside the character name.
    - **Player input box integrated directly below the character text** inside the same bottom black bar (minimal dark translucent/underline tactical input aligned with the dialogue column + compact Send trigger).
  - **Right side of the black bar**: **Regen** button (compact icon/control on the right edge of the dialogue bar, alongside the beat-advance indicator when typing/advancing).

### 2. Top-Right Monochrome Icon Bar
- Move **Log**, **Memory**, and **Leave** to the **top-right** corner using clean, minimal monochrome white icons (matching Arknights' cutscene icon aesthetic):
  - **Log icon** (speech-bubble / lines icon)
  - **Memory icon** (timeline / archive icon)
  - **Leave icon** (exit / back door icon)
  - Optional subtle **Inspect** icon for prompt debugging.
- Hide the Roam-mode top-right HUD icons while in `VNStage` so the top-right corner stays clean and uncluttered.

### 3. Arknights Choice-Bar Style for Move Yes / No Options
- Replace the blue rounded move-suggestion modal card with **Arknights-style horizontal choice bars** centered over the stage:
  - Wide dark translucent horizontal bars (`bg-neutral-950/85`) with crisp thin white/light-gray borders (`border border-white/75`), subtle white edge/corner glitch-tick accents, and centered white text.
  - Displays the suggested move reason subtly above/inside, with stacked choice bars:
    - `[ Move together to <LocationName> (+10m) ]`
    - `[ Stay here ]`

---

## Phase 3: Remove Temporary Offline AI (`MockLLMProvider`)

Remove the temporary offline mock provider so all AI calls go through a real configured OpenRouter / OpenAI-compatible API.

- **Shared**: Remove `"mock"` from `ProviderKind` in `shared/src/preset.ts`.
- **Server**:
  - Delete `server/src/providers/mock.ts`.
  - Update `server/src/engine/configManager.ts` to default to `"openrouter"`, auto-migrate any saved `"mock"` config to `"openrouter"`, and remove `MockLLMProvider` instantiation.
  - Ensure `server/src/providers/openai.ts` returns a clear, user-friendly configuration error if the API key or model is missing.
- **Client**: Remove the Mock/Offline option from `PresetEditor.tsx` (AI Settings) and show an inline warning if no API key is set.
- **Tests**: Update `server/tests/` to inject a test `customProviderOverride` instead of relying on `kind: "mock"`.

---

## Phase 4: Single Arknights Prompt Preset

Lock the prompt system to **one dedicated Arknights preset** instead of managing multiple arbitrary presets.

- **Data**:
  - Replace `data/presets/default_vn.json` with a single `data/presets/arknights.json` preset built for Rhodes Island / Terra roleplay (default player persona = **Doctor**, Arknights world tone, `<beat>` formatting, `<state mood="..." trust_delta="..." />`).
- **Server**:
  - Lock `configManager.ts` and `routes/config.ts` to the single `arknights` preset (remove preset creation, switching, and deletion; allow editing sampler/context parameters).
  - Update `server/src/engine/prompt.ts` to inject Arknights Operator template variables (`{{faction}}`, `{{race}}`, `{{operatorClass}}`, `{{infectionStatus}}`, `{{trust}}`, etc.).
  - Update `server/src/engine/parser.ts` to parse `trust_delta` / `trustDelta`.
- **Client**:
  - Streamline `PresetEditor.tsx` into **PRTS // AI Settings** (API Connection, Sampler & Context Budget, and single Arknights prompt viewer/editor without multi-preset dropdowns or delete buttons).

---

## Phase 5: Arknights Operator Information & Trust % System

Adapt character data and the character tracker to match **Arknights Operator Files**.

- **Trust % (replaces Affection)**:
  - Rename `affection` / `affectionDelta` → `trust` / `trustDelta` across `shared/`, `server/`, and `client/`.
  - Display as `TRUST XX%` with a clean Arknights cyan/amber bar (replacing pink hearts).
  - Scale: **0%–200%** (authentic Arknights Trust cap, or 0%–100% if preferred).
- **Operator Profile Fields** (`shared/src/character.ts`):
  - Codename (`name`), Faction/Affiliation (`faction`), Class & Branch (`operatorClass`, `branch`), Race (`race`, replacing `species`), Infection Status / Oripathy (`infectionStatus`), Combat Experience, Place of Birth, Height, Personality, Speech Style, Archive/Backstory.
- **UI**:
  - Redesign `CharacterTrackerModal.tsx` into an **Operator Personnel Terminal** displaying Codename, Faction, Class, current Sector, Mood, **Trust %**, and Morale (replacing generic Energy).
  - Update `ContentEditor.tsx` to match Arknights Operator fields and restrict generic sandbox controls.

---

## Phase 6: Navigation UI & Strict Rule-Based World Navigation

Replace the flat bottom travel bar with a structured **Rhodes Island Sector Navigation** UI and enforce stricter movement rules.

- **Strict Navigation Rules** (`shared/src/location.ts`, `server/src/engine/worldState.ts`):
  - Add `sector` / `deck`, `connectedLocationIds` (adjacency graph so movement follows actual Rhodes Island corridors/hubs), configurable `travelMinutes`, and optional `accessHours` / restriction rules.
  - Enforce valid destinations server-side in `/api/world/move` and filter `{{availableLocations}}` sent to the AI so characters only suggest valid moves.
- **Navigation UI** (`client/src/components/RoamView.tsx`):
  - Remove the bulky bottom travel bar.
  - Replace with a **floating trigger button on the bottom-right** (Arknights tactical icon/button).
  - When clicked, expands/opens a clean **list of circular location previews** — each circle displays a cropped **preview of the location's background image** (`backgroundUrl`) with its **location name** (plus current-location highlight, travel time badge like `+10m`, present Operator count dot, and locked/dimmed state if restricted by strict navigation rules).
  - Clicking outside or pressing the toggle closes the list cleanly so the scene stays unobstructed.
  - Disable/remove Free Random Roaming & Shuffle where strict routine rules apply.

---

## Phase 7: Time Skip Controls Redesign

Replace the `+30m / +1h / Sleep` pills under the clock with an Arknights-style **Time / Shift Control** widget.

- **UI** (`client/src/components/FloatingHud.tsx`):
  - Compact tactical time-advance menu attached to the clock HUD:
    - Quick wait increments (`+15m`, `+30m`, `+1h`)
    - **Next Shift** skip (*Morning 08:00*, *Afternoon 12:00*, *Evening 17:00*, *Night 21:00*)
    - **Rest / Next Day** (optionally restricted to Quarters / Doctor's Office)
- **Server** (`server/src/engine/clock.ts`, `server/src/routes/world.ts`):
  - Add `skipToPeriod` endpoint/action and optional location validation for resting.

---

## Phase 8: Morale Drain & Rest System

Balance AI-driven Morale drain with meaningful, non-AI Dormitory & Overnight Rest recovery.

- **AI-Driven Morale Drain**:
  - Parse `morale_delta` / `moraledelta` alongside `energy_delta` in `server/src/engine/parser.ts` (and `moraleDelta` in tool calls).
  - Expose `{{morale}}` and `{{moraleStatus}}` (`Energized`, `Steady`, `Fatigued`, `Exhausted`) in `server/src/engine/prompt.ts`.
- **Dormitory / Rest-Sector Passive Recovery (`+5% / hour`)**:
  - Operators in any sector marked `isRestLocation: true` (by schedule or manual rest assignment) recover ~`+5%` Morale per hour as time passes (`Wait`, `Move`, `Skip Shift`), keeping recovery gradual rather than instant.
- **Overnight Rest Recovery (`+35%` baseline / `+50%` in Dormitory)**:
  - `Rest Until Next Day` (and cross-day shift skips) restore `+35%` Morale baseline or `+50%` if resting in a Dormitory/Rest sector (clamped to `100%`), auto-releasing rested Operators at `100%`.
- **Manual Rest Assignment (`POST /api/world/rest-assign`)**:
  - Doctor can assign fatigued Operators to a Rest/Dormitory sector (or return them to duty) directly from the Operator Tracker (`CharacterTrackerModal.tsx`), and flag sectors as Rest/Dormitory locations in `ContentEditor.tsx`.

---

## Verification Checklist
- [ ] TypeScript check (`tsc --noEmit`) passes across `shared`, `server`, and `client`.
- [ ] `bun test` passes all server tests after backend changes.
- [ ] Visual review of Roam HUD, VN Dialogue black gradient bar, top-right monochrome icons, Arknights Move choice bars, Operator Terminal, Navigation Map, and Time Skip controls on desktop and mobile viewports.
