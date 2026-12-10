import type { BaseKey, FaceKey } from "./sprites.ts";
import type { Weekday } from "./character.ts";

export type TimePeriod = "morning" | "afternoon" | "evening" | "night";

export interface WorldClock {
  day: number;
  weekdayIndex: number; // 0=Mon .. 6=Sun
  weekday: Weekday;
  minuteOfDay: number;  // 0..1439
  hour: number;
  minute: number;
  formattedTime: string; // "HH:MM"
  period: TimePeriod;
}

export type GroupChatMode = "natural" | "manual" | "lively";

export interface GroupChatSettings {
  mode: GroupChatMode;
  maxFollowUps: number;
}

export interface UserPersona {
  id: string;
  name: string;
  gender: string;
  species: string;
  appearance: string;
  personality: string;
  notes: string;
}

export interface CharacterRuntimeState {
  characterId: string;
  mood: string;
  energy: number;
  affection: number;
  statusNote: string;
  currentBase: BaseKey | null;
  currentFace: FaceKey;
  lastInteractedDay: number | null;
  lastInteractedMinute: number | null;
}

export interface SaveSlotSummary {
  id: string;
  name: string;
  playerName: string;
  currentLocationId: string;
  day: number;
  weekdayIndex: number;
  minuteOfDay: number;
  activePresetId: string;
  createdAt: string;
  updatedAt: string;
}
