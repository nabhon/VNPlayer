import {
  resolveBaseSprite,
  type BaseKey,
  type CharacterMemory,
  type CharacterRuntimeState,
  type ChatHistoryEntry,
  type LoadedCharacter,
  type LoadedLocation,
  type PresentNpc,
  type RoamSceneState,
  type VNTurnResponse,
  type WorldClock,
} from "@vnplayer/shared";
import { advanceClock, createClock, sleepUntilMorning } from "./clock.ts";
import { findActiveRoutine, resolvePresentNpcs } from "./routine.ts";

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
  private chatHistories = new Map<string, ChatHistoryEntry[]>();
  private characterMemories = new Map<string, CharacterMemory>();
  private nextMessageId = 1;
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

  getCharacterState(character: LoadedCharacter): CharacterRuntimeState {
    this.ensureCharacterStates([character]);
    return this.runtimeStates.get(character.id)!;
  }

  getEffectiveBase(character: LoadedCharacter): BaseKey {
    const state = this.getCharacterState(character);
    if (state.currentBase) {
      return resolveBaseSprite(character.availableBases, state.currentBase);
    }
    const activeRoutine = findActiveRoutine(character, this.clock);
    return resolveBaseSprite(
      character.availableBases,
      activeRoutine?.base ?? "default"
    );
  }

  getChatHistory(characterId: string): ChatHistoryEntry[] {
    return [...(this.chatHistories.get(characterId) ?? [])];
  }

  getMemory(characterId: string): CharacterMemory {
    const existing = this.characterMemories.get(characterId);
    if (existing) return { ...existing };
    return {
      characterId,
      summary: "",
      lastSummarizedMsgId: 0,
    };
  }

  setMemory(
    characterId: string,
    summary: string,
    lastSummarizedMsgId?: number
  ): CharacterMemory {
    const prev = this.getMemory(characterId);
    const next: CharacterMemory = {
      characterId,
      summary,
      lastSummarizedMsgId:
        typeof lastSummarizedMsgId === "number"
          ? lastSummarizedMsgId
          : prev.lastSummarizedMsgId,
    };
    this.characterMemories.set(characterId, next);
    return { ...next };
  }

  recordChatTurn(
    character: LoadedCharacter,
    locationId: string,
    playerMessage: string,
    rawAssistantOutput: string,
    turn: VNTurnResponse,
    minutesPerTurn = 5
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(character);
    const history = this.chatHistories.get(character.id) ?? [];

    history.push({
      id: this.nextMessageId++,
      characterId: character.id,
      role: "user",
      rawText: playerMessage,
      locationId,
      day: this.clock.day,
      formattedTime: this.clock.formattedTime,
    });

    // Advance clock for the conversation turn
    this.clock = advanceClock(this.clock, minutesPerTurn);

    // Apply sprite updates from beats (last beat's face & any base switch)
    for (const beat of turn.beats) {
      state.currentFace = beat.face;
      if (beat.base) {
        state.currentBase = beat.base;
      }
    }

    // Apply mood / affection / energy updates
    if (turn.moodUpdate) {
      if (turn.moodUpdate.mood) state.mood = turn.moodUpdate.mood;
      if (turn.moodUpdate.note) state.statusNote = turn.moodUpdate.note;
      if (typeof turn.moodUpdate.affectionDelta === "number") {
        state.affection = Math.max(
          0,
          Math.min(100, state.affection + turn.moodUpdate.affectionDelta)
        );
      }
      if (typeof turn.moodUpdate.energyDelta === "number") {
        state.energy = Math.max(
          0,
          Math.min(100, state.energy + turn.moodUpdate.energyDelta)
        );
      }
    }
    state.lastInteractedDay = this.clock.day;

    history.push({
      id: this.nextMessageId++,
      characterId: character.id,
      role: "assistant",
      rawText: rawAssistantOutput,
      beats: turn.beats,
      locationId,
      day: this.clock.day,
      formattedTime: this.clock.formattedTime,
    });

    this.chatHistories.set(character.id, history);
    this.invalidateSceneCache();

    return {
      characterState: { ...state },
      clock: this.clock,
    };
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
