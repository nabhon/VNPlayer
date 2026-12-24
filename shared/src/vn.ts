import type { BaseKey, FaceKey } from "./sprites.ts";
import type { SdSpineInfo } from "./character.ts";
import type { AnchorSlot, LoadedLocation } from "./location.ts";
import type {
  ActiveScenario,
  CharacterRuntimeState,
  IncomingCallEvent,
  WorldClock,
} from "./world.ts";
import type { ChatMessagePayload } from "./preset.ts";
import type { TriggeredLoreDebug } from "./lorebook.ts";

export const CHOICE_INTERACTIONS = [
  "reply", "gesture", "observe", "comfort", "tease", "invite", "activity", "assist", "discuss", "intimate",
] as const;
export type ChoiceInteraction = typeof CHOICE_INTERACTIONS[number];

export type SpritePosition = "normal" | "close" | "very_close";
export const SPRITE_POSITIONS: readonly SpritePosition[] = [
  "normal",
  "close",
  "very_close",
];

export type BeatEffect =
  | "emphasis"
  | "hesitate"
  | "lean_in"
  | "startled"
  | "shake"
  | "shake_hard"
  | "hop"
  | "nod"
  | "tremble"
  | "lunge"
  | "recoil";
export const BEAT_EFFECTS: readonly BeatEffect[] = [
  "emphasis", "hesitate", "lean_in", "startled",
  "shake",
  "shake_hard",
  "hop",
  "nod",
  "tremble",
  "lunge",
  "recoil",
];

export interface VNBeat {
  proposalId?: string;
  pauseBeforeMs?: number;
  speed?: "instant" | "slow" | "normal" | "fast";
  reaction?: { characterId: string; face?: FaceKey; fx?: BeatEffect };
  face: FaceKey;
  base?: BaseKey;
  pos?: SpritePosition;
  fx?: BeatEffect;
  action?: string;
  dialogue?: string;
}

export interface MoodUpdate {
  mood?: string;
  energyDelta?: number;
  trustDelta?: number;
  note?: string;
}

export interface LocationMoveSuggestion {
  locationId: string;
  locationName: string;
  reason?: string;
}

export interface ComeOverSuggestion {
  characterId: string;
  targetLocationId: string;
  targetLocationName: string;
  reason?: string;
}

export interface RelationshipUpdate {
  targetCharacterId: string;
  delta?: number;
  standing?: string;
  note?: string;
}

export const AUTONOMY_MODES = ["off", "light", "normal"] as const;
export type AutonomyMode = typeof AUTONOMY_MODES[number];
export interface AutonomyPreview {
  saveId: string;
  mode: AutonomyMode;
  decisions: { actor: string; reason: string; active: boolean }[];
}

export interface MeetingProposal {
  dayOffset: number;
  time: string;
  location: string;
  duration: number;
  activity: string;
}

export interface Appointment {
  id: string;
  start: number;
  end: number;
  locationId: string;
  venue: string;
  activity: string;
  participants: string[];
  names: string[];
  travel: number;
  status: "pending" | "confirmed" | "declined" | "canceled" | "attended" | "skipped" | "blocked" | "expired";
  reason?: string;
}

export interface VNTurnResponse {
  innerThought?: string;
  appointment?: MeetingProposal;
  beats: VNBeat[];
  moodUpdate?: MoodUpdate;
  moveSuggestion?: LocationMoveSuggestion;
  comeOverSuggestion?: ComeOverSuggestion;
  relationshipUpdates?: RelationshipUpdate[];
  nextSpeaker?: string; // optional character ID or "user" for group auto-chaining
}

export interface ChatHistoryEntry {
  delivery?: import("./playerDelivery.ts").PlayerDelivery;
  id: number;
  characterId: string;
  speakerCharacterId?: string;
  role: "user" | "assistant" | "system";
  rawText: string;
  beats?: VNBeat[];
  locationId: string;
  day: number;
  formattedTime: string;
}

export interface CharacterMemory {
  characterId: string;
  summary: string;
  lastSummarizedMsgId: number;
}

export interface MemoryEntry {
  id: number;
  characterId: string;
  day: number;
  locationId: string;
  participants: string;
  content: string;
  createdAt: string;
}

export interface TurnDebugInfo {
  messages: ChatMessagePayload[];
  rawOutput: string;
  innerThought?: string;
  triggeredLore?: TriggeredLoreDebug[];
  estimatedTokens: number;
  trimmedHistoryCount: number;
  providerKind: string;
  model: string;
}

export interface ChatTurnResult {
  characterId: string;
  beats: VNBeat[];
  moodUpdate?: MoodUpdate;
  moveSuggestion?: LocationMoveSuggestion;
  comeOverSuggestion?: ComeOverSuggestion;
  relationshipUpdates?: RelationshipUpdate[];
  characterState: CharacterRuntimeState;
  clock: WorldClock;
  rawOutput: string;
  debug?: TurnDebugInfo;
}

export interface OpenConversationResult {
  mode: "opening" | "resume" | "missed" | "arrival";
  answered?: boolean;
  missedCallsTonight?: number;
  priorMissedCallsTonight?: number;
  pickupChance?: number;
  elapsedMinutes: number | null;
  characterId: string;
  beats: VNBeat[];
  characterState: CharacterRuntimeState;
  clock: WorldClock;
  debug?: TurnDebugInfo;
}

export interface GroupSpeakerTurn {
  speakerCharacterId: string;
  speakerName: string;
  beats: VNBeat[];
  moodUpdate?: MoodUpdate;
  moveSuggestion?: LocationMoveSuggestion;
  characterState: CharacterRuntimeState;
  rawOutput: string;
}

export interface GroupTurnResult {
  groupKey: string;
  speakerCharacterId: string;
  speakerName: string;
  participantIds: string[];
  beats: VNBeat[];
  turns: GroupSpeakerTurn[];
  moodUpdate?: MoodUpdate;
  moveSuggestion?: LocationMoveSuggestion;
  characterState: CharacterRuntimeState;
  clock: WorldClock;
  rawOutput: string;
  debug?: TurnDebugInfo;
}

export interface PresentNpc {
  activity?: string;
  resting?: boolean;
  characterId: string;
  name: string;
  base: BaseKey;
  face: FaceKey;
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
  sdSpine?: SdSpineInfo;
  spriteScale: number;
  spriteOffsetX: number;
  spriteOffsetY: number;
  mood: string;
  slot: AnchorSlot;
}

export interface OperatorEncounter {
  id: string;
  pair: [string, string];
  locationId: string;
  day: number;
}

export interface EncounterRecord extends OperatorEncounter {
  transcript: { speaker: string; text: string; face?: string }[];
  summary: string;
  changes: { from: string; to: string; delta: number; reason: string }[];
}

export interface RoamSceneState {
  reminder?: Appointment;
  operatorEncounter?: OperatorEncounter;
  responseLanguage?: "en" | "th";
  saveId?: string;
  clock: WorldClock;
  location: LoadedLocation;
  allLocations: LoadedLocation[];
  presentNpcs: PresentNpc[];
  activeScenario?: ActiveScenario | null;
  incomingCall?: IncomingCallEvent | null;
}
