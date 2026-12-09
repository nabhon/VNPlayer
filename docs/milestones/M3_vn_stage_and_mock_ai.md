# Milestone 3: VN Interact Mode, 3-Beat Pacing & Mock AI

## Objective
Build the complete **VN Interact Mode** with 1–3 click-to-advance dialogue beats, `*action*` vs spoken text styling, live per-beat `face`/`base` sprite switching, and a free **Mock AI Provider** so the full gameplay loop can be tested offline without spending API credits.

---

## Scope & Deliverables

### 1. Turn Parser & Validator (`server/src/engine/parser.ts`)
- Parses raw LLM output into a guaranteed valid `VNTurnResponse`:
  - **Tag Mode Parser:** Extracts `<beat face="..." base="...">...</beat>` blocks and `<state mood="..." affection_delta="..." />`.
    - Splits `*action*` segments from spoken dialogue cleanly.
  - **Tool Call Parser:** Normalizes `deliver_vn_turn` JSON arguments into the same `VNTurnResponse`.
  - **Guardrails:**
    - Clamps beats to `1..maxBeats` (default `3`).
    - Validates every `face` and `base` against `character.sprites` (falling back safely if invalid).
    - Plain-text fallback: if a model ignores tags completely, splits sentences into up to 3 beats using the character's current `face`.

### 2. Mock LLM Provider (`server/src/providers/mock.ts`)
- Implements `LLMProvider` interface.
- Returns deterministic 2–3 beat responses referencing the player's input, current time/location, and cycling through valid faces (e.g. `surprised` → `blush` → `happy`) plus a `moodUpdate`.
- Allows testing every edge case (1-beat, 3-beat, outfit change, mood change) instantly with zero latency/cost.

### 3. Chat Turn Route (`server/src/routes/chat.ts`)
- `POST /api/chat/turn` `{ characterId, message }`:
  - Calls active provider (defaults to `mock` until OpenRouter is configured in M4).
  - Parses into `VNTurnResponse`.
  - Updates character mood/face/base and advances World Clock by `+5` minutes.
  - Appends turn to conversation history and returns `{ beats, moodUpdate, worldClock }`.
- `GET /api/chat/history/:characterId` → returns recent turns for backlog/history display.

### 4. VN Stage UI (`client/src/components/VNStage.tsx`)
- Smooth transition from `ROAM` → `INTERACT` when clicking an NPC.
- Renders dimmed/blurred location background + centered `<SpriteRenderer />` with smooth face/base crossfade.
- **VN Dialogue Box:**
  - Character nameplate + mood badge + beat indicator (`1 / 3`, `2 / 3`, `3 / 3`).
  - Distinct typography for `*action / narration*` (italic, muted) vs `"spoken dialogue"`.
  - Typewriter text reveal (clicking once finishes the current beat immediately; clicking again or pressing `Space`/`Enter` advances to the next beat).
- **Input Bar:**
  - Disabled while beats are still advancing; unlocks automatically after the final beat completes.
  - Includes **Log / History** toggle and **Leave (Back to Roam)** button.

---

## Verification & Test Plan

### Automated (`bun test`)
- Parser handles:
  - Valid 1-beat, 2-beat, and 3-beat XML tag responses.
  - 5-beat input clamped strictly to 3 beats.
  - Unknown `face="nonexistent"` falling back to `defaultFace`.
  - Raw plain text (no tags) gracefully converted into beats.
  - Tool-call JSON payload normalized identically to tag output.

### Manual Browser Check
1. In Roam Mode, click an NPC to enter VN Interact Mode.
2. Type a message and press Send.
3. Verify Beat 1 displays with its expression → click / press `Space` → Beat 2 swaps face sprite → click / press `Space` → Beat 3 swaps face sprite → input box re-enables.
4. Click **Leave** → return to Roam Mode and verify the clock advanced by 5 minutes and the NPC's mood updated.
