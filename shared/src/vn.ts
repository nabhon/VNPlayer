import type { BaseKey, FaceKey } from "./sprites.ts";
import type { AnchorSlot, LoadedLocation } from "./location.ts";
import type { WorldClock } from "./world.ts";

export interface VNBeat {
  face: FaceKey;
  base?: BaseKey;
  action?: string;
  dialogue?: string;
}

export interface MoodUpdate {
  mood?: string;
  energyDelta?: number;
  affectionDelta?: number;
  note?: string;
}

export interface VNTurnResponse {
  beats: VNBeat[];
  moodUpdate?: MoodUpdate;
}

export interface PresentNpc {
  characterId: string;
  name: string;
  base: BaseKey;
  face: FaceKey;
  availableBases: BaseKey[];
  availableFaces: FaceKey[];
  mood: string;
  slot: AnchorSlot;
}

export interface RoamSceneState {
  clock: WorldClock;
  location: LoadedLocation;
  allLocations: LoadedLocation[];
  presentNpcs: PresentNpc[];
}
