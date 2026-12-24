import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS saves (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  player_name         TEXT NOT NULL DEFAULT 'Doctor',
  current_location_id TEXT NOT NULL,
  day                 INTEGER NOT NULL DEFAULT 1,
  weekday_index       INTEGER NOT NULL DEFAULT 0,
  minute_of_day       INTEGER NOT NULL DEFAULT 510,
  active_preset_id    TEXT NOT NULL DEFAULT 'arknights',
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS character_states (
  save_id             TEXT NOT NULL,
  character_id        TEXT NOT NULL,
  mood                TEXT NOT NULL DEFAULT 'neutral',
  energy              INTEGER NOT NULL DEFAULT 80,
  trust               INTEGER NOT NULL DEFAULT 10,
  status_note         TEXT NOT NULL DEFAULT '',
  current_base        TEXT,
  current_face        TEXT NOT NULL DEFAULT 'neutral',
  last_interacted_day INTEGER,
  last_interacted_minute INTEGER,
  resting_location_id TEXT,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (save_id, character_id),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  save_id              TEXT NOT NULL,
  character_id         TEXT NOT NULL,
  group_key            TEXT,
  speaker_character_id TEXT,
  role                 TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  raw_text             TEXT NOT NULL,
  beats_json           TEXT,
  location_id          TEXT NOT NULL,
  day                  INTEGER NOT NULL,
  minute_of_day        INTEGER NOT NULL,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chat_save_char
  ON chat_messages (save_id, character_id, id DESC);

CREATE TABLE IF NOT EXISTS character_memories (
  save_id                TEXT NOT NULL,
  character_id           TEXT NOT NULL,
  summary                TEXT NOT NULL DEFAULT '',
  last_summarized_msg_id INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (save_id, character_id),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS memory_entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  save_id      TEXT NOT NULL,
  character_id TEXT NOT NULL,
  day          INTEGER NOT NULL,
  location_id  TEXT NOT NULL,
  participants TEXT NOT NULL DEFAULT '',
  content      TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_memory_entries_save_char
  ON memory_entries (save_id, character_id, id DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  entry_id UNINDEXED,
  save_id UNINDEXED,
  character_id UNINDEXED,
  content
);

CREATE TABLE IF NOT EXISTS app_settings (
  key                 TEXT PRIMARY KEY,
  value_json          TEXT NOT NULL,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS autonomy_settings (
  save_id TEXT PRIMARY KEY REFERENCES saves(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'off'
);
CREATE TABLE IF NOT EXISTS npc_overrides (
  save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, departure INTEGER NOT NULL, expires INTEGER NOT NULL, trip TEXT NOT NULL,
  PRIMARY KEY(save_id,actor)
);
CREATE INDEX IF NOT EXISTS override_expiry ON npc_overrides(save_id,expires);

CREATE TABLE IF NOT EXISTS memory_facts (
  save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  source TEXT NOT NULL, minute INTEGER NOT NULL, location TEXT NOT NULL,
  summary TEXT NOT NULL, participants TEXT NOT NULL,
  PRIMARY KEY (save_id, source)
);
CREATE INDEX IF NOT EXISTS recent_facts ON memory_facts(save_id, minute DESC);
CREATE TABLE IF NOT EXISTS fact_knowledge (
  save_id TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL,
  learned INTEGER NOT NULL, basis TEXT NOT NULL,
  PRIMARY KEY (save_id, source, actor),
  FOREIGN KEY(save_id, source) REFERENCES memory_facts(save_id, source) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS appointments (
  save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  id TEXT NOT NULL, source_turn INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
  status TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(save_id,id), UNIQUE(save_id,source_turn)
);
CREATE INDEX IF NOT EXISTS schedule_due ON appointments(save_id,status,start);
CREATE TABLE IF NOT EXISTS appointment_members (
  save_id TEXT NOT NULL, appointment_id TEXT NOT NULL, actor TEXT NOT NULL, arrived INTEGER,
  PRIMARY KEY(save_id,appointment_id,actor),
  FOREIGN KEY(save_id,appointment_id) REFERENCES appointments(save_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS npc_goals (
  save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, kind TEXT NOT NULL, expires INTEGER NOT NULL,
  PRIMARY KEY(save_id,actor)
);

CREATE TABLE IF NOT EXISTS scene_transitions (
  save_id TEXT PRIMARY KEY REFERENCES saves(id) ON DELETE CASCADE,
  roster TEXT NOT NULL,
  destination TEXT NOT NULL,
  context TEXT NOT NULL,
  assistant_id INTEGER
);

CREATE TABLE IF NOT EXISTS operator_encounters (
  id TEXT PRIMARY KEY,
  save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  minute INTEGER NOT NULL,
  pair TEXT,
  status TEXT NOT NULL,
  claim TEXT,
  claimed_at INTEGER,
  result TEXT
);
CREATE INDEX IF NOT EXISTS idx_encounter_time ON operator_encounters(save_id, minute DESC);
CREATE INDEX IF NOT EXISTS idx_encounter_pair ON operator_encounters(save_id, pair, minute DESC);

CREATE TABLE IF NOT EXISTS character_relationships (
  save_id             TEXT NOT NULL,
  from_character_id   TEXT NOT NULL,
  to_character_id     TEXT NOT NULL,
  affinity            INTEGER NOT NULL DEFAULT 0,
  standing            TEXT NOT NULL DEFAULT 'Colleague',
  note                TEXT NOT NULL DEFAULT '',
  updated_day         INTEGER,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (save_id, from_character_id, to_character_id),
  FOREIGN KEY (save_id) REFERENCES saves(id) ON DELETE CASCADE
);
`;

export function openDatabase(dbPath: string): Database {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);

  // Safe migrations for existing databases
  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(character_states)")
    .all();
  if (!cols.some((c) => c.name === "last_interacted_minute")) {
    db.exec("ALTER TABLE character_states ADD COLUMN last_interacted_minute INTEGER;");
  }
  if (!cols.some((c) => c.name === "trust")) {
    db.exec("ALTER TABLE character_states ADD COLUMN trust INTEGER NOT NULL DEFAULT 10;");
    if (cols.some((c) => c.name === "affection")) {
      db.exec("UPDATE character_states SET trust = affection;");
    }
  }
  if (!cols.some((c) => c.name === "resting_location_id")) {
    db.exec("ALTER TABLE character_states ADD COLUMN resting_location_id TEXT;");
  }

  // Safe migration for existing databases missing group_key / speaker_character_id on chat_messages
  const msgCols = db
    .query<{ name: string }, []>("PRAGMA table_info(chat_messages)")
    .all();
  if (!msgCols.some(c => c.name === "delivery_json")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN delivery_json TEXT");
  }
  if (!msgCols.some((c) => c.name === "group_key")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN group_key TEXT;");
  }
  if (!msgCols.some((c) => c.name === "speaker_character_id")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN speaker_character_id TEXT;");
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_chat_save_group ON chat_messages (save_id, group_key, id DESC);"
  );

  return db;
}
