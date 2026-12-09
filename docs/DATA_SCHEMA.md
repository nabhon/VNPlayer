# VNPlayer Data & SQLite Schema

VNPlayer separates **Static Content** (human-editable JSON + `.webp` assets in `data/`) from **Dynamic Runtime State** (SQLite database in `data/saves/vnplayer.sqlite`).

---

## 1. Static JSON Schemas (`data/`)

### 1.1 Character Definition (`data/characters/<id>/character.json`)

```json
{
  "id": "hana",
  "name": "Hana Sato",
  "shortDescription": "Cheerful classmate who loves quiet cafes.",
  "attributes": {
    "age": "19",
    "appearance": "Shoulder-length dark brown hair, warm amber eyes, slender build.",
    "personality": "Friendly, observant, easily flustered when complimented.",
    "speechStyle": "Casual and expressive, occasionally trails off when shy.",
    "backstory": "Works part-time at the campus cafe on weekday afternoons."
  },
  "sprites": {
    "defaultBase": "uniform",
    "defaultFace": "neutral",
    "bases": ["uniform", "casual"],
    "faces": ["neutral", "happy", "blush", "surprised", "annoyed"]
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
      "slotId": "desk",
      "base": "uniform",
      "activity": "Attending morning lecture and taking notes."
    },
    {
      "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
      "from": "12:00",
      "to": "17:00",
      "locationId": "cafe",
      "slotId": null,
      "base": "casual",
      "activity": "Relaxing near the counter with an iced coffee."
    }
  ]
}
```

> **Note:** Setting `"slotId": null` tells the Routine Engine to pick an available anchor slot at that location randomly (without colliding with other NPCs).

---

### 1.2 Location Definition (`data/locations/<id>/location.json`)

```json
{
  "id": "cafe",
  "name": "Corner Cafe",
  "description": "A cozy wooden cafe smelling of roasted coffee beans and warm pastries.",
  "backgrounds": {
    "default": "cafe_day.webp",
    "morning": "cafe_morning.webp",
    "afternoon": "cafe_day.webp",
    "evening": "cafe_evening.webp",
    "night": "cafe_night.webp"
  },
  "exits": [
    { "targetLocationId": "classroom", "label": "Walk to Classroom", "travelMinutes": 10 },
    { "targetLocationId": "park", "label": "Head to Park", "travelMinutes": 15 }
  ],
  "slots": [
    { "id": "window", "xPercent": 24, "yPercent": 88, "scale": 0.72, "zIndex": 2 },
    { "id": "center", "xPercent": 50, "yPercent": 92, "scale": 0.80, "zIndex": 3 },
    { "id": "counter", "xPercent": 76, "yPercent": 88, "scale": 0.72, "zIndex": 2 }
  ]
}
```

---

### 1.3 Prompt & Sampler Preset (`data/presets/<id>.json`)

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
      "role": "system",
      "enabled": true,
      "content": "You are roleplaying as {{char}} in a Visual Novel. Respond in 1 to {{maxBeats}} <beat> blocks..."
    },
    {
      "id": "world_context",
      "role": "system",
      "enabled": true,
      "content": "[Timeline] Day {{day}} ({{weekday}}), {{time}} ({{period}}) | Location: {{locationName}} — {{locationDescription}}"
    },
    {
      "id": "character_card",
      "role": "system",
      "enabled": true,
      "content": "[Character: {{char}}]\nAppearance: {{appearance}}\nPersonality: {{personality}}\nCurrent Activity: {{activity}}\nMood: {{mood}} (Affection: {{affection}})\nAllowed faces: {{allowedFaces}}\nAllowed bases: {{allowedBases}}"
    },
    {
      "id": "timeline_memory",
      "role": "system",
      "enabled": true,
      "content": "{{memorySummary}}"
    },
    {
      "id": "chat_history",
      "role": "history",
      "enabled": true,
      "content": ""
    },
    {
      "id": "post_history",
      "role": "system",
      "enabled": true,
      "content": "Stay in character. Keep each beat concise (1-2 sentences) so it reads naturally in a VN dialogue box."
    }
  ]
}
```

---

### 1.4 Runtime Turn Payload (`VNTurnResponse`)

```ts
export interface VNBeat {
  face: string;          // Validated against character.sprites.faces
  base?: string;         // Optional outfit change, validated against character.sprites.bases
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

## 2. SQLite Database Schema (`data/saves/vnplayer.sqlite`)

SQLite runs in `WAL` mode via `bun:sqlite` with foreign keys enabled (`PRAGMA foreign_keys = ON;`).

```sql
-- 1. Save Slots (each save is an independent timeline/playthrough)
CREATE TABLE IF NOT EXISTS saves (
  id                  TEXT PRIMARY KEY,          -- UUID or slug (e.g. "slot_1")
  name                TEXT NOT NULL,             -- User-facing save name
  player_name         TEXT NOT NULL DEFAULT 'Player',
  current_location_id TEXT NOT NULL,
  day                 INTEGER NOT NULL DEFAULT 1,
  weekday_index       INTEGER NOT NULL DEFAULT 0, -- 0=Mon .. 6=Sun
  minute_of_day       INTEGER NOT NULL DEFAULT 510, -- 08:30 (8*60 + 30)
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
  current_base        TEXT,                      -- NULL means use active routine's base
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
  raw_text            TEXT NOT NULL,             -- Plain text (for LLM history replay)
  beats_json          TEXT,                      -- JSON array of VNBeat[] for assistant turns
  location_id         TEXT NOT NULL,
  day                 INTEGER NOT NULL,
  minute_of_day       INTEGER NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chat_save_char
  ON chat_messages (save_id, character_id, id DESC);

-- 4. Rolling Timeline Memory (summarized past events per character to keep long timelines coherent)
CREATE TABLE IF NOT EXISTS character_memories (
  save_id             TEXT NOT NULL,
  character_id        TEXT NOT NULL,
  summary             TEXT NOT NULL DEFAULT '',
  last_summarized_msg_id INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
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
Storing time as an integer `0..1439` makes clock math trivial and bug-free:
- `hour = Math.floor(minute_of_day / 60)`
- `minute = minute_of_day % 60`
- Advancing by `delta` minutes:
  - `total = minute_of_day + delta`
  - `daysPassed = Math.floor(total / 1440)`
  - `newMinuteOfDay = total % 1440`
  - `newDay = day + daysPassed`
  - `newWeekdayIndex = (weekday_index + daysPassed) % 7`
- Time periods map cleanly:
  - `05:00–11:59` (`300..719`) → `morning`
  - `12:00–16:59` (`720..1019`) → `afternoon`
  - `17:00–20:59` (`1020..1259`) → `evening`
  - `21:00–04:59` (`1260..1439`, `0..299`) → `night`
