# VNPlayer Architecture & System Design

## 1. Repository Layout

```text
VNPlayer/
├── package.json                 # Bun workspaces root ("shared", "server", "client")
├── docs/                        # Roadmap, architecture, schemas, and milestone plans
├── shared/                      # Shared TypeScript interfaces & Zod/runtime validators
│   └── src/
│       ├── character.ts         # Character, RoutineBlock, SpriteManifest
│       ├── location.ts          # Location, AnchorSlot, LocationExit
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
│       │   └── dataLoader.ts    # Reads data/characters, data/locations, data/presets
│       ├── engine/
│       │   ├── clock.ts         # Date/time arithmetic & time-of-day periods
│       │   ├── routine.ts       # Resolves NPC location, outfit (base), and anchor slot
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
│       │   ├── SpriteRenderer.tsx   # 2-layer .webp compositor (base + face)
│       │   ├── RoamView.tsx         # Location BG, clickable NPC slots, travel/time controls
│       │   ├── VNStage.tsx          # Centered sprite, 1-3 beat dialogue box, input bar
│       │   ├── TopHud.tsx           # Day, weekday, clock, period, location, quick menus
│       │   └── drawers/
│       │       ├── PresetDrawer.tsx     # OpenRouter/provider, sampler & prompt preset UI
│       │       ├── PromptInspector.tsx  # View exact sent messages & raw AI response
│       │       ├── SaveDrawer.tsx       # Save/load slots
│       │       └── Editors/             # Character & Location editors (M5)
└── data/                        # Local user-editable content & saves
    ├── characters/<charId>/
    │   ├── character.json
    │   └── sprites/
    │       ├── base/*.webp      # Body + outfit layer
    │       └── face/*.webp      # Expression layer
    ├── locations/<locId>/
    │   ├── location.json
    │   └── backgrounds/*.webp   # Default + optional time-of-day variants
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
   - Uses the routine's `base` sprite (outfit) and the character's current `mood` (mapped to a default `face` sprite).
   - Assigns an **Anchor Slot** from `location.slots`:
     - If the routine specifies a `slotId` and it's free → place there.
     - Otherwise → pick a free slot deterministically/randomly so NPCs never stack on top of each other.
4. Client renders the location background (choosing `backgrounds[period]` if available, else `backgrounds.default`), places each present NPC at their slot coordinates, and displays exit/travel buttons and Wait/Sleep time controls.
5. Clicking an NPC switches the client to `INTERACT` with that `characterId`.

### State 2: `INTERACT` (VN Dialogue)
1. Client loads the character's recent chat history and displays the character centered on screen using `<SpriteRenderer base={currentBase} face={currentFace} />`.
2. Player enters text and submits `POST /api/chat/turn`.
3. Server executes the turn pipeline:
   - Loads active `Preset` + `ProviderConfig` + `WorldClock` + `Character` + `CharacterRuntimeState` + recent messages + rolling summary.
   - Builds the ordered prompt via `prompt.ts` (injecting date/time, location, mood, routine activity, and the exact allowed `base` and `face` sprite names).
   - Calls the active LLM provider (`mock` or `openai`/OpenRouter).
   - Parses the response via `parser.ts` into a validated `VNTurnResponse` containing **1 to 3 `VNBeat`s** plus optional `moodUpdate`.
   - Advances the World Clock (e.g., `+5` minutes per exchange), updates `CharacterRuntimeState` in SQLite, and stores the user + assistant messages in SQLite.
   - Returns `{ beats, moodUpdate, worldClock, debug? }` to the client.
4. Client queues the `beats` array:
   - Displays Beat 1 → updates `face` (and `base` if changed) → renders `*action*` and `"dialogue"` with typewriter effect.
   - Player clicks or presses `Space` → advances to Beat 2 → click/Space → Beat 3.
   - Once the final beat finishes, the chat input unlocks for the player's next message (or player clicks **Leave** to return to `ROAM`).

---

## 3. 2-Layer WebP Sprite Compositor

- Every character's `base/*.webp` and `face/*.webp` assets share the same logical canvas aspect ratio and dimensions (e.g., `1024×1536`).
- Both images are stacked inside a single positioned container:
  1. `z-index: 1` → `/assets/characters/<id>/sprites/base/<base>.webp`
  2. `z-index: 2` → `/assets/characters/<id>/sprites/face/<face>.webp`
- **Fallback Safety:** If an AI returns an unknown `face` or `base`, `parser.ts` falls back to the character's `defaultFace` / current `base` so broken images never appear.

---

## 4. AI Output Control (Hybrid Strategy)

To work reliably across both roleplay-focused OpenRouter models and tool-capable frontier models, presets support two `controlMode` options that both normalize into the exact same `VNTurnResponse`:

1. **`tags` (Default — Best for RP models & per-beat face changes):**
   - The system prompt instructs the model to emit 1–3 `<beat>` blocks:
     ```xml
     <beat face="surprised">
       *She blinks and sets down her cup.*
       "Wait, you actually came all the way here?"
     </beat>
     <beat face="blush">
       *She looks away, tucking a strand of hair behind her ear.*
       "I mean... I'm glad you did."
     </beat>
     <state mood="happy" affection_delta="+2" />
     ```
   - Single API round-trip, works with almost every OpenRouter model, and allows the character's face to change *between* Beat 1, Beat 2, and Beat 3.
2. **`tools` (Native Function Calling):**
   - Sends an OpenAI-compatible `tools` definition (`deliver_vn_turn`) accepting `{ beats: [{ face, base?, action?, dialogue? }], mood?, affectionDelta? }`.
   - Ideal for Claude, GPT, or Gemini models when strict JSON schema enforcement is preferred.

---

## 5. Prompt Assembly Pipeline (SillyTavern-Style)

`server/src/engine/prompt.ts` builds the `messages[]` array from ordered `PromptBlock[]` defined in the active preset. Users can reorder, toggle, or edit blocks:

1. **`main_system`** — Core VN roleplay & 1–3 beat output formatting instructions.
2. **`world_context`** — Auto-injected timeline block: Day, Weekday, Time, Period, Location name & description, and other NPCs currently nearby.
3. **`character_card`** — Character attributes (appearance, personality, speech style, backstory), current routine activity, current mood/energy/affection, and allowed `base` / `face` sprite names.
4. **`timeline_memory`** — Rolling summary of previous days/scenes with this character so long-running play stays consistent without overflowing context.
5. **`chat_history`** — Recent user/assistant turns from SQLite.
6. **`post_history` / `prefill`** — Configurable override block (equivalent to SillyTavern's Post-History Instructions / Jailbreak / Prefill) to steer tone, style, or enforce beat formatting.

---

## 6. REST API Surface

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Server health & Bun version check |
| `GET` | `/api/characters` | List all loaded characters and sprite manifests |
| `GET` | `/api/locations` | List all loaded locations, exits, and anchor slots |
| `GET` | `/api/world/scene` | Current `WorldClock`, location, and resolved present NPCs |
| `POST` | `/api/world/move` | Move to a connected location (advances clock) |
| `POST` | `/api/world/wait` | Advance clock by N minutes or sleep until next morning |
| `POST` | `/api/chat/turn` | Send player input to active NPC, return 1–3 `VNBeat`s + updated state |
| `GET` | `/api/chat/history/:charId` | Fetch recent chat history for a character in the active save |
| `GET/POST/PUT` | `/api/presets` | List, create, or update prompt & sampler presets |
| `GET/PUT` | `/api/provider` | Read/update active provider (`mock` / `openrouter` / custom OpenAI-compatible) |
| `GET/POST/DELETE` | `/api/saves` | List, create, load, or delete SQLite save slots |
