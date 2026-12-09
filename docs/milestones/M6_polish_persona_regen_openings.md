# Milestone 6: UI Polish, User Persona, Regenerate & Time-Gap Openings

## Objective
Clean up temporary M1/M2 scaffolding, polish the VNPlayer interface, and add core SillyTavern-style roleplay ergonomics: **User Persona**, **Regenerate Last Turn**, **Nearby NPC Awareness**, and **Time-Gap Aware NPC Openings**.

---

## Scope & Deliverables

### 1. UI Refinement & Cleanup
- Remove the temporary M1 **Sprite Lab** tab from `TopHud` and `App.tsx` (2-layer sprite preview remains integrated cleanly inside the **Character Editor**).
- Remove temporary Mock-AI placeholder hint text from the VN chat input.
- Polish `TopHud`, `RoamView`, and `VNStage` spacing, active provider/preset badge, and responsive layout.

### 2. User Persona (`shared/src/world.ts` + SQLite `saves` / `app_settings`)
- Add structured **User Persona** profile:
  - `name`, `gender`, `species`, `appearance`, `personality`, `notes`.
- Editable via a clean **Persona** drawer/tab (linked to the active save or global default).
- Injected into `prompt.ts` as `{{user}}` and `{{userPersona}}` so NPCs remember who the player is.

### 3. Regenerate & Turn Controls (`POST /api/chat/regenerate`, `DELETE /api/chat/last`)
- **Regenerate Button** on the VN dialogue box:
  - Removes the last assistant turn from SQLite, rolls back the character's previous face/mood/affection snapshot, and re-runs the AI on the last user message without duplicating history or double-advancing the clock.
- Optional **Edit / Delete Last Message** button in the Conversation Log for fixing bad outputs.

### 4. Time-Gap Aware NPC Opening (`POST /api/chat/open`)
- Track exact `last_interacted_day` and `last_interacted_minute` in `character_states` (SQLite).
- When clicking an NPC in Roam Mode to enter `VNStage`:
  - **First meeting OR time gap >= threshold** (configurable, default `90` in-game minutes / 1.5 hours): automatically calls `POST /api/chat/open` so the AI generates a fresh 1–3 beat opening greeting reflecting the current time, location, and nearby NPCs.
  - **Recent conversation (`< 90` minutes ago):** skips generating a new opening and resumes cleanly with the last assistant beat displayed as the base.

### 5. Enriched Nearby NPC Awareness
- Upgrade `{{nearbyNpcs}}` in `prompt.ts` from just names to concise context (e.g. `Gravel (mood: neutral, wearing Default Outfit)`), so even in 1-on-1 conversations an NPC naturally knows who else is in the room.

---

## Verification & Test Plan

### Automated (`bun test`)
- `POST /api/chat/regenerate` replaces the last assistant message without growing `chat_messages` count or double-advancing the clock.
- `POST /api/chat/open` triggers a generated opening when `gap >= 90` minutes or on first meeting, and returns `resume` mode when `gap < 90` minutes.
- `buildPromptMessages` injects `{{userPersona}}` and enriched `{{nearbyNpcs}}` cleanly.

### Manual Browser Check
1. Confirm **Sprite Lab** tab is gone and the HUD/VN stage look clean.
2. Set a custom **User Persona** → talk to an NPC → check **Prompt Inspector** to verify `{{userPersona}}` is included.
3. Click **Regenerate** on a reply → confirm a fresh 1–3 beat response plays without duplicating history.
4. Leave VN, click `+1h` twice (`+2h` gap), talk to the NPC again → confirm the NPC automatically greets you with a new time-aware opening.
