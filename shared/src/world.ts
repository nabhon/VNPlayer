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

export type WorldRoamingMode = "routine" | "random";

export type ResponseLanguage = "en" | "th";

export type ScenarioMode = "participant" | "narrator";

export interface ActiveScenario {
  id: string;
  mode?: ScenarioMode;
  prompt: string;
  locationId: string;
  characterIds: string[];
  startedDay: number;
  startedMinuteOfDay: number;
}

export interface IncomingCallEvent {
  id: string;
  characterId: string;
  characterName: string;
  base: BaseKey;
  face: FaceKey;
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
  callerLocationName: string | null;
  day: number;
  minuteOfDay: number;
}

export type GroupChatMode = "natural" | "manual" | "lively";

export interface CharacterDirectoryEntry {
  characterId: string;
  name: string;
  shortDescription: string;
  faction?: string;
  operatorClass?: string;
  branch?: string;
  race?: string;
  infectionStatus?: string;
  currentLocationId: string | null;
  currentLocationName: string | null;
  isRandomRoaming: boolean;
  isResting?: boolean;
  isInPrivateRoom?: boolean;
  base: BaseKey;
  face: FaceKey;
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
  spriteScale: number;
  spriteOffsetX: number;
  spriteOffsetY: number;
  mood: string;
  energy: number;
  trust: number;
  statusNote: string;
  missedCallsTonight?: number;
}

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
  trust: number;
  statusNote: string;
  currentBase: BaseKey | null;
  currentFace: FaceKey;
  lastInteractedDay: number | null;
  lastInteractedMinute: number | null;
  restingLocationId?: string | null;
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
