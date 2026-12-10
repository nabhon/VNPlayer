import type { BaseKey, FaceKey } from "./sprites.ts";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface CharacterAttributes {
  gender: string;
  species: string;
  age: string;
  height: string;
  weight: string;
  eyeColor: string;
  hairColor: string;
  hairStyle: string;
  likes: string[];
  dislikes: string[];
  personality: string;
  speechStyle: string;
  backstory: string;
}

export interface RoutineBlock {
  days: Weekday[];
  from: string; // "HH:MM"
  to: string;   // "HH:MM"
  locationId: string;
  base?: BaseKey;
}

export interface CharacterMoodDefault {
  mood: string;
  energy: number;
  affection: number;
  note: string;
}

export interface CharacterConfig {
  id: string;
  name: string;
  shortDescription: string;
  attributes: CharacterAttributes;
  spriteLabels?: Partial<Record<BaseKey, string>>;
  spriteScale?: number;
  spriteOffsetY?: number;
  defaultMood: CharacterMoodDefault;
  routine: RoutineBlock[];
}

export interface LoadedCharacter extends CharacterConfig {
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
}
