import type { Database } from "bun:sqlite";
import type {
  BaseKey,
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  FaceKey,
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
  affection: number;
  status_note: string;
  current_base: string | null;
  current_face: string;
  last_interacted_day: number | null;
  last_interacted_minute: number | null;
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
      affection: row.affection,
      statusNote: row.status_note,
      currentBase: (row.current_base as BaseKey | null) ?? null,
      currentFace: (row.current_face as FaceKey) || "neutral",
      lastInteractedDay: row.last_interacted_day,
      lastInteractedMinute: row.last_interacted_minute ?? null,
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
        affection: row.affection,
        statusNote: row.status_note,
        currentBase: (row.current_base as BaseKey | null) ?? null,
        currentFace: (row.current_face as FaceKey) || "neutral",
        lastInteractedDay: row.last_interacted_day,
        lastInteractedMinute: row.last_interacted_minute ?? null,
      });
    }
    return map;
  }

  upsertCharacterState(saveId: string, state: CharacterRuntimeState): void {
    this.db
      .query(
        `INSERT INTO character_states (
          save_id, character_id, mood, energy, affection, status_note, current_base, current_face, last_interacted_day, last_interacted_minute, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(save_id, character_id) DO UPDATE SET
          mood = excluded.mood,
          energy = excluded.energy,
          affection = excluded.affection,
          status_note = excluded.status_note,
          current_base = excluded.current_base,
          current_face = excluded.current_face,
          last_interacted_day = excluded.last_interacted_day,
          last_interacted_minute = excluded.last_interacted_minute,
          updated_at = datetime('now')`
      )
      .run(
        saveId,
        state.characterId,
        state.mood,
        state.energy,
        state.affection,
        state.statusNote,
        state.currentBase,
        state.currentFace,
        state.lastInteractedDay,
        state.lastInteractedMinute
      );
  }

  // ---- Chat Messages ----

  appendChatMessage(params: {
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
        params.rawText,
        params.beats ? JSON.stringify(params.beats) : null,
        params.locationId,
        params.day,
        params.minuteOfDay
      );
    return Number(res.lastInsertRowid);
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
