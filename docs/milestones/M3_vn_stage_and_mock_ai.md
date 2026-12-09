# Milestone 3: VN Interact Mode, 3-Beat Pacing & Mock AI

## Objective
Build the complete **VN Interact Mode** with 1–3 click-to-advance dialogue beats, `*action*` vs spoken text styling, live per-beat constant `face`/`base` sprite switching, and a free **Mock AI Provider** so the full gameplay loop can be tested offline at zero API cost.

---

## Scope & Deliverables

### 1. Turn Parser & Validator (`server/src/engine/parser.ts`)
- Parses raw LLM output into a guaranteed valid `VNTurnResponse`:
  - **Tag Mode Parser:** Extracts `<beat face="..." base="...">...</beat>` blocks and `<state mood="..." affection_delta="..." />`.
    - Separates `*action*` narration from `"spoken dialogue"`.
  - **Tool Call Parser:** Normalizes `deliver_vn_turn` JSON arguments into the same `VNTurnResponse`.
  - **Guardrails:**
    - Clamps beats to `1..maxBeats` (default `3`).
    - Normalizes `face` against `FACE_KEYS` and `character.availableFaces` (falling back to `"neutral"`).
    - Normalizes `base` against `BASE_KEYS` and `character.availableBases` (falling back to current base / `"default"`).
    - Plain-text fallback: if a model ignores tags completely, splits sentences into up to 3 beats using `"neutral"`.

### 2. Mock LLM Provider (`server/src/providers/mock.ts`)
- Implements `LLMProvider` interface.
- Returns deterministic 2–3 beat responses referencing the player's input, current time/location, and cycling through constant face keys (`surprise` → `blush` → `happy`) plus a `moodUpdate`.

### 3. Chat Turn Route (`server/src/routes/chat.ts`)
- `POST /api/chat/turn` `{ characterId, message }`:
  - Calls active provider (defaults to `mock` until OpenRouter is configured in M4).
  - Parses into `VNTurnResponse`.
  - Updates character mood/face/base and advances World Clock by `+5` minutes.
  - Appends turn to conversation history and returns `{ beats, moodUpdate, worldClock }`.
- `GET /api/chat/history/:characterId` → returns recent turns for backlog display.

### 4. VN Stage UI (`client/src/components/VNStage.tsx`)
- Smooth transition from `ROAM` → `INTERACT` when clicking an NPC.
- Renders dimmed/blurred location background + centered `<SpriteRenderer />` with smooth face/base transitions.
- **VN Dialogue Box:**
  - Character nameplate + mood badge + beat indicator (`1 / 3`, `2 / 3`, `3 / 3`).
  - Distinct styling for `*action / narration*` (italic, muted) vs `"spoken dialogue"`.
  - Typewriter text reveal (clicking finishes current beat; clicking again or pressing `Space`/`Enter` advances to the next beat).
- **Input Bar:**
  - Locked while beats are playing; unlocks automatically after the final beat.
  - Includes **History Log** toggle and **Leave (Back to Roam)** button.

---

## Verification & Test Plan

### Automated (`bun test`)
- Parser handles:
  - Valid 1-beat, 2-beat, and 3-beat XML tag responses.
  - 5-beat input clamped strictly to 3 beats.
  - Unknown or missing face key falling back cleanly to `"neutral"`.
  - Raw plain text gracefully converted into beats.
  - Tool-call JSON payload normalized identically to tag output.

### Manual Browser Check
1. In Roam Mode, click an NPC to enter VN Interact Mode.
2. Type a message and press Send.
3. Step through Beats 1 → 2 → 3 with clicks/`Space`, confirming face sprites update per beat (`surprise` → `blush` → `happy`) and input unlocks after Beat 3.
4. Click **Leave** → return to Roam Mode and verify the clock advanced by 5 minutes and the NPC's mood updated.
