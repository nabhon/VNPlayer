import type { Database } from "bun:sqlite";
import type {
  BaseKey,
  CharacterMemory,
  CharacterRelationshipState,
  CharacterRuntimeState,
  ChatHistoryEntry,
  FaceKey,
  MemoryEntry,
  SaveSlotSummary,
  VNBeat,
} from "@vnplayer/shared";
import { formatTime } from "../engine/clock.ts";

interface SaveRow {
  id: string;
  name: string;
  player_name: string;
  current_location_id: string;
  day: number;
  weekday_index: number;
  minute_of_day: number;
  active_preset_id: string;
  created_at: string;
  updated_at: string;
}

interface CharStateRow {
  save_id: string;
  character_id: string;
  mood: string;
  energy: number;
  trust: number;
  status_note: string;
  current_base: string | null;
  current_face: string;
  last_interacted_day: number | null;
  last_interacted_minute: number | null;
  resting_location_id: string | null;
}

interface ChatMsgRow {
  id: number;
  save_id: string;
  character_id: string;
  group_key: string | null;
  speaker_character_id: string | null;
  role: "user" | "assistant";
  raw_text: string;
  beats_json: string | null;
  location_id: string;
  day: number;
  minute_of_day: number;
}

interface MemoryRow {
  save_id: string;
  character_id: string;
  summary: string;
  last_summarized_msg_id: number;
}

interface MemoryEntryRow {
  id: number;
  save_id: string;
  character_id: string;
  day: number;
  location_id: string;
  participants: string;
  content: string;
  created_at: string;
}

interface RelationshipRow {
  save_id: string;
  from_character_id: string;
  to_character_id: string;
  affinity: number;
  standing: string;
  note: string;
  updated_day: number | null;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her",
  "was", "one", "our", "out", "day", "get", "has", "him", "his", "how", "man",
  "new", "now", "old", "see", "two", "way", "who", "did", "its", "let", "put",
  "say", "she", "too", "use", "that", "with", "have", "this", "will", "your",
  "from", "they", "know", "want", "been", "good", "much", "some", "time",
  "very", "when", "come", "here", "just", "like", "long", "make", "many",
  "more", "only", "over", "such", "take", "than", "them", "well", "were",
  "what", "about", "there", "their", "would", "could", "should", "really",
  "think", "going", "doing", "still", "where", "remember",
]);

function extractSearchTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return [...new Set(words)].slice(0, 8);
}

function mapMemoryEntryRow(row: MemoryEntryRow): MemoryEntry {
  return {
    id: row.id,
    characterId: row.character_id,
    day: row.day,
    locationId: row.location_id,
    participants: row.participants,
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapSaveRow(row: SaveRow): SaveSlotSummary {
  return {
    id: row.id,
    name: row.name,
    playerName: row.player_name,
    currentLocationId: row.current_location_id,
    day: row.day,
    weekdayIndex: row.weekday_index,
    minuteOfDay: row.minute_of_day,
    activePresetId: row.active_preset_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class DatabaseRepository {
  constructor(private db: Database) {}

  // ---- Save Slots ----

  listSaves(): SaveSlotSummary[] {
    const rows = this.db
      .query<SaveRow, []>(
        "SELECT * FROM saves ORDER BY updated_at DESC, created_at DESC"
      )
      .all();
    return rows.map(mapSaveRow);
  }

  getSave(id: string): SaveSlotSummary | null {
    const row = this.db
      .query<SaveRow, [string]>("SELECT * FROM saves WHERE id = ?")
      .get(id);
    return row ? mapSaveRow(row) : null;
  }

  createSave(params: {
    id: string;
    name: string;
    playerName: string;
    currentLocationId: string;
    day: number;
    weekdayIndex: number;
    minuteOfDay: number;
    activePresetId?: string;
  }): SaveSlotSummary {
    this.db
      .query(
        `INSERT INTO saves (
          id, name, player_name, current_location_id, day, weekday_index, minute_of_day, active_preset_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.name,
        params.playerName,
        params.currentLocationId,
        params.day,
        params.weekdayIndex,
        params.minuteOfDay,
        params.activePresetId ?? "default_vn"
      );
    return this.getSave(params.id)!;
  }

  updateSaveWorld(
    id: string,
    currentLocationId: string,
    day: number,
    weekdayIndex: number,
    minuteOfDay: number
  ): void {
    this.db
      .query(
        `UPDATE saves
         SET current_location_id = ?, day = ?, weekday_index = ?, minute_of_day = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(currentLocationId, day, weekdayIndex, minuteOfDay, id);
  }

  deleteSave(id: string): boolean {
    this.db.query("DELETE FROM memory_fts WHERE save_id = ?").run(id);
    const res = this.db.query("DELETE FROM saves WHERE id = ?").run(id);
    return res.changes > 0;
  }

  // ---- Character Runtime States ----

  getCharacterState(
    saveId: string,
    characterId: string
  ): CharacterRuntimeState | null {
    const row = this.db
      .query<CharStateRow, [string, string]>(
        "SELECT * FROM character_states WHERE save_id = ? AND character_id = ?"
      )
      .get(saveId, characterId);
    if (!row) return null;
    return {
      characterId: row.character_id,
      mood: row.mood,
      energy: row.energy,
      trust: row.trust,
      statusNote: row.status_note,
      currentBase: (row.current_base as BaseKey | null) ?? null,
      currentFace: (row.current_face as FaceKey) || "neutral",
      lastInteractedDay: row.last_interacted_day,
      lastInteractedMinute: row.last_interacted_minute ?? null,
      restingLocationId: row.resting_location_id ?? null,
    };
  }

  getAllCharacterStates(saveId: string): Map<string, CharacterRuntimeState> {
    const rows = this.db
      .query<CharStateRow, [string]>(
        "SELECT * FROM character_states WHERE save_id = ?"
      )
      .all(saveId);
    const map = new Map<string, CharacterRuntimeState>();
    for (const row of rows) {
      map.set(row.character_id, {
        characterId: row.character_id,
        mood: row.mood,
        energy: row.energy,
        trust: row.trust,
        statusNote: row.status_note,
        currentBase: (row.current_base as BaseKey | null) ?? null,
        currentFace: (row.current_face as FaceKey) || "neutral",
        lastInteractedDay: row.last_interacted_day,
        lastInteractedMinute: row.last_interacted_minute ?? null,
        restingLocationId: row.resting_location_id ?? null,
      });
    }
    return map;
  }

  upsertCharacterState(saveId: string, state: CharacterRuntimeState): void {
    this.db
      .query(
        `INSERT INTO character_states (
          save_id, character_id, mood, energy, trust, status_note, current_base, current_face, last_interacted_day, last_interacted_minute, resting_location_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(save_id, character_id) DO UPDATE SET
          mood = excluded.mood,
          energy = excluded.energy,
          trust = excluded.trust,
          status_note = excluded.status_note,
          current_base = excluded.current_base,
          current_face = excluded.current_face,
          last_interacted_day = excluded.last_interacted_day,
          last_interacted_minute = excluded.last_interacted_minute,
          resting_location_id = excluded.resting_location_id,
          updated_at = datetime('now')`
      )
      .run(
        saveId,
        state.characterId,
        state.mood,
        state.energy,
        state.trust,
        state.statusNote,
        state.currentBase,
        state.currentFace,
        state.lastInteractedDay,
        state.lastInteractedMinute,
        state.restingLocationId ?? null
      );
  }

  // ---- Chat Messages ----

  setTransition(save: string, roster?: string, location?: string, context?: string) {
    if (!roster || !location || !context) {
      this.db.run("DELETE FROM scene_transitions WHERE save_id=?", [save]);
      return;
    }
    this.db.run("INSERT OR REPLACE INTO scene_transitions(save_id,roster,destination,context) VALUES (?,?,?,?)",
      [save, roster, location, context]);
  }

  getTransition(save: string, roster: string, destination: string, regenerateId?: number) {
    return this.db.query<{context: string}, [string, string, string, number | null]>(
      "SELECT context FROM scene_transitions WHERE save_id=? AND roster=? AND destination=? AND assistant_id IS ?"
    ).get(save, roster, destination, regenerateId ?? null)?.context;
  }

  appendChatMessage(params: {
    replaces?: number;
    saveId: string;
    characterId: string;
    groupKey?: string;
    speakerCharacterId?: string;
    role: "user" | "assistant";
    rawText: string;
    beats?: VNBeat[];
    locationId: string;
    day: number;
    minuteOfDay: number;
  }): number {
    const res = this.db
      .query(
        `INSERT INTO chat_messages (
          save_id, character_id, group_key, speaker_character_id, role, raw_text, beats_json, location_id, day, minute_of_day
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.saveId,
        params.characterId,
        params.groupKey ?? params.characterId,
        params.speakerCharacterId ??
          (params.role === "assistant" ? params.characterId : null),
        params.role,
        params.role === "assistant" ? params.rawText.replace(/<\/?reaction\b[^>]*>/gi, "") : params.rawText,
        params.beats ? JSON.stringify(params.beats) : null,
        params.locationId,
        params.day,
        params.minuteOfDay
      );
    const id = Number(res.lastInsertRowid);
    if (params.role === "assistant") {
      this.db.run(`UPDATE scene_transitions SET assistant_id=?
        WHERE save_id=? AND roster=? AND destination=? AND assistant_id IS ?`,
        [id, params.saveId, params.groupKey ?? params.characterId, params.locationId, params.replaces ?? null]);
    }
    return id;
  }

  getChatHistory(saveId: string, characterId: string): ChatHistoryEntry[] {
    const rows = this.db
      .query<ChatMsgRow, [string, string, string]>(
        `SELECT id, save_id, character_id, group_key, speaker_character_id, role, raw_text, beats_json, location_id, day, minute_of_day
         FROM chat_messages
         WHERE save_id = ? AND (group_key = ? OR (group_key IS NULL AND character_id = ?))
         ORDER BY id ASC`
      )
      .all(saveId, characterId, characterId);

    return rows.map((row) => ({
      id: row.id,
      characterId: row.character_id,
      ...(row.speaker_character_id
        ? { speakerCharacterId: row.speaker_character_id }
        : {}),
      role: row.role,
      rawText: row.raw_text,
      ...(row.beats_json ? { beats: JSON.parse(row.beats_json) as VNBeat[] } : {}),
      locationId: row.location_id,
      day: row.day,
      formattedTime: formatTime(row.minute_of_day),
    }));
  }

  getGroupChatHistory(saveId: string, groupKey: string): ChatHistoryEntry[] {
    const rows = this.db
      .query<ChatMsgRow, [string, string]>(
        `SELECT id, save_id, character_id, group_key, speaker_character_id, role, raw_text, beats_json, location_id, day, minute_of_day
         FROM chat_messages
         WHERE save_id = ? AND group_key = ?
         ORDER BY id ASC`
      )
      .all(saveId, groupKey);

    return rows.map((row) => ({
      id: row.id,
      characterId: row.character_id,
      ...(row.speaker_character_id
        ? { speakerCharacterId: row.speaker_character_id }
        : {}),
      role: row.role,
      rawText: row.raw_text,
      ...(row.beats_json ? { beats: JSON.parse(row.beats_json) as VNBeat[] } : {}),
      locationId: row.location_id,
      day: row.day,
      formattedTime: formatTime(row.minute_of_day),
    }));
  }

  deleteMessageById(id: number): boolean {
    const res = this.db.query("DELETE FROM chat_messages WHERE id = ?").run(id);
    return res.changes > 0;
  }

  // ---- Character Memories ----

  getMemory(saveId: string, characterId: string): CharacterMemory {
    const row = this.db
      .query<MemoryRow, [string, string]>(
        "SELECT * FROM character_memories WHERE save_id = ? AND character_id = ?"
      )
      .get(saveId, characterId);
    if (!row) {
      return { characterId, summary: "", lastSummarizedMsgId: 0 };
    }
    return {
      characterId: row.character_id,
      summary: row.summary,
      lastSummarizedMsgId: row.last_summarized_msg_id,
    };
  }

  upsertMemory(saveId: string, memory: CharacterMemory): void {
    this.db
      .query(
        `INSERT INTO character_memories (
          save_id, character_id, summary, last_summarized_msg_id, updated_at
        ) VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(save_id, character_id) DO UPDATE SET
          summary = excluded.summary,
          last_summarized_msg_id = excluded.last_summarized_msg_id,
          updated_at = datetime('now')`
      )
      .run(
        saveId,
        memory.characterId,
        memory.summary,
        memory.lastSummarizedMsgId
      );
  }

  // ---- Indexed Memory Entries + SQLite FTS5 Recall ----

  addMemoryEntry(params: {
    saveId: string;
    characterId: string;
    day: number;
    locationId: string;
    participants: string;
    content: string;
  }): MemoryEntry {
    const trimmed = params.content.trim();
    const res = this.db
      .query(
        `INSERT INTO memory_entries (save_id, character_id, day, location_id, participants, content)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.saveId,
        params.characterId,
        params.day,
        params.locationId,
        params.participants,
        trimmed
      );
    const entryId = Number(res.lastInsertRowid);

    this.db
      .query(
        `INSERT INTO memory_fts (entry_id, save_id, character_id, content)
         VALUES (?, ?, ?, ?)`
      )
      .run(entryId, params.saveId, params.characterId, trimmed);

    const row = this.db
      .query<MemoryEntryRow, [number]>(
        "SELECT * FROM memory_entries WHERE id = ?"
      )
      .get(entryId)!;
    return mapMemoryEntryRow(row);
  }

  listMemoryEntries(saveId: string, characterId: string): MemoryEntry[] {
    const rows = this.db
      .query<MemoryEntryRow, [string, string]>(
        `SELECT * FROM memory_entries
         WHERE save_id = ? AND character_id = ?
         ORDER BY id DESC`
      )
      .all(saveId, characterId);
    return rows.map(mapMemoryEntryRow);
  }

  deleteMemoryEntry(entryId: number): boolean {
    this.db.query("DELETE FROM memory_fts WHERE entry_id = ?").run(entryId);
    const res = this.db
      .query("DELETE FROM memory_entries WHERE id = ?")
      .run(entryId);
    return res.changes > 0;
  }

  searchMemories(
    saveId: string,
    characterId: string,
    queryText: string,
    limit = 3
  ): MemoryEntry[] {
    const terms = extractSearchTerms(queryText);
    if (terms.length === 0) return [];

    // Quote each token so FTS5 operators never cause syntax errors
    const ftsQuery = terms.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
    const safeLimit = Math.max(1, Math.min(10, Math.floor(limit)));

    try {
      const rows = this.db
        .query<MemoryEntryRow, [string, string, string, number]>(
          `SELECT m.*
           FROM memory_fts f
           JOIN memory_entries m ON m.id = f.entry_id
           WHERE f.save_id = ? AND f.character_id = ? AND memory_fts MATCH ?
           ORDER BY bm25(memory_fts)
           LIMIT ?`
        )
        .all(saveId, characterId, ftsQuery, safeLimit);
      return rows.map(mapMemoryEntryRow);
    } catch {
      return [];
    }
  }

  // ---- Character Relationships ----

  getRelationshipsForSave(saveId: string): Map<string, CharacterRelationshipState> {
    const rows = this.db
      .query<RelationshipRow, [string]>(
        "SELECT * FROM character_relationships WHERE save_id = ?"
      )
      .all(saveId);
    const map = new Map<string, CharacterRelationshipState>();
    for (const row of rows) {
      map.set(`${row.from_character_id}::${row.to_character_id}`, {
        fromCharacterId: row.from_character_id,
        toCharacterId: row.to_character_id,
        affinity: row.affinity,
        standing: row.standing,
        note: row.note,
        updatedDay: row.updated_day ?? null,
      });
    }
    return map;
  }

  upsertRelationship(saveId: string, rel: CharacterRelationshipState): void {
    this.db
      .query(
        `INSERT INTO character_relationships (
          save_id, from_character_id, to_character_id, affinity, standing, note, updated_day, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(save_id, from_character_id, to_character_id) DO UPDATE SET
          affinity = excluded.affinity,
          standing = excluded.standing,
          note = excluded.note,
          updated_day = excluded.updated_day,
          updated_at = datetime('now')`
      )
      .run(
        saveId,
        rel.fromCharacterId,
        rel.toCharacterId,
        rel.affinity,
        rel.standing,
        rel.note,
        rel.updatedDay ?? null
      );
  }

  // ---- App Settings ----

  getSetting<T>(key: string): T | null {
    const row = this.db
      .query<{ value_json: string }, [string]>(
        "SELECT value_json FROM app_settings WHERE key = ?"
      )
      .get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .query(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = datetime('now')`
      )
      .run(key, JSON.stringify(value));
  }
}
