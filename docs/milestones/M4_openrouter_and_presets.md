# Milestone 4: OpenRouter Integration & SillyTavern-Style Presets

## Objective
Connect real LLMs starting with **OpenRouter** (using an OpenAI-compatible adapter so any provider/model can be configured), implement the ordered **SillyTavern-style Prompt Builder**, and add a UI drawer for presets, sampler tuning, and live prompt inspection.

---

## Scope & Deliverables

### 1. OpenAI-Compatible Provider (`server/src/providers/openai.ts`)
- Supports any OpenAI-compatible `/chat/completions` endpoint:
  - Default `baseUrl`: `https://openrouter.ai/api/v1`
  - Configurable `model` (e.g. `anthropic/claude-3.5-sonnet`, `deepseek/deepseek-chat`, `google/gemini-2.5-flash`, or local Ollama `http://localhost:11434/v1`).
  - Configurable `apiKey` (via `.env` `OPENROUTER_API_KEY` or saved settings).
  - Optional OpenRouter headers (`HTTP-Referer`, `X-Title`).
- Passes preset sampler parameters (`temperature`, `top_p`, `min_p`, `frequency_penalty`, `presence_penalty`, `max_tokens`).
- Supports both `controlMode: "tags"` (standard chat completion) and `controlMode: "tools"` (sends `deliver_vn_turn` function schema).

### 2. SillyTavern-Style Prompt Builder (`server/src/engine/prompt.ts`)
- Renders ordered `PromptBlock[]` from the active preset with template variable substitution:
  - `{{char}}`, `{{user}}`, `{{day}}`, `{{weekday}}`, `{{time}}`, `{{period}}`
  - `{{locationName}}`, `{{locationDescription}}`, `{{nearbyNpcs}}`
  - `{{appearance}}`, `{{personality}}`, `{{speechStyle}}`, `{{backstory}}`, `{{activity}}`
  - `{{mood}}`, `{{energy}}`, `{{affection}}`, `{{statusNote}}`
  - `{{allowedFaces}}`, `{{allowedBases}}`, `{{maxBeats}}`, `{{memorySummary}}`
- Inserts `chat_history` at the exact position of the `history` block in the preset.
- Supports optional `post_history` / `prefill` blocks so users can tune style, formatting compliance, or custom overrides just like SillyTavern.

### 3. Preset & Provider Routes (`server/src/routes/config.ts`)
- `GET /api/presets`, `POST /api/presets`, `PUT /api/presets/:id`, `DELETE /api/presets/:id` (stored as JSON in `data/presets/`).
- `GET /api/provider`, `PUT /api/provider` (switch between `mock`, `openrouter`, or custom endpoint).
- `POST /api/provider/test` (quick connectivity check).

### 4. Preset Drawer & Prompt Inspector UI
- **API / Provider Drawer (`PresetDrawer.tsx`):**
  - Switch provider (`Mock` / `OpenRouter` / `Custom OpenAI-Compatible`), Base URL, Model ID, API Key.
  - Sliders for `temperature`, `top_p`, `min_p`, `frequency_penalty`, `presence_penalty`, `max_tokens`.
  - Toggle `controlMode` (`Tags — Best for RP` vs `Function Calling`).
  - Edit, enable/disable, and reorder prompt blocks; save/duplicate presets.
- **Prompt Inspector (`PromptInspector.tsx`):**
  - Shows the exact `messages[]` array sent to the API and the raw response received for the last turn — essential for tuning presets and debugging model behavior.

---

## Verification & Test Plan

### Automated (`bun test`)
- Prompt Builder unit tests verify:
  - All `{{variables}}` resolve accurately from `WorldClock`, `Location`, `Character`, and `CharacterRuntimeState`.
  - Reordering or disabling blocks changes the output `messages[]` array as expected.
  - `chat_history` injects at the exact position of the `history` block.
- Provider request payload test verifies sampler fields and optional `tools` schema are serialized properly.

### Manual Browser Check
1. Open the Preset Drawer, switch provider from `Mock` to `OpenRouter`, enter API key and model, and click **Test Connection**.
2. Adjust `temperature` and edit the `post_history` block, then save as a custom preset.
3. Talk to an NPC in VN Interact Mode → confirm real AI response drives 1–3 click-to-advance beats and changes the character's `.webp` face sprite.
4. Open **Prompt Inspector** → verify the current day, time, location, mood, and allowed faces were included in the sent prompt.
