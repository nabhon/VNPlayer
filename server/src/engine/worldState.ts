import type {
  CharacterRuntimeState,
  LoadedCharacter,
  LoadedLocation,
  PresentNpc,
  RoamSceneState,
  WorldClock,
} from "@vnplayer/shared";
import { advanceClock, createClock, sleepUntilMorning } from "./clock.ts";
import { resolvePresentNpcs } from "./routine.ts";

export interface WorldStateOptions {
  initialLocationId?: string;
  initialDay?: number;
  initialWeekdayIndex?: number;
  initialMinuteOfDay?: number;
  rng?: () => number;
}

export class WorldStateManager {
  private clock: WorldClock;
  private currentLocationId: string | null;
  private runtimeStates = new Map<string, CharacterRuntimeState>();
  private rng: () => number;

  private cachedSceneKey: string | null = null;
  private cachedPresentNpcs: PresentNpc[] = [];

  constructor(options: WorldStateOptions = {}) {
    this.clock = createClock(
      options.initialDay ?? 1,
      options.initialWeekdayIndex ?? 0,
      options.initialMinuteOfDay ?? 510 // 08:30
    );
    this.currentLocationId = options.initialLocationId ?? null;
    this.rng = options.rng ?? Math.random;
  }

  private ensureCharacterStates(characters: readonly LoadedCharacter[]): void {
    for (const char of characters) {
      if (!this.runtimeStates.has(char.id)) {
        this.runtimeStates.set(char.id, {
          characterId: char.id,
          mood: char.defaultMood.mood,
          energy: char.defaultMood.energy,
          affection: char.defaultMood.affection,
          statusNote: char.defaultMood.note,
          currentBase: null,
          currentFace: "neutral",
          lastInteractedDay: null,
        });
      }
    }
  }

  private resolveCurrentLocation(
    locations: readonly LoadedLocation[]
  ): LoadedLocation {
    if (locations.length === 0) {
      throw new Error("No locations found in data/locations/");
    }
    if (this.currentLocationId) {
      const match = locations.find((l) => l.id === this.currentLocationId);
      if (match) return match;
    }
    const preferred =
      locations.find((l) => l.id === "classroom") ?? locations[0]!;
    this.currentLocationId = preferred.id;
    return preferred;
  }

  private invalidateSceneCache(): void {
    this.cachedSceneKey = null;
  }

  getClock(): WorldClock {
    return this.clock;
  }

  getScene(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    this.ensureCharacterStates(characters);
    const location = this.resolveCurrentLocation(locations);

    const sceneKey = `${location.id}:${this.clock.day}:${this.clock.minuteOfDay}:${characters.map((c) => c.id).join(",")}`;
    if (this.cachedSceneKey !== sceneKey) {
      this.cachedPresentNpcs = resolvePresentNpcs(
        characters,
        location,
        this.clock,
        this.runtimeStates,
        this.rng
      );
      this.cachedSceneKey = sceneKey;
    }

    return {
      clock: this.clock,
      location,
      allLocations: [...locations],
      presentNpcs: this.cachedPresentNpcs,
    };
  }

  moveTo(
    targetLocationId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    travelMinutes = 10
  ): RoamSceneState {
    const target = locations.find((l) => l.id === targetLocationId);
    if (!target) {
      throw new Error(`Unknown location "${targetLocationId}"`);
    }
    if (this.currentLocationId !== target.id) {
      this.currentLocationId = target.id;
      this.clock = advanceClock(this.clock, travelMinutes);
      this.invalidateSceneCache();
    }
    return this.getScene(characters, locations);
  }

  wait(
    minutes: number,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    const safeMinutes = Math.max(1, Math.min(1440, Math.floor(minutes)));
    this.clock = advanceClock(this.clock, safeMinutes);
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }

  sleep(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    this.clock = sleepUntilMorning(this.clock, 480);
    // Reset temporary outfit overrides & restore energy on a new day
    for (const [id, state] of this.runtimeStates.entries()) {
      const char = characters.find((c) => c.id === id);
      state.energy = char?.defaultMood.energy ?? 80;
      state.currentBase = null;
    }
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }
}
