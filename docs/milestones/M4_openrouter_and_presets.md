# Milestone 4: OpenRouter Integration & SillyTavern-Style Preset Editor

## Objective
Connect real LLMs starting with **OpenRouter** (using an OpenAI-compatible adapter so any provider/model can be configured), implement the ordered **SillyTavern-style Prompt Builder**, and build a full **Preset Editor** UI with sampler controls, reorderable prompt blocks, and a live Prompt Inspector.

---

## Scope & Deliverables

### 1. OpenAI-Compatible Provider (`server/src/providers/openai.ts`)
- Supports any OpenAI-compatible `/chat/completions` endpoint:
  - Default `baseUrl`: `https://openrouter.ai/api/v1`
  - Configurable `model` and `apiKey` (via `.env` `OPENROUTER_API_KEY` or saved settings).
  - Optional OpenRouter headers (`HTTP-Referer`, `X-Title`).
- Passes preset sampler parameters (`temperature`, `top_p`, `min_p`, `frequency_penalty`, `presence_penalty`, `max_tokens`).
- Supports both `controlMode: "tags"` and `controlMode: "tools"` (universal `deliver_vn_turn` tool using `FACE_KEYS` and `BASE_KEYS`).

### 2. SillyTavern-Style Prompt Builder (`server/src/engine/prompt.ts`)
- Renders ordered `PromptBlock[]` from the active preset with template variable substitution:
  - Timeline & World: `{{day}}`, `{{weekday}}`, `{{time}}`, `{{period}}`, `{{locationName}}`, `{{locationDescription}}`, `{{nearbyNpcs}}`
  - Character Structured Profile: `{{char}}`, `{{user}}`, `{{gender}}`, `{{species}}`, `{{age}}`, `{{height}}`, `{{weight}}`, `{{eyeColor}}`, `{{hairColor}}`, `{{hairStyle}}`, `{{likes}}`, `{{dislikes}}`, `{{personality}}`, `{{speechStyle}}`, `{{backstory}}`
  - State & Sprites: `{{mood}}`, `{{energy}}`, `{{affection}}`, `{{statusNote}}`, `{{baseLabels}}`, `{{maxBeats}}`, `{{memorySummary}}`
- Inserts `chat_history` at the exact position of the `history` block in the preset.
- Supports custom `post_history` / `prefill` blocks for tone steering, format enforcement, or bypass instructions.

### 3. Preset & Provider Routes (`server/src/routes/config.ts`)
- `GET /api/presets`, `POST /api/presets`, `PUT /api/presets/:id`, `DELETE /api/presets/:id` (stored as JSON in `data/presets/`).
- `GET /api/provider`, `PUT /api/provider`, `POST /api/provider/test`.

### 4. SillyTavern-Style Preset Editor & Prompt Inspector UI
- **Preset Editor (`client/src/components/drawers/PresetEditor.tsx`):**
  - **Connection Tab:** Switch provider (`Mock` / `OpenRouter` / `Custom`), Base URL, Model ID, API Key, **Test Connection** button.
  - **Sampler Tab:** Sliders & numeric inputs for `temperature`, `top_p`, `min_p`, `frequency_penalty`, `presence_penalty`, `max_tokens`, and `controlMode` (`Tags` vs `Function Calling`).
  - **Prompt Manager Tab (SillyTavern-style):**
    - Ordered list of prompt blocks (`Main Prompt`, `World & Timeline`, `Character Profile`, `Timeline Memory`, `Chat History`, `Post-History / Override`, plus user-added custom blocks).
    - Toggle each block on/off, reorder blocks (drag or up/down arrows), change role (`system` / `user` / `assistant`), and edit block content with template variable hints.
  - **Preset Toolbar:** Select active preset, Save, Save As / Duplicate, Delete, Import JSON, Export JSON.
- **Prompt Inspector (`PromptInspector.tsx`):**
  - Displays the exact `messages[]` payload sent to the API and the raw response received for the last turn.

---

## Verification & Test Plan

### Automated (`bun test`)
- Prompt Builder tests verify:
  - All structured character fields (`gender`, `species`, `height`, `weight`, `eyeColor`, `hairColor`, `hairStyle`, `likes`, `dislikes`) and timeline fields resolve properly.
  - Reordering, adding, or disabling prompt blocks changes the assembled `messages[]` array accurately.
  - `chat_history` injects at the exact position of the `history` block.
- Provider payload test verifies sampler fields and optional `tools` schema serialize cleanly.

### Manual Browser Check
1. Open the **Preset Editor**, switch to OpenRouter, enter API key + model, and run **Test Connection**.
2. Adjust `temperature`, reorder or edit the `Post-History / Override` block, and save as a new preset.
3. Talk to an NPC in VN Interact Mode → confirm real AI response drives 1–3 beats and swaps `.webp` face sprites.
4. Open **Prompt Inspector** → verify exact timeline, structured attributes, and custom preset blocks were sent.
