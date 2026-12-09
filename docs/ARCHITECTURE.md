# VNPlayer Architecture & System Design

## 1. Repository Layout

```text
VNPlayer/
├── package.json                 # Bun workspaces root ("shared", "server", "client")
├── docs/                        # Roadmap, architecture, schemas, and milestone plans
├── shared/                      # Shared TypeScript interfaces, sprite constants & validators
│   └── src/
│       ├── sprites.ts           # BASE_KEYS, FACE_KEYS, universal sprite path/fallback helpers
│       ├── character.ts         # Character, CharacterAttributes, RoutineBlock
│       ├── location.ts          # Location, AnchorSlot
│       ├── world.ts             # WorldClock, CharacterRuntimeState, SaveSlot
│       ├── preset.ts            # ProviderConfig, SamplerSettings, PromptBlock, Preset
│       └── vn.ts                # VNBeat, VNTurnResponse, RoamSceneState
├── server/                      # Bun + Hono backend
│   └── src/
│       ├── index.ts             # Hono app bootstrap + static /assets serving
│       ├── db/
│       │   ├── connection.ts    # bun:sqlite init, WAL mode, migrations
│       │   └── queries.ts       # CRUD for saves, world state, character state, chat logs
│       ├── loaders/
│       │   └── dataLoader.ts    # Reads data/characters, data/locations, data/presets + scans available sprites
│       ├── engine/
│       │   ├── clock.ts         # Date/time arithmetic & time-of-day periods
│       │   ├── routine.ts       # Resolves NPC location, base outfit, and random empty slot
│       │   ├── prompt.ts        # SillyTavern-style ordered prompt assembly
│       │   └── parser.ts        # Parses structured tags / tool calls into 1-3 VNBeats
│       ├── providers/
│       │   ├── types.ts         # LLMProvider interface
│       │   ├── mock.ts          # Deterministic local provider for offline/free testing
│       │   └── openai.ts        # OpenRouter & OpenAI-compatible HTTP client
│       └── routes/
│           ├── assets.ts        # GET characters, locations, presets
│           ├── world.ts         # GET state, POST move, POST wait/sleep
│           ├── chat.ts          # POST turn, GET history
│           ├── saves.ts         # Save/load/list/delete save slots
│           └── config.ts        # Provider & preset CRUD
├── client/                      # Vite + React + TypeScript + Tailwind CSS
│   └── src/
│       ├── api/                 # Typed fetch wrappers for /api/*
│       ├── stores/              # Game state store (ROAM vs INTERACT, beat queue, HUD)
│       ├── components/
│       │   ├── SpriteRenderer.tsx   # 2-layer .webp compositor (base + face) with fallback
│       │   ├── RoamView.tsx         # Single location BG, clickable NPC slots, location travel list
│       │   ├── VNStage.tsx          # Centered sprite, 1-3 beat dialogue box, input bar
│       │   ├── TopHud.tsx           # Day, weekday, clock, period, location, quick menus
│       │   └── drawers/
│       │       ├── PresetEditor.tsx     # SillyTavern-style prompt block & sampler editor
│       │       ├── PromptInspector.tsx  # View exact sent messages & raw AI response
│       │       ├── SaveDrawer.tsx       # Save/load slots
│       │       └── Editors/             # Character & Location editors (M5)
└── data/                        # Local user-editable content & saves
    ├── characters/<charId>/
    │   ├── character.json
    │   └── sprites/
    │       ├── base/*.webp      # default.webp, 1.webp, 2.webp, 3.webp
    │       └── face/*.webp      # neutral.webp, happy.webp, blush.webp, surprise.webp, annoy.webp, mad.webp, cry.webp
    ├── locations/<locId>/
    │   ├── location.json
    │   └── <background>.webp    # Single background image per location
    ├── presets/*.json           # SillyTavern-style prompt + sampler presets
    └── saves/vnplayer.sqlite    # Local SQLite DB (gitignored)
```

---

## 2. Core Game Loop & States

VNPlayer has two primary gameplay states controlled on the client and backed by the server's persistent world state:

### State 1: `ROAM`
1. Client fetches `GET /api/world/scene` for the active save.
2. Server checks the current `WorldClock` (`day`, `weekday`, `hour`, `minute`) and runs the **Routine Engine** across all characters.
3. For every character whose active routine block matches the player's `currentLocationId`:
   - Uses the routine's `base` key (`"default"`, `"1"`, etc.) and the character's current `face` key (falling back to `"neutral"`).
   - Randomly assigns an **empty Anchor Slot** from `location.slots` so NPCs never stack on top of each other.
4. Client renders the location's single `.webp` background, places each present NPC at their assigned slot, and shows a direct **Locations** travel bar (click any location to move there, advancing the clock by a default travel time such as `+10m`) plus Wait/Sleep controls.
5. Clicking an NPC switches the client to `INTERACT` with that `characterId`.

### State 2: `INTERACT` (VN Dialogue)
1. Client loads the character's recent chat history and displays the character centered on screen using `<SpriteRenderer characterId={id} base={currentBase} face={currentFace} />`.
2. Player enters text and submits `POST /api/chat/turn`.
3. Server executes the turn pipeline:
   - Loads active `Preset` + `ProviderConfig` + `WorldClock` + `Character` + `CharacterRuntimeState` + recent messages + rolling summary.
   - Builds the ordered prompt via `prompt.ts` (injecting date/time, location, structured character attributes, mood, and the universal `base`/`face` keys).
   - Calls the active LLM provider (`mock` or `openai`/OpenRouter).
   - Parses the response via `parser.ts` into a validated `VNTurnResponse` containing **1 to 3 `VNBeat`s** plus optional `moodUpdate`.
   - Advances the World Clock (e.g., `+5` minutes per exchange), updates `CharacterRuntimeState` in SQLite, and stores the user + assistant messages in SQLite.
   - Returns `{ beats, moodUpdate, worldClock, debug? }` to the client.
4. Client queues the `beats` array:
   - Displays Beat 1 → updates `face` (and `base` if changed) → renders `*action*` and `"dialogue"` with typewriter effect.
   - Player clicks or presses `Space` → advances to Beat 2 → click/Space → Beat 3.
   - Once the final beat finishes, the chat input unlocks for the player's next message (or player clicks **Leave** to return to `ROAM`).

---

## 3. Universal 2-Layer WebP Sprite Compositor

- Every character's `base/*.webp` and `face/*.webp` assets share the same canvas aspect ratio and dimensions (e.g., `1024×1536`).
- Constant keys (`BASE_KEYS = ["default", "1", "2", "3"]`, `FACE_KEYS = ["neutral", "happy", "blush", "surprise", "annoy", "mad", "cry"]`) allow one universal resolver function across every character:
  - `resolveFaceSprite(character, face)` → returns `face` if that `.webp` exists for the character, otherwise falls back to `"neutral"`.
  - `resolveBaseSprite(character, base)` → returns `base` if that `.webp` exists for the character, otherwise falls back to `"default"`.
- Both images stack inside a single positioned container:
  1. `z-index: 1` → `/assets/characters/<id>/sprites/base/<resolvedBase>.webp`
  2. `z-index: 2` → `/assets/characters/<id>/sprites/face/<resolvedFace>.webp`

---

## 4. AI Output Control (Hybrid Strategy)

Presets support two `controlMode` options that both normalize into the same `VNTurnResponse`:

1. **`tags` (Default — Best for RP models & per-beat face changes):**
   - The system prompt instructs the model to emit 1–3 `<beat>` blocks using the universal face/base keys:
     ```xml
     <beat face="surprise">
       *She blinks and sets down her cup.*
       "Wait, you actually came all the way here?"
     </beat>
     <beat face="blush">
       *She looks away, tucking a strand of hair behind her ear.*
       "I mean... I'm glad you did."
     </beat>
     <state mood="happy" affection_delta="+2" />
     ```
2. **`tools` (Native Function Calling):**
   - Sends an OpenAI-compatible `tools` definition (`deliver_vn_turn`) accepting `{ beats: [{ face, base?, action?, dialogue? }], mood?, affectionDelta? }` with the constant `FACE_KEYS` / `BASE_KEYS` enums.

---

## 5. SillyTavern-Style Prompt Builder & Preset Editor

`server/src/engine/prompt.ts` builds the `messages[]` array from ordered `PromptBlock[]` defined in the active preset. The built-in **Preset Editor** lets users manage presets like SillyTavern:
- **Sampler Controls:** `temperature`, `top_p`, `min_p`, `frequency_penalty`, `presence_penalty`, `max_tokens`.
- **Ordered Prompt Blocks:** Enable/disable, reorder (drag or up/down), add custom blocks, and edit system/user/assistant/prefill content:
  1. `main_system` — VN roleplay & 1–3 beat output rules.
  2. `world_context` — Date, weekday, time, period, location, and nearby NPCs.
  3. `character_card` — Structured character attributes (`gender`, `species`, `age`, `height`, `weight`, `eyeColor`, `hairColor`, `hairStyle`, `likes`, `dislikes`, `personality`, `speechStyle`, `backstory`), mood, and outfit labels.
  4. `timeline_memory` — Rolling summary of past scenes.
  5. `chat_history` — Recent messages from SQLite.
  6. `post_history` / `prefill` — Custom override / style / bypass instructions.
- **Preset Management:** Create, duplicate, rename, delete, import, and export preset `.json` files.

---

## 6. REST API Surface

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Server health & Bun version check |
| `GET` | `/api/characters` | List all loaded characters and discovered `.webp` sprites |
| `GET` | `/api/locations` | List all loaded locations and anchor slots |
| `GET` | `/api/world/scene` | Current `WorldClock`, location, and resolved present NPCs |
| `POST` | `/api/world/move` | Travel to any location (advances clock) |
| `POST` | `/api/world/wait` | Advance clock by N minutes or sleep until next morning |
| `POST` | `/api/chat/turn` | Send player input to active NPC, return 1–3 `VNBeat`s + updated state |
| `GET` | `/api/chat/history/:charId` | Fetch recent chat history for a character in the active save |
| `GET/POST/PUT/DELETE` | `/api/presets` | Full CRUD for SillyTavern-style prompt & sampler presets |
| `GET/PUT` | `/api/provider` | Read/update active provider (`mock` / `openrouter` / custom OpenAI-compatible) |
| `GET/POST/DELETE` | `/api/saves` | List, create, load, or delete SQLite save slots |
