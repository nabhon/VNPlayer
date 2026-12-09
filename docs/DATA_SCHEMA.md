# VNPlayer Data & SQLite Schema

VNPlayer separates **Static Content** (human-editable JSON + `.webp` assets in `data/`) from **Dynamic Runtime State** (SQLite database in `data/saves/vnplayer.sqlite`).

---

## 1. Universal Sprite Constants (`shared/src/sprites.ts`)

Every character uses the **same constant keys** for `base` and `face` sprites so one universal helper works across all characters and AI tool/tag calls stay identical for every NPC:

```ts
export const BASE_KEYS = ["default", "1", "2", "3"] as const;
export type BaseKey = (typeof BASE_KEYS)[number];

export const FACE_KEYS = [
  "neutral",
  "happy",
  "blush",
  "surprise",
  "annoy",
  "mad",
  "cry",
] as const;
export type FaceKey = (typeof FACE_KEYS)[number];
```

- **File Naming:**
  - `data/characters/<id>/sprites/base/<baseKey>.webp` (e.g. `default.webp`, `1.webp`, `2.webp`)
  - `data/characters/<id>/sprites/face/<faceKey>.webp` (e.g. `neutral.webp`, `happy.webp`, `blush.webp`)
- **Automatic Fallback:** If a character does not have a specific face `.webp` (e.g. `cry.webp` is missing) or the AI requests an unknown key, the sprite resolver automatically falls back to `neutral.webp` (and `default.webp` for missing bases).

---

## 2. Static JSON Schemas (`data/`)

### 2.1 Character Definition (`data/characters/<id>/character.json`)

```json
{
  "id": "hana",
  "name": "Hana Sato",
  "shortDescription": "Cheerful classmate who loves quiet cafes.",
  "attributes": {
    "gender": "Female",
    "species": "Human",
    "age": "19",
    "height": "162 cm",
    "weight": "50 kg",
    "eyeColor": "Warm amber",
    "hairColor": "Dark brown",
    "hairStyle": "Shoulder-length, slightly wavy",
    "likes": ["Iced coffee", "Rainy afternoons", "Sketchbooks"],
    "dislikes": ["Loud crowds", "Bitter medicine"],
    "personality": "Friendly, observant, easily flustered when complimented.",
    "speechStyle": "Casual and expressive, occasionally trails off when shy.",
    "backstory": "Works part-time at the campus cafe on weekday afternoons."
  },
  "spriteLabels": {
    "default": "School Uniform",
    "1": "Casual Outfit",
    "2": "Cafe Apron"
  },
  "defaultMood": {
    "mood": "neutral",
    "energy": 80,
    "affection": 10,
    "note": "Ready for the day."
  },
  "routine": [
    {
      "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
      "from": "08:00",
      "to": "12:00",
      "locationId": "classroom",
      "base": "default"
    },
    {
      "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
      "from": "12:00",
      "to": "17:00",
      "locationId": "cafe",
      "base": "1"
    }
  ]
}
```

> **Notes:**
> - `spriteLabels` is optional metadata describing what each constant `base` key (`default`, `1`, `2`, `3`) represents so the AI knows which outfit key to call.
> - `routine` only needs `days`, `from`, `to`, `locationId`, and optional `base` (defaults to `"default"`). When the player visits that location, present NPCs are automatically placed in **random empty slots**.

---

### 2.2 Location Definition (`data/locations/<id>/location.json`)

Locations are kept simple: **one background `.webp`** and a list of **anchor slots** where present NPCs are placed randomly. No exits graph is required — players can travel to any location directly from the location selector.

```json
{
  "id": "cafe",
  "name": "Corner Cafe",
  "description": "A cozy wooden cafe smelling of roasted coffee beans and warm pastries.",
  "background": "cafe.webp",
  "slots": [
    { "id": "slot_1", "xPercent": 24, "yPercent": 88, "scale": 0.72, "zIndex": 2 },
    { "id": "slot_2", "xPercent": 50, "yPercent": 92, "scale": 0.80, "zIndex": 3 },
    { "id": "slot_3", "xPercent": 76, "yPercent": 88, "scale": 0.72, "zIndex": 2 }
  ]
}
```

---

### 2.3 Prompt & Sampler Preset (`data/presets/<id>.json`)

```json
{
  "id": "default_vn",
  "name": "Default VN Roleplay",
  "controlMode": "tags",
  "maxBeats": 3,
  "sampler": {
    "temperature": 0.85,
    "top_p": 0.95,
    "min_p": 0.05,
    "frequency_penalty": 0.0,
    "presence_penalty": 0.0,
    "max_tokens": 512
  },
  "blocks": [
    {
      "id": "main_system",
      "name": "Main Prompt",
      "role": "system",
      "enabled": true,
      "content": "You are roleplaying as {{char}} in a Visual Novel. Respond in 1 to {{maxBeats}} <beat> blocks..."
    },
    {
      "id": "world_context",
      "name": "World & Timeline",
      "role": "system",
      "enabled": true,
      "content": "[Timeline] Day {{day}} ({{weekday}}), {{time}} ({{period}}) | Location: {{locationName}} — {{locationDescription}}"
    },
    {
      "id": "character_card",
      "name": "Character Profile",
      "role": "system",
      "enabled": true,
      "content": "[Character: {{char}}]\nGender: {{gender}} | Species: {{species}} | Age: {{age}}\nBuild: {{height}}, {{weight}} | Eyes: {{eyeColor}} | Hair: {{hairColor}}, {{hairStyle}}\nLikes: {{likes}} | Dislikes: {{dislikes}}\nPersonality: {{personality}}\nSpeech: {{speechStyle}}\nBackstory: {{backstory}}\nMood: {{mood}} (Affection: {{affection}})\nFaces: neutral, happy, blush, surprise, annoy, mad, cry\nOutfits (base): {{baseLabels}}"
    },
    {
      "id": "timeline_memory",
      "name": "Timeline Memory",
      "role": "system",
      "enabled": true,
      "content": "{{memorySummary}}"
    },
    {
      "id": "chat_history",
      "name": "Chat History",
      "role": "history",
      "enabled": true,
      "content": ""
    },
    {
      "id": "post_history",
      "name": "Post-History / Override",
      "role": "system",
      "enabled": true,
      "content": "Stay in character. Keep each beat concise (1-2 sentences) so it reads naturally in a VN dialogue box."
    }
  ]
}
```

---

### 2.4 Runtime Turn Payload (`VNTurnResponse`)

```ts
export interface VNBeat {
  face: FaceKey;         // Constant key; falls back to "neutral" if missing
  base?: BaseKey;        // Optional outfit key ("default" | "1" | "2" | "3")
  action?: string;       // Narration/action text (e.g. "She smiles warmly.")
  dialogue?: string;     // Spoken text shown under character nameplate
}

export interface VNTurnResponse {
  beats: VNBeat[];       // Guaranteed length 1..3
  moodUpdate?: {
    mood?: string;
    energyDelta?: number;
    affectionDelta?: number;
    note?: string;
  };
}
```

---

## 3. SQLite Database Schema (`data/saves/vnplayer.sqlite`)

SQLite runs in `WAL` mode via `bun:sqlite` with foreign keys enabled (`PRAGMA foreign_keys = ON;`).

```sql
-- 1. Save Slots (each save is an independent timeline/playthrough)
CREATE TABLE IF NOT EXISTS saves (
  id                  TEXT PRIMARY KEY,            -- UUID or slug (e.g. "slot_1")
  name                TEXT NOT NULL,               -- User-facing save name
  player_name         TEXT NOT NULL DEFAULT 'Player',
  current_location_id TEXT NOT NULL,
  day                 INTEGER NOT NULL DEFAULT 1,
  weekday_index       INTEGER NOT NULL DEFAULT 0,  -- 0=Mon .. 6=Sun
  minute_of_day       INTEGER NOT NULL DEFAULT 510,-- 08:30 (8*60 + 30)
  active_preset_id    TEXT NOT NULL DEFAULT 'default_vn',
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Per-Save Character Runtime State (mood, affection, current outfit/face overrides)
CREATE TABLE IF NOT EXISTS character_states (
  save_id             TEXT NOT NULL,
  character_id        TEXT NOT NULL,
  mood                TEXT NOT NULL DEFAULT 'neutral',
  energy              INTEGER NOT NULL DEFAULT 80,
  affection           INTEGER NOT NULL DEFAULT 10,
  status_note         TEXT NOT NULL DEFAULT '',
  current_base        TEXT,                        -- NULL means use active routine's base
  current_face        TEXT NOT NULL DEFAULT 'neutral',
  last_interacted_day INTEGER,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (save_id, character_id),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

-- 3. Chat History (stores both player turns and structured VN beats with timeline stamps)
CREATE TABLE IF NOT EXISTS chat_messages (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  save_id             TEXT NOT NULL,
  character_id        TEXT NOT NULL,
  role                TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  raw_text            TEXT NOT NULL,               -- Plain text (for LLM history replay)
  beats_json          TEXT,                        -- JSON array of VNBeat[] for assistant turns
  location_id         TEXT NOT NULL,
  day                 INTEGER NOT NULL,
  minute_of_day       INTEGER NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chat_save_char
  ON chat_messages (save_id, character_id, id DESC);

-- 4. Rolling Timeline Memory (summarized past events per character)
CREATE TABLE IF NOT EXISTS character_memories (
  save_id                TEXT NOT NULL,
  character_id           TEXT NOT NULL,
  summary                TEXT NOT NULL DEFAULT '',
  last_summarized_msg_id INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (save_id, character_id),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

-- 5. Global App Settings (active provider, model, base URL — API key also supports .env)
CREATE TABLE IF NOT EXISTS app_settings (
  key                 TEXT PRIMARY KEY,
  value_json          TEXT NOT NULL,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### Why `minute_of_day` (0–1439)?
Storing time as an integer `0..1439` keeps clock math simple and bug-free:
- `hour = Math.floor(minute_of_day / 60)`
- `minute = minute_of_day % 60`
- Advancing by `delta` minutes:
  - `total = minute_of_day + delta`
  - `daysPassed = Math.floor(total / 1440)`
  - `newMinuteOfDay = total % 1440`
  - `newDay = day + daysPassed`
  - `newWeekdayIndex = (weekday_index + daysPassed) % 7`
- Time periods map cleanly for prompt context:
  - `05:00–11:59` (`300..719`) → `morning`
  - `12:00–16:59` (`720..1019`) → `afternoon`
  - `17:00–20:59` (`1020..1259`) → `evening`
  - `21:00–04:59` (`1260..1439`, `0..299`) → `night`
