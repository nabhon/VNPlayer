import type { BaseKey, FaceKey } from "./sprites.ts";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface CharacterAttributes {
  gender: string;
  /** Arknights Operator Race (e.g. Cautus, Feline, Lupo, Sankta, Sarkaz). */
  race?: string;
  /** Legacy alias for race kept optional for backwards compatibility. */
  species: string;
  /** Arknights Affiliation / Faction (e.g. Rhodes Island, Penguin Logistics). */
  faction?: string;
  /** Arknights Operator Class (e.g. Guard, Caster, Sniper, Medic, Vanguard, Defender, Supporter, Specialist). */
  operatorClass?: string;
  /** Arknights Subclass / Branch (e.g. Lord, Core, Marksman). */
  branch?: string;
  /** Oripathy Infection Status (e.g. Non-Infected, Infected — Stabilized, Classified). */
  infectionStatus?: string;
  /** Combat Experience (e.g. 2 years). */
  combatExperience?: string;
  /** Place of Birth (e.g. Rim Billiton, Laterano, Lungmen). */
  placeOfBirth?: string;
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

export const ACTIVITIES = {
  eating: ["Having a meal", "กำลังรับประทานอาหาร"],
  practicing: ["Practicing", "กำลังฝึกซ้อม"],
  relaxing: ["Taking a break", "กำลังพักผ่อน"],
  watching: ["Watching the horizon", "กำลังมองเส้นขอบฟ้า"],
  working: ["Working", "กำลังทำงาน"],
  reading: ["Reading", "กำลังอ่านหนังสือ"],
} as const;
export type ActivityId = keyof typeof ACTIVITIES;

export interface RoutineBlock {
  flexible?: boolean;
  activityId?: ActivityId;
  days: Weekday[];
  from: string; // "HH:MM"
  to: string;   // "HH:MM"
  locationId: string;
  base?: BaseKey;
}

export interface CharacterMoodDefault {
  mood: string;
  energy: number;
  /** Arknights Operator Trust percentage (0..200). */
  trust: number;
  note: string;
}

export const MAX_OPERATOR_TRUST = 200;

export function getTrustTierLabel(trust: number): string {
  if (trust >= 200) return "Unbreakable Bond";
  if (trust >= 150) return "Sworn Ally";
  if (trust >= 100) return "Confidant";
  if (trust >= 50) return "Trusted";
  if (trust >= 25) return "Acquainted";
  return "Unfamiliar";
}

export function getMoraleStatusLabel(morale: number): string {
  if (morale >= 80) return "Energized";
  if (morale >= 50) return "Steady";
  if (morale >= 25) return "Fatigued";
  return "Exhausted";
}

export interface PreferredRestTime {
  from: string; // "HH:MM" (supports overnight windows like "22:00" -> "06:00")
  to: string;   // "HH:MM"
}

export const DEFAULT_PREFERRED_REST_TIME: PreferredRestTime = {
  from: "22:00",
  to: "06:00",
};

export interface CharacterRelationshipSeed {
  standing: string;
  affinity?: number; // -100..100 (optional starting affinity, defaults to 0)
  note: string;
}

export interface CharacterRelationshipState {
  fromCharacterId: string;
  toCharacterId: string;
  affinity: number; // -100..100
  standing: string;
  note: string;
  updatedDay?: number | null;
}

export interface CharacterConfig {
  id: string;
  name: string;
  shortDescription: string;
  /** Optional extra trigger names/nicknames (e.g. Thai transliterations) for relationship mention indexing. */
  aliases?: string[];
  attributes: CharacterAttributes;
  spriteLabels?: Partial<Record<BaseKey, string>>;
  spriteScale?: number;
  spriteOffsetX?: number;
  spriteOffsetY?: number;
  defaultMood: CharacterMoodDefault;
  routine: RoutineBlock[];
  /** Optional preferred rest window; falls back to DEFAULT_PREFERRED_REST_TIME (22:00-06:00) when unset. */
  preferredRestTime?: PreferredRestTime;
  /** Optional custom private room background filename stored in data/characters/<id>/ (e.g. "room.webp"). */
  roomBackground?: string;
  /** Optional starting lore relationships keyed by target characterId. */
  relationships?: Record<string, CharacterRelationshipSeed>;
}

export interface SdSpineInfo {
  skelUrl: string;
  atlasUrl: string;
}

export interface LoadedCharacter extends CharacterConfig {
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
  /** Optional Spine 3.8 Building SD chibi assets located in data/characters/<id>/sprites/sd/. */
  sdSpine?: SdSpineInfo;
  /** Resolved URL of the character's private room background (character-specific or default). */
  roomBackgroundUrl?: string;
  /** True when the character has their own custom room background uploaded. */
  hasCustomRoomBackground?: boolean;
}
