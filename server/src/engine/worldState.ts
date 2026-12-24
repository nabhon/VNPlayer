import {
  checkLocationAccess,
  findLocationRoute,
  getPrivateRoomId,
  MAX_OPERATOR_TRUST,
  resolveBaseSprite,
  resolveFaceSprite,
  type ActiveScenario,
  type BaseKey,
  type CharacterDirectoryEntry,
  type CharacterMemory,
  type CharacterRelationshipState,
  type CharacterRuntimeState,
  type ChatHistoryEntry,
  type IncomingCallEvent,
  type LoadedCharacter,
  type LoadedLocation,
  type MemoryEntry,
  type PresentNpc,
  type RelationshipUpdate,
  type RoamSceneState,
  type SaveSlotSummary,
  type TimePeriod,
  type VNTurnResponse,
  type WorldClock,
  type WorldRoamingMode,
} from "@vnplayer/shared";
import {
  advanceClock,
  createClock,
  skipToPeriod,
  sleepUntilMorning,
} from "./clock.ts";
import {
  findActiveRoutine,
  resolveCharacterPlacement,
  buildOverflowSlot,
  resolvePresentNpcs,
} from "./routine.ts";
import { resolveRelationshipState } from "./relationships.ts";
import type { DatabaseRepository } from "../db/repository.ts";
import type { Encounters } from "./encounters.ts";
import { activityFor } from "./routine.ts";
import { makeGroupKey } from "./groupTurn.ts";
import { stripMindTag } from "./parser.ts";

import { minute, type Schedule, type TimeAction, type ScheduleContext } from "./schedule.ts";

export interface WorldStateOptions {
  schedule?: Schedule;
  encounters?: Encounters;
  getLanguage?: () => "en" | "th";
  repo?: DatabaseRepository;
  initialLocationId?: string;
  initialDay?: number;
  initialWeekdayIndex?: number;
  initialMinuteOfDay?: number;
  rng?: () => number;
  getRoamingMode?: () => WorldRoamingMode;
  getDndEnabled?: () => boolean;
}

const ACTIVE_SAVE_SETTING_KEY = "active_save_id";

export function getNightCycleKey(clock: WorldClock): number | null {
  if (clock.period !== "night") return null;
  // 21:00..23:59 on Day N and 00:00..04:59 on Day N+1 belong to Night N
  return clock.minuteOfDay < 300 ? clock.day - 1 : clock.day;
}

export function computeCallPickupChance(
  clock: WorldClock,
  state: CharacterRuntimeState,
  missedCallsTonight = 0
): number {
  if (clock.period !== "night") return 1;
  // Night spans 21:00 (1260) -> 04:59 (299) = 480 minutes
  const minutesIntoNight =
    clock.minuteOfDay >= 1260
      ? clock.minuteOfDay - 1260
      : 180 + clock.minuteOfDay;
  const lateness = Math.max(0, Math.min(1, minutesIntoNight / 480));
  // 0.85 at 21:00 -> 0.15 at 04:59
  let chance = 0.85 - 0.7 * lateness;
  if (state.restingLocationId) chance -= 0.15;
  if (state.trust >= 100) chance += 0.1;
  if (missedCallsTonight > 0) {
    chance += Math.min(0.2, missedCallsTonight * 0.05);
  }
  return Math.max(0.1, Math.min(0.95, Math.round(chance * 1000) / 1000));
}

export interface RemoteCallAttemptResult {
  answered: boolean;
  pickupChance: number;
  missedCallsTonight: number;
  priorMissedCallsTonight: number;
  clock: WorldClock;
}

export interface RoomVisitAttemptResult {
  answered: boolean;
  pickupChance: number;
  missedCallsTonight: number;
  priorMissedCallsTonight: number;
  clock: WorldClock;
  message?: string;
  scene?: RoamSceneState;
}

export class WorldStateManager {
  readonly schedule?: Schedule;
  private actors: readonly LoadedCharacter[] = [];
  private places: readonly LoadedLocation[] = [];
  readonly encounters?: Encounters;
  private getLanguage?: WorldStateOptions["getLanguage"];
  private repo?: DatabaseRepository;
  private activeSaveId = "slot_default";
  private playerName = "Player";
  private clock: WorldClock;
  private currentLocationId: string | null;
  private companionOverride: { characterIds: string[]; locationId: string } | null = null;
  private activeScenario: ActiveScenario | null = null;
  private incomingCall: IncomingCallEvent | null = null;
  private lastIncomingAbsMinute: number | null = null;
  private incomingCallsDay: number | null = null;
  private incomingCallsTodayCount = 0;
  private lastIncomingDayByChar = new Map<string, number>();
  private privateRoomInvite: { locationId: string; ownerCharacterId: string } | null = null;
  private remoteMeetupInvite: { locationId: string; characterId: string } | null = null;
  private missedCallsNightKey: number | null = null;
  private missedCallsByChar = new Map<string, number>();
  private runtimeStates = new Map<string, CharacterRuntimeState>();
  private relationships = new Map<string, CharacterRelationshipState>();
  private chatHistories = new Map<string, ChatHistoryEntry[]>();
  private characterMemories = new Map<string, CharacterMemory>();
  private threadSummarizedWatermarks = new Map<string, number>();
  private nextMessageId = 1;
  private rng: () => number;
  private getRoamingModeFn?: () => WorldRoamingMode;
  private getDndEnabledFn?: () => boolean;
  private shuffleSeed = 0;

  private cachedSceneKey: string | null = null;
  private cachedPresentNpcs: PresentNpc[] = [];

  constructor(options: WorldStateOptions = {}) {
    this.schedule = options.schedule;
    this.encounters = options.encounters;
    this.getLanguage = options.getLanguage;
    this.repo = options.repo;
    this.rng = options.rng ?? Math.random;
    this.getRoamingModeFn = options.getRoamingMode;
    this.getDndEnabledFn = options.getDndEnabled;
    this.clock = createClock(
      options.initialDay ?? 1,
      options.initialWeekdayIndex ?? 0,
      options.initialMinuteOfDay ?? 510 // 08:30
    );
    this.currentLocationId = options.initialLocationId ?? null;

    if (this.repo) {
      this.bootstrapFromDb(options);
    }
  }

  private bootstrapFromDb(options: WorldStateOptions): void {
    if (!this.repo) return;
    const savedActiveId = this.repo.getSetting<string>(ACTIVE_SAVE_SETTING_KEY);
    const existing =
      (savedActiveId ? this.repo.getSave(savedActiveId) : null) ??
      this.repo.listSaves()[0] ??
      null;

    if (existing) {
      this.hydrateFromSave(existing);
    } else {
      const created = this.repo.createSave({
        id: "slot_default",
        name: "Auto Save",
        playerName: "Player",
        currentLocationId: options.initialLocationId ?? "classroom",
        day: this.clock.day,
        weekdayIndex: this.clock.weekdayIndex,
        minuteOfDay: this.clock.minuteOfDay,
      });
      this.repo.setSetting(ACTIVE_SAVE_SETTING_KEY, created.id);
      this.hydrateFromSave(created);
    }
  }

  private hydrateFromSave(save: SaveSlotSummary): void {
    this.activeSaveId = save.id;
    this.playerName = save.playerName;
    this.currentLocationId = save.currentLocationId;
    this.clock = createClock(save.day, save.weekdayIndex, save.minuteOfDay);
    this.runtimeStates = this.repo
      ? this.repo.getAllCharacterStates(save.id)
      : new Map();
    this.relationships = this.repo
      ? this.repo.getRelationshipsForSave(save.id)
      : new Map();
    const savedCompanion = this.repo?.getSetting<{
      characterIds: string[];
      locationId: string;
    } | null>(`companion_override:${save.id}`);
    this.companionOverride =
      savedCompanion &&
      Array.isArray(savedCompanion.characterIds) &&
      typeof savedCompanion.locationId === "string"
        ? savedCompanion
        : null;
    const savedScenario = this.repo?.getSetting<ActiveScenario | null>(
      `active_scenario:${save.id}`
    );
    this.activeScenario =
      savedScenario &&
      typeof savedScenario.id === "string" &&
      typeof savedScenario.locationId === "string" &&
      Array.isArray(savedScenario.characterIds)
        ? savedScenario
        : null;
    this.chatHistories.clear();
    this.characterMemories.clear();
    this.threadSummarizedWatermarks.clear();
    this.invalidateSceneCache();
  }

  private persistCompanionOverride(): void {
    this.repo?.setSetting(
      `companion_override:${this.activeSaveId}`,
      this.companionOverride
    );
  }

  private persistActiveScenario(): void {
    this.repo?.setSetting(
      `active_scenario:${this.activeSaveId}`,
      this.activeScenario
    );
  }

  getIncomingCall(): IncomingCallEvent | null {
    return this.incomingCall;
  }

  clearIncomingCall(): void {
    this.incomingCall = null;
  }

  /**
   * Spam-proof global incoming PRTS call roll (scales cleanly to 100+ operators):
   * - Blocked when DND is ON, Scenario Mode is active, or an incoming call is already pending.
   * - Global cooldown: >= 180 in-game minutes (3h) between calls, max 2 calls/day.
   * - Quiet hours (23:00-07:00): only high-Trust (>= 75%) operators may call.
   * - Weighted toward familiar/higher-Trust operators; 0 LLM tokens until answered.
   */
  private maybeTriggerIncomingCall(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): void {
    if (this.getDndEnabledFn?.()) return;
    if (this.activeScenario || this.incomingCall) return;
    if (characters.length === 0) return;

    if (this.incomingCallsDay !== this.clock.day) {
      this.incomingCallsDay = this.clock.day;
      this.incomingCallsTodayCount = 0;
    }
    if (this.incomingCallsTodayCount >= 2) return;

    const absMin = (this.clock.day - 1) * 1440 + this.clock.minuteOfDay;
    if (
      this.lastIncomingAbsMinute !== null &&
      absMin - this.lastIncomingAbsMinute < 180
    ) {
      return;
    }

    // Single global roll (~30% chance when off cooldown)
    if (this.rng() >= 0.3) return;

    const scene = this.getScene(characters, locations);
    const presentIds = new Set(scene.presentNpcs.map((n) => n.characterId));
    const isQuietHours =
      this.clock.minuteOfDay >= 23 * 60 || this.clock.minuteOfDay < 7 * 60;

    const weighted: Array<{
      char: LoadedCharacter;
      state: CharacterRuntimeState;
      locName: string | null;
      weight: number;
    }> = [];

    for (const char of characters) {
      if (presentIds.has(char.id)) continue;
      const state = this.getCharacterState(char);
      const lastCallDay = this.lastIncomingDayByChar.get(char.id);
      if (lastCallDay !== undefined && this.clock.day - lastCallDay < 2) {
        continue;
      }

      const locInfo = this.getCharacterCurrentLocation(char, locations);
      if (locInfo.isResting) continue;
      if (isQuietHours && state.trust < 75) continue;

      const interactedRecently =
        state.lastInteractedDay !== null &&
        this.clock.day - state.lastInteractedDay <= 3;

      let weight = 0.5;
      if (state.trust >= 50) {
        weight = 6;
      } else if (state.trust >= 25 || interactedRecently) {
        weight = 4;
      }

      weighted.push({ char, state, locName: locInfo.locationName, weight });
    }

    if (weighted.length === 0) return;

    const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
    let pick = this.rng() * totalWeight;
    let chosen = weighted[weighted.length - 1]!;
    for (const item of weighted) {
      pick -= item.weight;
      if (pick <= 0) {
        chosen = item;
        break;
      }
    }

    this.incomingCall = {
      id: `inc_${Date.now()}_${chosen.char.id}`,
      characterId: chosen.char.id,
      characterName: chosen.char.name,
      base: this.getEffectiveBase(chosen.char),
      face: chosen.state.currentFace,
      availableBases: chosen.char.availableBases,
      availableFaces: chosen.char.availableFaces,
      callerLocationName: chosen.locName,
      day: this.clock.day,
      minuteOfDay: this.clock.minuteOfDay,
    };
    this.lastIncomingAbsMinute = absMin;
    this.incomingCallsTodayCount += 1;
    this.lastIncomingDayByChar.set(chosen.char.id, this.clock.day);
  }

  getActiveScenario(): ActiveScenario | null {
    return this.activeScenario;
  }

  startScenario(
    params: {
      targetTime: string;
      locationId: string;
      characterIds: string[];
      prompt: string;
      mode?: "participant" | "narrator";
    },
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    const targetLoc = locations.find((l) => l.id === params.locationId);
    if (!targetLoc) {
      throw new Error(`Unknown location "${params.locationId}"`);
    }
    const mode = params.mode === "narrator" ? "narrator" : "participant";
    const uniqueCharIds = [...new Set(params.characterIds)]
      .filter((id) => characters.some((c) => c.id === id))
      .slice(0, 3);
    if (uniqueCharIds.length === 0) {
      throw new Error("Select at least one operator for the scenario");
    }
    const cleanPrompt = params.prompt.trim();
    if (!cleanPrompt) {
      throw new Error("Scenario description is required");
    }

    const match = /^(\d{1,2}):(\d{2})$/.exec(params.targetTime.trim());
    if (!match) {
      throw new Error('targetTime must be in "HH:MM" format');
    }
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      throw new Error("Invalid time value");
    }
    const targetMinute = hh * 60 + mm;

    this.ensureCharacterStates(characters);

    const previousClock = this.clock;
    // If targetTime < current time, schedule for the NEXT day
    if (targetMinute < this.clock.minuteOfDay) {
      this.clock = createClock(
        this.clock.day + 1,
        (this.clock.weekdayIndex + 1) % 7,
        targetMinute
      );
      this.applyOvernightRestRecovery(characters, locations);
    } else if (targetMinute > this.clock.minuteOfDay) {
      const elapsed = targetMinute - this.clock.minuteOfDay;
      this.clock = createClock(
        this.clock.day,
        this.clock.weekdayIndex,
        targetMinute
      );
      this.applyPassiveRestRecovery(elapsed, characters, locations);
    }

    this.repo?.setTransition(this.activeSaveId);
    this.encounters?.dismiss(this.activeSaveId);
    this.currentLocationId = targetLoc.id;
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.syncMissedCallsNight();

    // Clear resting flags on scenario participants so they are active in the scene
    for (const id of uniqueCharIds) {
      const char = characters.find((c) => c.id === id);
      if (!char) continue;
      const st = this.getCharacterState(char);
      if (st.restingLocationId) {
        st.restingLocationId = null;
        this.repo?.upsertCharacterState(this.activeSaveId, st);
      }
    }

    this.activeScenario = {
      id: `scenario_${Date.now()}`,
      mode,
      prompt: cleanPrompt,
      locationId: targetLoc.id,
      characterIds: uniqueCharIds,
      startedDay: this.clock.day,
      startedMinuteOfDay: this.clock.minuteOfDay,
    };
    this.companionOverride = {
      locationId: targetLoc.id,
      characterIds: uniqueCharIds,
    };
    const scenarioClock = this.clock;
    this.clock = previousClock;
    this.advanceTo(scenarioClock, "skip", characters, locations);
    this.persistActiveScenario();
    this.persistCompanionOverride();
    this.persistWorldToDb();
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }

  endScenario(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    const ending = this.activeScenario;
    if (ending && ending.characterIds.length >= 1) {
      const isNarrator = ending.mode === "narrator";
      const isSingleParticipant = !isNarrator && ending.characterIds.length === 1;
      const groupKey = isNarrator
        ? ending.characterIds.length === 1
          ? `narrator:${ending.characterIds[0]}`
          : makeGroupKey(ending.characterIds)
        : isSingleParticipant
          ? ending.characterIds[0]!
          : makeGroupKey(ending.characterIds);
      const history = isSingleParticipant
        ? this.getChatHistory(groupKey)
        : this.getGroupChatHistory(groupKey);
      const sceneLines = history
        .filter(
          (e) =>
            (e.role === "assistant" || (!isNarrator && e.role === "user")) &&
            (e.day > ending.startedDay ||
              (e.day === ending.startedDay && e.locationId === ending.locationId))
        )
        .slice(-8)
        .map((e) => {
          const speakerName =
            e.role === "user"
              ? this.playerName
              : (characters.find((c) => c.id === (e.speakerCharacterId ?? e.characterId))?.name ??
                e.speakerCharacterId ??
                e.characterId);
          const text =
            e.beats?.map((b) => b.dialogue || b.action || "").filter(Boolean).join(" ") ||
            stripMindTag(e.rawText);
          return `${speakerName}: ${text.slice(0, 140)}`;
        });
      if (sceneLines.length > 0) {
        const operatorNames = ending.characterIds.map(
          (id) => characters.find((c) => c.id === id)?.name ?? id
        );
        const participantNames = isNarrator
          ? operatorNames.join(", ")
          : [this.playerName, ...operatorNames].join(", ");
        const locName = locations.find((l) => l.id === ending.locationId)?.name ?? ending.locationId;
        const summary = `[Scene at ${locName} (${ending.prompt.slice(0, 120)})] ${sceneLines.join(" | ")}`.slice(0, 750);
        for (const charId of ending.characterIds) {
          this.addMemoryEntry({
            characterId: charId,
            day: this.clock.day,
            locationId: ending.locationId,
            participants: participantNames,
            content: summary,
          });
        }
      }
    }
    this.activeScenario = null;
    this.incomingCall = null;
    this.companionOverride = null;
    this.persistActiveScenario();
    this.persistCompanionOverride();
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }

  /**
   * Keeps an operator present at the given face-to-face location until the next
   * explicit time pass (wait / sleep / skipToPeriod), location move, or shuffle.
   */
  pinCharacterAtLocation(characterId: string, locationId: string): void {
    if (!locationId || locationId === "comms_call") return;
    const existingIds =
      this.companionOverride && this.companionOverride.locationId === locationId
        ? this.companionOverride.characterIds
        : [];
    if (existingIds.includes(characterId)) return;
    this.companionOverride = {
      locationId,
      characterIds: [...existingIds, characterId],
    };
    this.persistCompanionOverride();
    this.invalidateSceneCache();
  }

  getActiveSaveId(): string {
    return this.activeSaveId;
  }

  getTransition(roster: string, location: string, regenerateId?: number) {
    return this.repo?.getTransition(this.activeSaveId, roster, location, regenerateId);
  }

  getPlayerName(): string {
    return this.playerName;
  }

  listSaves(): SaveSlotSummary[] {
    if (!this.repo) return [];
    return this.repo.listSaves();
  }

  createSave(
    name: string,
    playerName: string,
    startingLocationId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): { save: SaveSlotSummary; scene: RoamSceneState } {
    if (!this.repo) {
      throw new Error("SQLite repository is not configured");
    }
    const validLoc =
      locations.find((l) => l.id === startingLocationId) ?? locations[0];
    if (!validLoc) {
      throw new Error("No locations available");
    }

    const id = `slot_${Date.now()}`;
    const save = this.repo.createSave({
      id,
      name: name.trim() || "New Playthrough",
      playerName: playerName.trim() || "Player",
      currentLocationId: validLoc.id,
      day: 1,
      weekdayIndex: 0,
      minuteOfDay: 510, // 08:30
    });
    this.repo.setSetting(ACTIVE_SAVE_SETTING_KEY, save.id);
    this.hydrateFromSave(save);
    return { save, scene: this.getScene(characters, locations) };
  }

  createCheckpoint(name?: string): SaveSlotSummary {
    if (!this.repo) {
      throw new Error("SQLite repository is not configured");
    }
    this.repo.updateSaveWorld(
      this.activeSaveId,
      this.currentLocationId,
      this.clock.day,
      this.clock.weekdayIndex,
      this.clock.minuteOfDay
    );
    const id = `checkpoint_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultName = `Checkpoint — Day ${this.clock.day} (${this.clock.weekday} ${this.clock.formattedTime})`;
    return this.repo.cloneSave(
      this.activeSaveId,
      id,
      name?.trim() || defaultName
    );
  }

  loadSave(
    saveId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): { save: SaveSlotSummary; scene: RoamSceneState } {
    if (!this.repo) {
      throw new Error("SQLite repository is not configured");
    }
    const save = this.repo.getSave(saveId);
    if (!save) {
      throw new Error(`Save "${saveId}" not found`);
    }
    this.repo.setSetting(ACTIVE_SAVE_SETTING_KEY, save.id);
    this.hydrateFromSave(save);
    return { save, scene: this.getScene(characters, locations) };
  }

  deleteSave(
    saveId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): { activeSaveId: string; scene: RoamSceneState } {
    if (!this.repo) {
      throw new Error("SQLite repository is not configured");
    }
    const deleted = this.repo.deleteSave(saveId);
    if (!deleted) {
      throw new Error(`Save "${saveId}" not found`);
    }
    if (this.activeSaveId === saveId) {
      const fallback = this.repo.listSaves()[0];
      if (fallback) {
        this.repo.setSetting(ACTIVE_SAVE_SETTING_KEY, fallback.id);
        this.hydrateFromSave(fallback);
      } else {
        const recreated = this.repo.createSave({
          id: "slot_default",
          name: "Auto Save",
          playerName: "Player",
          currentLocationId: locations[0]?.id ?? "classroom",
          day: 1,
          weekdayIndex: 0,
          minuteOfDay: 510,
        });
        this.repo.setSetting(ACTIVE_SAVE_SETTING_KEY, recreated.id);
        this.hydrateFromSave(recreated);
      }
    }
    return {
      activeSaveId: this.activeSaveId,
      scene: this.getScene(characters, locations),
    };
  }

  scheduleContext(): ScheduleContext {
    const reserved = new Set<string>();
    if (this.privateRoomInvite) reserved.add(this.privateRoomInvite.ownerCharacterId);
    if (this.remoteMeetupInvite) reserved.add(this.remoteMeetupInvite.characterId);
    const pinned = new Map<string, string>();
    for (const lock of [this.companionOverride, this.activeScenario]) {
      if (lock) for (const id of lock.characterIds) pinned.set(id, lock.locationId);
    }
    return { save: this.activeSaveId, clock: this.clock, location: this.currentLocationId,
      actors: this.actors, places: this.places, states: this.runtimeStates, relationships: this.relationships, pinned, reserved,
      mode: this.resolveRoamingMode(), seed: this.shuffleSeed };
  }

  private advanceTo(next: WorldClock, action: TimeAction, actors = this.actors, places = this.places) {
    const before = this.clock;
    this.actors = actors;
    this.places = places;
    this.clock = next;
    if (!this.schedule || (minute(next) === minute(before) && action !== "skip")) return;
    const context = this.scheduleContext();
    if (action === "sleep" || action === "wait" || action === "skip") {
      context.pinned.clear();
      context.reserved.clear();
      const scenario = this.activeScenario;
      if (scenario) for (const id of scenario.characterIds) context.pinned.set(id, scenario.locationId);
    }
    try {
      this.schedule.db.transaction(() => {
        this.schedule!.advance(context, before, action);
        this.persistWorldToDb();
      })();
    } catch (error) {
      this.clock = before;
      throw error;
    }
  }

  respondToMeeting(id: string, action: string) {
    const item = this.schedule!.respond(this.scheduleContext(), id, action);
    this.invalidateSceneCache();
    return item;
  }

  private persistWorldToDb(): void {
    if (!this.repo || !this.currentLocationId) return;
    this.repo.updateSaveWorld(
      this.activeSaveId,
      this.currentLocationId,
      this.clock.day,
      this.clock.weekdayIndex,
      this.clock.minuteOfDay
    );
  }

  private ensureCharacterStates(characters: readonly LoadedCharacter[]): void {
    for (const char of characters) {
      if (!this.runtimeStates.has(char.id)) {
        const fromDb = this.repo?.getCharacterState(this.activeSaveId, char.id);
        const state: CharacterRuntimeState = fromDb ?? {
          characterId: char.id,
          mood: char.defaultMood.mood,
          energy: char.defaultMood.energy,
          trust: char.defaultMood.trust,
          statusNote: char.defaultMood.note,
          currentBase: null,
          currentFace: "neutral",
          lastInteractedDay: null,
          lastInteractedMinute: null,
        };
        this.runtimeStates.set(char.id, state);
        if (!fromDb && this.repo) {
          this.repo.upsertCharacterState(this.activeSaveId, state);
        }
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
      locations.find((l) => l.id === "classroom") ??
      locations.find((l) => !l.isPrivateRoom) ??
      locations[0]!;
    this.currentLocationId = preferred.id;
    this.persistWorldToDb();
    return preferred;
  }

  invalidateSceneCache(): void {
    this.cachedSceneKey = null;
  }

  getClock(): WorldClock {
    return this.clock;
  }

  getRelationships(): Map<string, CharacterRelationshipState> {
    return this.relationships;
  }

  getAllRelationshipsList(
    characters: readonly LoadedCharacter[]
  ): CharacterRelationshipState[] {
    const merged = new Map<string, CharacterRelationshipState>();
    const validIds = new Set(characters.map((c) => c.id));

    // Seed from character.json starting relationships
    for (const char of characters) {
      for (const [targetId, seed] of Object.entries(char.relationships ?? {})) {
        if (!validIds.has(targetId) || targetId === char.id) continue;
        const key = `${char.id}::${targetId}`;
        merged.set(key, {
          fromCharacterId: char.id,
          toCharacterId: targetId,
          affinity: Math.max(-100, Math.min(100, Math.round(seed.affinity ?? 0))),
          standing: seed.standing?.trim() || "Colleague",
          note: seed.note?.trim() || "",
          updatedDay: null,
        });
      }
    }

    // Override with live SQLite/runtime relationships for active save
    for (const [key, rel] of this.relationships.entries()) {
      if (validIds.has(rel.fromCharacterId) && validIds.has(rel.toCharacterId)) {
        merged.set(key, rel);
      }
    }

    return [...merged.values()].sort(
      (a, b) =>
        a.fromCharacterId.localeCompare(b.fromCharacterId) ||
        b.affinity - a.affinity ||
        a.toCharacterId.localeCompare(b.toCharacterId)
    );
  }

  applyRelationshipUpdates(
    speaker: LoadedCharacter,
    updates: readonly RelationshipUpdate[] | undefined,
    allCharacters: readonly LoadedCharacter[]
  ): CharacterRelationshipState[] {
    if (!updates || updates.length === 0) return [];
    const applied: CharacterRelationshipState[] = [];

    for (const upd of updates) {
      const needle = upd.targetCharacterId.trim().toLowerCase();
      const target = allCharacters.find(
        (c) =>
          c.id !== speaker.id &&
          (c.id.toLowerCase() === needle ||
            c.name.toLowerCase() === needle ||
            (c.aliases ?? []).some((a) => a.toLowerCase() === needle))
      );
      if (!target) continue;

      const current = resolveRelationshipState(
        speaker,
        target.id,
        this.relationships
      );
      const nextAffinity =
        typeof upd.delta === "number"
          ? Math.max(-100, Math.min(100, current.affinity + upd.delta))
          : current.affinity;
      const nextStanding = upd.standing?.trim() || current.standing;
      const nextNote = upd.note?.trim() || current.note;

      const next: CharacterRelationshipState = {
        fromCharacterId: speaker.id,
        toCharacterId: target.id,
        affinity: nextAffinity,
        standing: nextStanding,
        note: nextNote,
        updatedDay: this.clock.day,
      };
      this.relationships.set(`${speaker.id}::${target.id}`, next);
      this.repo?.upsertRelationship(this.activeSaveId, next);
      applied.push(next);
    }

    return applied;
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
    if (this.repo) {
      return this.repo.getChatHistory(this.activeSaveId, characterId);
    }
    return [...(this.chatHistories.get(characterId) ?? [])];
  }

  getGroupChatHistory(groupKey: string): ChatHistoryEntry[] {
    if (this.repo) {
      return this.repo.getGroupChatHistory(this.activeSaveId, groupKey);
    }
    return [...(this.chatHistories.get(groupKey) ?? [])];
  }

  recordGroupTurn(
    groupKey: string,
    speaker: LoadedCharacter,
    locationId: string,
    playerMessage: string | null,
    rawAssistantOutput: string,
    turn: VNTurnResponse,
    minutesPerTurn = 5,
    options?: { delivery?: ChatHistoryEntry["delivery"]; playerMessageRole?: "user" | "system"; isNarratorMode?: boolean }
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(speaker);
    const userDay = this.clock.day;
    const userMinute = this.clock.minuteOfDay;
    const userFormatted = this.clock.formattedTime;
    const msgRole = options?.playerMessageRole ?? "user";
    const isNarratorMode = Boolean(options?.isNarratorMode);

    if (playerMessage !== null) {
      if (this.repo) {
        this.repo.appendChatMessage({
          saveId: this.activeSaveId,
          characterId: speaker.id,
          groupKey,
          role: msgRole,
          delivery: options?.delivery,
          rawText: playerMessage,
          locationId,
          day: userDay,
          minuteOfDay: userMinute,
        });
      } else {
        const list = this.chatHistories.get(groupKey) ?? [];
        list.push({
          id: this.nextMessageId++,
          characterId: speaker.id,
          role: msgRole,
          delivery: options?.delivery,
          rawText: playerMessage,
          locationId,
          day: userDay,
          formattedTime: userFormatted,
        });
        this.chatHistories.set(groupKey, list);
      }
    }

    this.advanceTo(advanceClock(this.clock, minutesPerTurn), "talk");

    for (const beat of turn.beats) {
      state.currentFace = beat.face;
      if (beat.base) {
        state.currentBase = beat.base;
      }
    }

    if (turn.moodUpdate) {
      if (turn.moodUpdate.mood) state.mood = turn.moodUpdate.mood;
      if (turn.moodUpdate.note) state.statusNote = turn.moodUpdate.note;
      if (!isNarratorMode && typeof turn.moodUpdate.trustDelta === "number") {
        state.trust = Math.max(
          0,
          Math.min(MAX_OPERATOR_TRUST, state.trust + turn.moodUpdate.trustDelta)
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
    state.lastInteractedMinute = this.clock.minuteOfDay;
    this.pinCharacterAtLocation(speaker.id, locationId);

    if (this.repo) {
      const source = this.repo.appendChatMessage({
        saveId: this.activeSaveId,
        characterId: speaker.id,
        groupKey,
        speakerCharacterId: speaker.id,
        delivery: playerMessage === null ? options?.delivery : undefined,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        minuteOfDay: this.clock.minuteOfDay,
      });
      const participantIds = groupKey.replace(/^narrator:/, "").split("+");
      if (playerMessage) this.schedule?.knowledge.learn(this.activeSaveId, minute(this.clock), participantIds, playerMessage);
      if (!isNarratorMode) {
        const proposal = this.schedule?.propose(this.scheduleContext(), source, participantIds,
          userDay, turn.appointment);
        if (proposal && turn.beats.length) turn.beats[turn.beats.length - 1].proposalId = proposal.id;
      }
      this.repo.upsertCharacterState(this.activeSaveId, state);
      this.persistWorldToDb();
    } else {
      const list = this.chatHistories.get(groupKey) ?? [];
      list.push({
        id: this.nextMessageId++,
        characterId: speaker.id,
        speakerCharacterId: speaker.id,
        delivery: playerMessage === null ? options?.delivery : undefined,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        formattedTime: this.clock.formattedTime,
      });
      this.chatHistories.set(groupKey, list);
    }

    this.invalidateSceneCache();
    return { characterState: { ...state }, clock: this.clock };
  }

  replaceLastGroupAssistantTurn(
    groupKey: string,
    speaker: LoadedCharacter,
    locationId: string,
    rawAssistantOutput: string,
    turn: VNTurnResponse
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(speaker);
    const history = this.getGroupChatHistory(groupKey);
    const last = history[history.length - 1];

    if (last && last.role === "assistant") {
      if (this.repo) {
        this.repo.deleteMessageById(last.id);
      } else {
        const list = this.chatHistories.get(groupKey) ?? [];
        list.pop();
        this.chatHistories.set(groupKey, list);
      }
    }

    for (const beat of turn.beats) {
      state.currentFace = beat.face;
      if (beat.base) {
        state.currentBase = beat.base;
      }
    }
    if (turn.moodUpdate?.mood) state.mood = turn.moodUpdate.mood;
    if (turn.moodUpdate?.note) state.statusNote = turn.moodUpdate.note;

    if (this.repo) {
      const source = this.repo.appendChatMessage({
        replaces: last?.id,
        saveId: this.activeSaveId,
        characterId: speaker.id,
        groupKey,
        speakerCharacterId: speaker.id,
        delivery: last?.delivery,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        minuteOfDay: this.clock.minuteOfDay,
      });
      const proposal = this.schedule?.propose(this.scheduleContext(), source, groupKey.split("+"),
        last?.day ?? this.clock.day, turn.appointment, last?.id);
      if (proposal && turn.beats.length) turn.beats[turn.beats.length - 1].proposalId = proposal.id;
      this.repo.upsertCharacterState(this.activeSaveId, state);
    } else {
      const list = this.chatHistories.get(groupKey) ?? [];
      list.push({
        id: this.nextMessageId++,
        characterId: speaker.id,
        speakerCharacterId: speaker.id,
        delivery: last?.delivery,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        formattedTime: this.clock.formattedTime,
      });
      this.chatHistories.set(groupKey, list);
    }

    this.invalidateSceneCache();
    return { characterState: { ...state }, clock: this.clock };
  }

  getMemory(characterId: string): CharacterMemory {
    if (this.repo) {
      return this.repo.getMemory(this.activeSaveId, characterId);
    }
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
    if (this.repo) {
      this.repo.upsertMemory(this.activeSaveId, next);
    } else {
      this.characterMemories.set(characterId, next);
    }
    return { ...next };
  }

  /**
   * Returns the last summarized message ID for a specific conversation thread.
   * 1-on-1 threads use `character_memories.last_summarized_msg_id`; group and
   * narrator threads use isolated per-thread watermarks so summarizing one thread
   * never skips or hides unsummarized messages in another thread.
   */
  getThreadSummarizedMsgId(characterId: string, threadKey?: string): number {
    if (!threadKey || threadKey === characterId) {
      return this.getMemory(characterId).lastSummarizedMsgId;
    }
    const key = `thread_mem_watermark:${this.activeSaveId}:${characterId}:${threadKey}`;
    if (this.repo) {
      const saved = this.repo.getSetting<number>(key);
      return typeof saved === "number" && Number.isFinite(saved) ? saved : 0;
    }
    return this.threadSummarizedWatermarks.get(key) ?? 0;
  }

  setThreadSummarizedMsgId(
    characterId: string,
    threadKey: string,
    lastSummarizedMsgId: number
  ): void {
    if (!threadKey || threadKey === characterId) {
      const prev = this.getMemory(characterId);
      this.setMemory(characterId, prev.summary, lastSummarizedMsgId);
      return;
    }
    const key = `thread_mem_watermark:${this.activeSaveId}:${characterId}:${threadKey}`;
    if (this.repo) {
      this.repo.setSetting(key, lastSummarizedMsgId);
    } else {
      this.threadSummarizedWatermarks.set(key, lastSummarizedMsgId);
    }
  }

  addMemoryEntry(params: {
    characterId: string;
    day: number;
    locationId: string;
    participants: string;
    content: string;
  }): MemoryEntry {
    if (this.repo) {
      return this.repo.addMemoryEntry({
        saveId: this.activeSaveId,
        ...params,
      });
    }
    return {
      id: Date.now(),
      characterId: params.characterId,
      day: params.day,
      locationId: params.locationId,
      participants: params.participants,
      content: params.content,
      createdAt: new Date().toISOString(),
    };
  }

  listMemoryEntries(characterId: string): MemoryEntry[] {
    if (this.repo) {
      return this.repo.listMemoryEntries(this.activeSaveId, characterId);
    }
    return [];
  }

  deleteMemoryEntry(entryId: number): boolean {
    if (this.repo) {
      return this.repo.deleteMemoryEntry(entryId);
    }
    return false;
  }

  searchMemories(
    characterId: string,
    queryText: string,
    limit = 3
  ): MemoryEntry[] {
    if (this.repo) {
      return this.repo.searchMemories(
        this.activeSaveId,
        characterId,
        queryText,
        limit
      );
    }
    return [];
  }

  recordChatTurn(
    character: LoadedCharacter,
    locationId: string,
    playerMessage: string,
    rawAssistantOutput: string,
    turn: VNTurnResponse,
    minutesPerTurn = 5,
    delivery?: ChatHistoryEntry["delivery"]
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(character);
    const userDay = this.clock.day;
    const userMinute = this.clock.minuteOfDay;
    const userFormatted = this.clock.formattedTime;

    if (this.repo) {
      this.repo.appendChatMessage({
        saveId: this.activeSaveId,
        characterId: character.id,
        role: "user",
        delivery,
        rawText: playerMessage,
        locationId,
        day: userDay,
        minuteOfDay: userMinute,
      });
    } else {
      const history = this.chatHistories.get(character.id) ?? [];
      history.push({
        id: this.nextMessageId++,
        characterId: character.id,
        role: "user",
        delivery,
        rawText: playerMessage,
        locationId,
        day: userDay,
        formattedTime: userFormatted,
      });
      this.chatHistories.set(character.id, history);
    }

    // Advance clock for the conversation turn
    this.advanceTo(advanceClock(this.clock, minutesPerTurn), "talk");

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
      if (typeof turn.moodUpdate.trustDelta === "number") {
        state.trust = Math.max(
          0,
          Math.min(MAX_OPERATOR_TRUST, state.trust + turn.moodUpdate.trustDelta)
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
    state.lastInteractedMinute = this.clock.minuteOfDay;
    this.pinCharacterAtLocation(character.id, locationId);

    if (this.repo) {
      const source = this.repo.appendChatMessage({
        saveId: this.activeSaveId,
        characterId: character.id,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        minuteOfDay: this.clock.minuteOfDay,
      });
      if (playerMessage) this.schedule?.knowledge.learn(this.activeSaveId, minute(this.clock), [character.id], playerMessage);
      const proposal = this.schedule?.propose(this.scheduleContext(), source, [character.id],
        userDay, turn.appointment);
      if (proposal && turn.beats.length) turn.beats[turn.beats.length - 1].proposalId = proposal.id;
      this.repo.upsertCharacterState(this.activeSaveId, state);
      this.persistWorldToDb();
    } else {
      const history = this.chatHistories.get(character.id) ?? [];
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
    }

    this.invalidateSceneCache();

    return {
      characterState: { ...state },
      clock: this.clock,
    };
  }

  recordOpeningTurn(
    character: LoadedCharacter,
    locationId: string,
    rawAssistantOutput: string,
    turn: VNTurnResponse
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(character);

    for (const beat of turn.beats) {
      state.currentFace = beat.face;
      if (beat.base) {
        state.currentBase = beat.base;
      }
    }
    if (turn.moodUpdate?.mood) state.mood = turn.moodUpdate.mood;
    if (turn.moodUpdate?.note) state.statusNote = turn.moodUpdate.note;
    state.lastInteractedDay = this.clock.day;
    state.lastInteractedMinute = this.clock.minuteOfDay;
    this.pinCharacterAtLocation(character.id, locationId);

    if (this.repo) {
      const source = this.repo.appendChatMessage({
        saveId: this.activeSaveId,
        characterId: character.id,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        minuteOfDay: this.clock.minuteOfDay,
      });
      const proposal = this.schedule?.propose(this.scheduleContext(), source, [character.id],
        this.clock.day, turn.appointment);
      if (proposal && turn.beats.length) turn.beats[turn.beats.length - 1].proposalId = proposal.id;
      this.repo.upsertCharacterState(this.activeSaveId, state);
      this.persistWorldToDb();
    } else {
      const history = this.chatHistories.get(character.id) ?? [];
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
    }

    this.pinCharacterAtLocation(character.id, locationId);
    this.invalidateSceneCache();
    return { characterState: { ...state }, clock: this.clock };
  }

  replaceLastAssistantTurn(
    character: LoadedCharacter,
    locationId: string,
    rawAssistantOutput: string,
    turn: VNTurnResponse
  ): { characterState: CharacterRuntimeState; clock: WorldClock } {
    const state = this.getCharacterState(character);
    const history = this.getChatHistory(character.id);
    const last = history[history.length - 1];

    if (last && last.role === "assistant") {
      if (this.repo) {
        this.repo.deleteMessageById(last.id);
      } else {
        const list = this.chatHistories.get(character.id) ?? [];
        list.pop();
        this.chatHistories.set(character.id, list);
      }
    }

    for (const beat of turn.beats) {
      state.currentFace = beat.face;
      if (beat.base) {
        state.currentBase = beat.base;
      }
    }
    if (turn.moodUpdate?.mood) state.mood = turn.moodUpdate.mood;
    if (turn.moodUpdate?.note) state.statusNote = turn.moodUpdate.note;

    if (this.repo) {
      const source = this.repo.appendChatMessage({
        replaces: last?.id,
        saveId: this.activeSaveId,
        characterId: character.id,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        minuteOfDay: this.clock.minuteOfDay,
      });
      const proposal = this.schedule?.propose(this.scheduleContext(), source, [character.id],
        last?.day ?? this.clock.day, turn.appointment, last?.id);
      if (proposal && turn.beats.length) turn.beats[turn.beats.length - 1].proposalId = proposal.id;
      this.repo.upsertCharacterState(this.activeSaveId, state);
    } else {
      const list = this.chatHistories.get(character.id) ?? [];
      list.push({
        id: this.nextMessageId++,
        characterId: character.id,
        role: "assistant",
        rawText: rawAssistantOutput,
        beats: turn.beats,
        locationId,
        day: this.clock.day,
        formattedTime: this.clock.formattedTime,
      });
      this.chatHistories.set(character.id, list);
    }

    this.invalidateSceneCache();
    return { characterState: { ...state }, clock: this.clock };
  }

  deleteLastExchange(characterId: string): number {
    const history = this.getChatHistory(characterId);
    if (history.length === 0) return 0;

    let deleted = 0;
    const last = history[history.length - 1]!;
    if (this.repo) {
      this.schedule?.propose(this.scheduleContext(), 0, [], this.clock.day, undefined, last.id);
      this.repo.deleteMessageById(last.id);
      deleted++;
      const prev = history[history.length - 2];
      if (last.role === "assistant" && prev && prev.role === "user") {
        this.repo.deleteMessageById(prev.id);
        deleted++;
      }
    } else {
      const list = this.chatHistories.get(characterId) ?? [];
      const popped = list.pop();
      if (popped) deleted++;
      if (popped?.role === "assistant" && list[list.length - 1]?.role === "user") {
        list.pop();
        deleted++;
      }
      this.chatHistories.set(characterId, list);
    }
    return deleted;
  }

  private resolveRoamingMode(override?: WorldRoamingMode): WorldRoamingMode {
    return override ?? this.getRoamingModeFn?.() ?? "routine";
  }

  shuffleNpcLocations(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    roamingMode?: WorldRoamingMode
  ): RoamSceneState {
    this.shuffleSeed += 1;
    this.companionOverride = null;
    this.persistCompanionOverride();
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.invalidateSceneCache();
    return this.getScene(characters, locations, roamingMode);
  }

  getCharacterDirectory(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    roamingMode?: WorldRoamingMode
  ): CharacterDirectoryEntry[] {
    this.ensureCharacterStates(characters);
    const mode = this.resolveRoamingMode(roamingMode);
    const placements = this.schedule?.placements(this.scheduleContext());
    const locationNameById = new Map(locations.map((l) => [l.id, l.name]));

    return characters.map((char) => {
      const state = this.getCharacterState(char);
      const isScenarioLocked =
        this.activeScenario?.characterIds.includes(char.id) ?? false;
      const isCompanion =
        this.companionOverride?.characterIds.includes(char.id) ?? false;
      const pinnedLocationId = isScenarioLocked
        ? this.activeScenario!.locationId
        : isCompanion
          ? this.companionOverride!.locationId
          : null;
      const placement = resolveCharacterPlacement(
        char,
        locations,
        this.clock,
        state,
        {
          roamingMode: mode,
          shuffleSeed: this.shuffleSeed,
          companionLocationId: pinnedLocationId,
          placements,
        }
      );

      return {
        characterId: char.id,
        name: char.name,
        shortDescription: char.shortDescription,
        faction: char.attributes.faction,
        operatorClass: char.attributes.operatorClass,
        branch: char.attributes.branch,
        race: char.attributes.race || char.attributes.species,
        infectionStatus: char.attributes.infectionStatus,
        currentLocationId: placement.locationId,
        currentLocationName: placement.locationId
          ? (locationNameById.get(placement.locationId) ?? placement.locationId)
          : placements?.has(char.id) ? "In transit" : null,
        isRandomRoaming: placement.isRandom,
        isResting:
          Boolean(state.restingLocationId) ||
          placement.locationId === getPrivateRoomId(char.id),
        isInPrivateRoom: placement.locationId === getPrivateRoomId(char.id),
        base: placement.base,
        face: resolveFaceSprite(char.availableFaces, state.currentFace),
        availableBases: char.availableBases,
        availableFaces: char.availableFaces,
        ...(char.sdSpine ? { sdSpine: char.sdSpine } : {}),
        spriteScale: char.spriteScale ?? 1,
        spriteOffsetX: char.spriteOffsetX ?? 0,
        spriteOffsetY: char.spriteOffsetY ?? 0,
        mood: state.mood,
        energy: state.energy,
        trust: state.trust,
        statusNote: state.statusNote,
        missedCallsTonight: this.getMissedCallsTonight(char.id),
      };
    });
  }

  private syncMissedCallsNight(): void {
    const key = getNightCycleKey(this.clock);
    if (key === null || key !== this.missedCallsNightKey) {
      this.missedCallsNightKey = key;
      this.missedCallsByChar.clear();
    }
  }

  getMissedCallsTonight(characterId: string): number {
    this.syncMissedCallsNight();
    return this.missedCallsByChar.get(characterId) ?? 0;
  }

  attemptRemoteCall(character: LoadedCharacter): RemoteCallAttemptResult {
    this.syncMissedCallsNight();
    const state = this.getCharacterState(character);
    const priorMissed = this.getMissedCallsTonight(character.id);
    const pickupChance = computeCallPickupChance(this.clock, state, priorMissed);
    const answered = pickupChance >= 1 || this.rng() < pickupChance;

    if (!answered) {
      const nextMissed = priorMissed + 1;
      this.missedCallsByChar.set(character.id, nextMissed);
      this.advanceTo(advanceClock(this.clock, 2), "call");
      this.syncMissedCallsNight();
      this.persistWorldToDb();
      this.invalidateSceneCache();
      return {
        answered: false,
        pickupChance,
        missedCallsTonight: nextMissed,
        priorMissedCallsTonight: priorMissed,
        clock: this.clock,
      };
    }

    this.missedCallsByChar.delete(character.id);
    return {
      answered: true,
      pickupChance,
      missedCallsTonight: 0,
      priorMissedCallsTonight: priorMissed,
      clock: this.clock,
    };
  }

  visitCharacterRoom(
    characterId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    roamingMode?: WorldRoamingMode
  ): RoomVisitAttemptResult {
    this.ensureCharacterStates(characters);
    const char = characters.find((c) => c.id === characterId);
    if (!char) {
      throw new Error(`Unknown operator "${characterId}"`);
    }

    const mode = this.resolveRoamingMode(roamingMode);
    const state = this.getCharacterState(char);
    const placements = this.schedule?.placements(this.scheduleContext());
    const isScenarioLocked =
      this.activeScenario?.characterIds.includes(char.id) ?? false;
    const isCompanion =
      this.companionOverride?.characterIds.includes(char.id) ?? false;
    const pinnedLocationId = isScenarioLocked
      ? this.activeScenario!.locationId
      : isCompanion
        ? this.companionOverride!.locationId
        : null;
    const placement = resolveCharacterPlacement(
      char,
      locations,
      this.clock,
      state,
      {
        roamingMode: mode,
        shuffleSeed: this.shuffleSeed,
        companionLocationId: pinnedLocationId,
        placements,
      }
    );

    const ownRoomId = getPrivateRoomId(char.id);
    const isInPrivateRoom = placement.locationId === ownRoomId;
    const isRestingAtPublicSector = Boolean(state.restingLocationId);
    const isOffDuty = placement.locationId === null && !placements?.has(char.id);

    if (!isInPrivateRoom && !isRestingAtPublicSector && !isOffDuty) {
      throw new Error(
        `${char.name} is currently on duty and cannot be visited in their room.`
      );
    }

    const target =
      (isRestingAtPublicSector
        ? locations.find((l) => l.id === state.restingLocationId)
        : undefined) ?? locations.find((l) => l.id === ownRoomId);
    if (!target) {
      throw new Error(`No room found for ${char.name}`);
    }

    const alreadyThere = this.currentLocationId === target.id;
    let attempt: RemoteCallAttemptResult = {
      answered: true,
      pickupChance: 1,
      missedCallsTonight: 0,
      priorMissedCallsTonight: 0,
      clock: this.clock,
    };

    if (!alreadyThere) {
      attempt = this.attemptRemoteCall(char);
      if (!attempt.answered) {
        return {
          answered: false,
          pickupChance: attempt.pickupChance,
          missedCallsTonight: attempt.missedCallsTonight,
          priorMissedCallsTonight: attempt.priorMissedCallsTonight,
          clock: attempt.clock,
          message: `No answer at ${target.name} — ${char.name} did not open the door (${attempt.missedCallsTonight} missed tonight).`,
        };
      }
    }

    const current = this.currentLocationId
      ? locations.find((l) => l.id === this.currentLocationId)
      : null;
    let effectiveTravel = 0;
    if (!alreadyThere) {
      const routeMinutes =
        current && !target.isPrivateRoom
          ? findLocationRoute(current, target, locations, this.clock.minuteOfDay)
              ?.totalMinutes
          : undefined;
      effectiveTravel =
        typeof routeMinutes === "number"
          ? routeMinutes
          : typeof target.travelMinutes === "number"
            ? target.travelMinutes
            : 10;
    }

    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.companionOverride = {
      characterIds: [char.id],
      locationId: target.id,
    };
    this.persistCompanionOverride();

    if (!alreadyThere) {
      this.encounters?.dismiss(this.activeSaveId);
      this.currentLocationId = target.id;
      const reason = isOffDuty ? "off-duty" : "resting";
      this.repo?.setTransition(
        this.activeSaveId,
        makeGroupKey([char.id]),
        target.id,
        `${this.playerName} knocked on ${target.name} and came in to visit while you were ${reason}.`
      );
      if (effectiveTravel > 0) {
        this.advanceTo(
          advanceClock(this.clock, effectiveTravel),
          "travel",
          characters,
          locations
        );
        this.applyPassiveRestRecovery(effectiveTravel, characters, locations);
      }
      this.persistWorldToDb();
      this.invalidateSceneCache();
    }

    const scene = this.getScene(characters, locations);
    return {
      answered: true,
      pickupChance: attempt.pickupChance,
      missedCallsTonight: 0,
      priorMissedCallsTonight: attempt.priorMissedCallsTonight,
      clock: scene.clock,
      scene,
    };
  }

  getCharacterCurrentLocation(
    character: LoadedCharacter,
    locations: readonly LoadedLocation[],
    roamingMode?: WorldRoamingMode
  ): { locationId: string | null; locationName: string | null; isResting: boolean } {
    const mode = this.resolveRoamingMode(roamingMode);
    const state = this.getCharacterState(character);
    const isScenarioLocked =
      this.activeScenario?.characterIds.includes(character.id) ?? false;
    const isCompanion =
      this.companionOverride?.characterIds.includes(character.id) ?? false;
    const pinnedLocationId = isScenarioLocked
      ? this.activeScenario!.locationId
      : isCompanion
        ? this.companionOverride!.locationId
        : null;
    const placement = resolveCharacterPlacement(
      character,
      locations,
      this.clock,
      state,
      {
        roamingMode: mode,
        shuffleSeed: this.shuffleSeed,
        companionLocationId: pinnedLocationId,
        placements: this.schedule?.placements(this.scheduleContext()),
      }
    );
    const loc = placement.locationId
      ? locations.find((l) => l.id === placement.locationId)
      : null;
    return {
      locationId: placement.locationId,
      locationName: loc?.name ?? placement.locationId,
      isResting: Boolean(state.restingLocationId),
    };
  }

  summonCharacterToCurrentLocation(
    characterId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    travelMinutes = 10
  ): RoamSceneState {
    this.ensureCharacterStates(characters);
    const char = characters.find((c) => c.id === characterId);
    if (!char) {
      throw new Error(`Unknown operator "${characterId}"`);
    }
    const current = this.resolveCurrentLocation(locations);
    const existingIds =
      this.companionOverride && this.companionOverride.locationId === current.id
        ? this.companionOverride.characterIds
        : [];
    this.companionOverride = {
      locationId: current.id,
      characterIds: [...new Set([...existingIds, char.id])],
    };
    this.persistCompanionOverride();

    const state = this.getCharacterState(char);
    if (state.restingLocationId) {
      state.restingLocationId = null;
      if (this.repo) {
        this.repo.upsertCharacterState(this.activeSaveId, state);
      }
    }

    const safeTravel = Math.max(0, Math.min(120, Math.floor(travelMinutes)));
    if (safeTravel > 0) {
      this.advanceTo(advanceClock(this.clock, safeTravel), "travel", characters, locations);
      this.applyPassiveRestRecovery(safeTravel, characters, locations);
      this.syncMissedCallsNight();
    }

    this.persistWorldToDb();
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }

  grantPrivateRoomInvite(ownerCharacterId: string, locationId: string): void {
    this.privateRoomInvite = { ownerCharacterId, locationId };
  }

  grantRemoteMeetupInvite(characterId: string, locationId: string): void {
    this.remoteMeetupInvite = { characterId, locationId };
  }

  getScene(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    roamingMode?: WorldRoamingMode
  ): RoamSceneState {
    this.ensureCharacterStates(characters);
    const location = this.resolveCurrentLocation(locations);
    this.actors = characters;
    this.places = locations;
    const mode = this.resolveRoamingMode(roamingMode);

    const compKey = this.companionOverride
      ? `${this.companionOverride.locationId}:${this.companionOverride.characterIds.join(",")}`
      : "";
    const scenarioKey = this.activeScenario
      ? `${this.activeScenario.id}:${this.activeScenario.locationId}:${this.activeScenario.characterIds.join(",")}`
      : "";
    const sceneKey = `${this.activeSaveId}:${location.id}:${this.clock.day}:${this.clock.minuteOfDay}:${mode}:${this.shuffleSeed}:${compKey}:${scenarioKey}:${characters.map((c) => c.id).join(",")}`;
    if (this.cachedSceneKey !== sceneKey) {
      const placements = this.schedule?.placements(this.scheduleContext());
      const present = resolvePresentNpcs(
        characters,
        location,
        this.clock,
        this.runtimeStates,
        this.rng,
        locations,
        mode,
        this.shuffleSeed,
        placements
      );

      // Ensure pinned companions & active scenario participants stay present in this scene
      const forcedIds: string[] = [];
      if (this.activeScenario && this.activeScenario.locationId === location.id) {
        forcedIds.push(...this.activeScenario.characterIds);
      }
      if (this.companionOverride && this.companionOverride.locationId === location.id) {
        forcedIds.push(...this.companionOverride.characterIds);
      }
      if (forcedIds.length > 0 && location.slots.length > 0) {
        const usedSlotIds = new Set(present.map((p) => p.slot.id));
        const missingForced = [...new Set(forcedIds)].filter(
          (compId) => !present.some((p) => p.characterId === compId)
        );
        let forcedOverflow = Math.max(0, present.length - location.slots.length);
        for (const compId of missingForced) {
          const compChar = characters.find((c) => c.id === compId);
          const freeSlot =
            location.slots.find((s) => !usedSlotIds.has(s.id)) ??
            buildOverflowSlot(
              location.slots,
              forcedOverflow++,
              forcedOverflow + missingForced.length
            );
          if (compChar && freeSlot) {
            usedSlotIds.add(freeSlot.id);
            const state = this.getCharacterState(compChar);
            present.push({
              characterId: compChar.id,
              name: compChar.name,
              base: this.getEffectiveBase(compChar),
              face: state.currentFace,
              availableBases: compChar.availableBases,
              availableFaces: compChar.availableFaces,
              ...(compChar.sdSpine ? { sdSpine: compChar.sdSpine } : {}),
              spriteScale: compChar.spriteScale ?? 1,
              spriteOffsetX: compChar.spriteOffsetX ?? 0,
              spriteOffsetY: compChar.spriteOffsetY ?? 0,
              mood: state.mood,
              slot: freeSlot,
            });
          }
        }
      }

      this.cachedPresentNpcs = present.sort(
        (a, b) => a.slot.zIndex - b.slot.zIndex
      );
      this.cachedSceneKey = sceneKey;
    }

    const language = this.getLanguage?.() ?? "en";
    const now = minute(this.clock);
    const reminder = this.schedule?.list(this.activeSaveId, true).find((a) =>
      a.status === "confirmed" && a.start <= now + 15 && a.end > now);
    const scene: RoamSceneState = {
      reminder,
      saveId: this.activeSaveId,
      responseLanguage: language,
      clock: this.clock,
      location,
      allLocations: locations.filter((l) => !l.isPrivateRoom),
      presentNpcs: this.cachedPresentNpcs.map((npc) => {
        const char = characters.find((c) => c.id === npc.characterId);
        // A host accompanying the player into their quarters is awake during a visit.
        const scheduledRest = npc.resting && !this.companionOverride?.characterIds.includes(npc.characterId)
          && !this.activeScenario?.characterIds.includes(npc.characterId);
        const resting = Boolean(scheduledRest || this.runtimeStates.get(npc.characterId)?.restingLocationId);
        const routine = char && mode === "routine" && !this.activeScenario &&
          !this.companionOverride?.characterIds.includes(npc.characterId)
          ? findActiveRoutine(char, this.clock) : null;
        const explicit = routine?.locationId === location.id ? routine.activityId : undefined;
        return { ...npc, ...(char?.sdSpine ? { sdSpine: char.sdSpine } : {}), resting, activity: resting ? undefined :
          activityFor(location.id, this.clock.minuteOfDay, explicit, language === "th") };
      }),
      activeScenario: this.activeScenario,
      incomingCall: this.incomingCall,
    };
    if (!this.getDndEnabledFn?.()) scene.operatorEncounter = this.encounters?.pending(this.activeSaveId, scene);
    return scene;
  }

  // Only explicit Roam actions can roll. Clock advancement also runs during Talk and calls.
  private finishRoamAction(characters: readonly LoadedCharacter[], locations: readonly LoadedLocation[],
    trigger: "move" | "skip" | "sleep" | "wait", before?: WorldClock) {
    const scene = this.getScene(characters, locations);
    if (!this.encounters || this.getDndEnabledFn?.() || scene.operatorEncounter || scene.incomingCall ||
        scene.activeScenario || scene.location.isPrivateRoom || scene.location.id === "doctor_quarters") return scene;
    if (trigger === "wait" && before && minute(scene.clock) - minute(before) < 30) {
      const visible = new Set(scene.presentNpcs.filter((n) => !n.resting).map((n) => n.characterId));
      if (visible.size < 2 || !this.schedule?.autonomy.hasLocalArrival(
        this.activeSaveId, scene.location.id, minute(before), minute(scene.clock), visible
      )) return scene;
    }
    const chance = trigger === "move" || trigger === "skip" ? 0.25 : 0.20;
    this.encounters.roll(this.activeSaveId, scene, characters, this.relationships, chance);
    scene.operatorEncounter = this.encounters.pending(this.activeSaveId, scene);
    return scene;
  }

  moveTo(
    targetLocationId: string,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[],
    travelMinutes?: number,
    companionCharacterIds?: string[],
    inConversation = false
  ): RoamSceneState {
    const target = locations.find((l) => l.id === targetLocationId);
    if (!target) {
      throw new Error(`Unknown location "${targetLocationId}"`);
    }
    const current = this.currentLocationId
      ? locations.find((l) => l.id === this.currentLocationId)
      : null;
    let computedRouteMinutes: number | undefined;
    if (!current || current.id !== target.id) {
      const hasValidPrivateInvite =
        Boolean(target.isPrivateRoom) &&
        Boolean(target.ownerCharacterId) &&
        this.privateRoomInvite?.locationId === target.id &&
        this.privateRoomInvite?.ownerCharacterId === target.ownerCharacterId &&
        Boolean(companionCharacterIds?.includes(target.ownerCharacterId!));

      const hasValidRemoteMeetup =
        !target.isPrivateRoom &&
        this.remoteMeetupInvite?.locationId === target.id &&
        Boolean(companionCharacterIds?.includes(this.remoteMeetupInvite.characterId));

      const access = checkLocationAccess(
        current,
        target,
        this.clock.minuteOfDay,
        hasValidPrivateInvite
          ? {
              viaAiInvite: true,
              invitingCharacterIds: companionCharacterIds,
            }
          : hasValidRemoteMeetup
            ? { bypassAdjacency: true }
            : undefined
      );
      if (!access.allowed) {
        // Allow multi-hop travel along connected public sectors and sum total path travel time
        const multiHopRoute =
          current && !target.isPrivateRoom
            ? findLocationRoute(current, target, locations, this.clock.minuteOfDay)
            : null;
        if (multiHopRoute) {
          computedRouteMinutes = multiHopRoute.totalMinutes;
        } else {
          throw new Error(access.reason || `Cannot move to ${target.name}`);
        }
      }
    }
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.companionOverride =
      companionCharacterIds && companionCharacterIds.length > 0
        ? { characterIds: [...new Set(companionCharacterIds)], locationId: target.id }
        : null;
    this.persistCompanionOverride();
    const arrived = this.currentLocationId !== target.id;
    if (arrived) {
      this.encounters?.dismiss(this.activeSaveId);
      const effectiveTravel =
        typeof travelMinutes === "number"
          ? travelMinutes
          : typeof computedRouteMinutes === "number"
            ? computedRouteMinutes
            : typeof target.travelMinutes === "number"
              ? target.travelMinutes
              : 10;
      this.currentLocationId = target.id;
      const roster = companionCharacterIds?.length ? makeGroupKey(companionCharacterIds) : undefined;
      this.repo?.setTransition(this.activeSaveId, roster, target.id,
        `Travelled together from ${current?.name ?? "the previous location"} to ${target.name} in ${effectiveTravel} minutes. Continue the previous topic without a new introduction.`);
      this.advanceTo(advanceClock(this.clock, effectiveTravel), "travel", characters, locations);
      this.applyPassiveRestRecovery(effectiveTravel, characters, locations);
      this.persistWorldToDb();
      this.invalidateSceneCache();
      if (!target.isPrivateRoom && (!companionCharacterIds || companionCharacterIds.length === 0)) {
        this.maybeTriggerIncomingCall(characters, locations);
      }
    }
    return arrived && !inConversation && !companionCharacterIds?.length
      ? this.finishRoamAction(characters, locations, "move")
      : this.getScene(characters, locations);
  }

  private applyPassiveRestRecovery(
    elapsedMinutes: number,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): void {
    if (elapsedMinutes < 12) return;
    this.ensureCharacterStates(characters);
    const visits = this.schedule?.autonomy.restMinutes(this.scheduleContext(), elapsedMinutes);
    const restLocationIds = new Set(
      locations.filter((l) => l.isRestLocation).map((l) => l.id)
    );
    const mode = this.resolveRoamingMode();

    for (const char of characters) {
      const state = this.getCharacterState(char);
      const placement = resolveCharacterPlacement(
        char,
        locations,
        this.clock,
        state,
        { roamingMode: mode, shuffleSeed: this.shuffleSeed }
      );
      const inRestSector =
        Boolean(state.restingLocationId) ||
        (placement.locationId !== null &&
          restLocationIds.has(placement.locationId));

      const minutes = visits?.get(char.id) ?? (inRestSector ? elapsedMinutes : 0);
      if (minutes >= 12 && state.energy < 100) {
        const recovery = Math.max(1, Math.round((minutes / 60) * 5));
        state.energy = Math.min(100, state.energy + recovery);
        if (state.energy >= 100 && state.restingLocationId) {
          state.restingLocationId = null;
        }
        if (this.repo) {
          this.repo.upsertCharacterState(this.activeSaveId, state);
        }
      }
    }
  }

  private applyOvernightRestRecovery(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): void {
    this.ensureCharacterStates(characters);
    const restLocationIds = new Set(
      locations.filter((l) => l.isRestLocation).map((l) => l.id)
    );
    const mode = this.resolveRoamingMode();

    for (const char of characters) {
      const state = this.getCharacterState(char);
      const placement = resolveCharacterPlacement(
        char,
        locations,
        this.clock,
        state,
        { roamingMode: mode, shuffleSeed: this.shuffleSeed }
      );
      const inRestSector =
        Boolean(state.restingLocationId) ||
        (placement.locationId !== null &&
          restLocationIds.has(placement.locationId));
      const gain = inRestSector ? 50 : 35;
      state.energy = Math.min(100, state.energy + gain);
      if (state.energy >= 100 && state.restingLocationId) {
        state.restingLocationId = null;
      }
      state.currentBase = null;
      if (this.repo) {
        this.repo.upsertCharacterState(this.activeSaveId, state);
      }
    }
  }

  assignCharacterRest(
    characterId: string,
    locationId: string | null | undefined,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    this.ensureCharacterStates(characters);
    const char = characters.find((c) => c.id === characterId);
    if (!char) {
      throw new Error(`Unknown operator "${characterId}"`);
    }
    const state = this.getCharacterState(char);

    if (locationId === null) {
      state.restingLocationId = null;
    } else {
      const ownRoomId = getPrivateRoomId(char.id);
      const target = locationId
        ? locations.find((l) => l.id === locationId)
        : (locations.find((l) => l.id === ownRoomId) ??
          locations.find((l) => l.isRestLocation));
      if (!target) {
        throw new Error(
          "No Rest / Dormitory sector is configured yet. Enable 'Rest / Dormitory Sector' on a location in Operators & Locations."
        );
      }
      state.restingLocationId = target.id;
      this.schedule?.autonomy.interrupt(this.activeSaveId, char.id, minute(this.clock));
    }

    if (this.repo) {
      this.repo.upsertCharacterState(this.activeSaveId, state);
    }
    this.invalidateSceneCache();
    return this.getScene(characters, locations);
  }

  skipToPeriod(
    targetPeriod: TimePeriod,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    const prevClock = this.clock;
    this.advanceTo(skipToPeriod(this.clock, targetPeriod), "skip", characters, locations);
    this.companionOverride = null;
    this.persistCompanionOverride();
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.syncMissedCallsNight();
    if (this.clock.day > prevClock.day) {
      this.applyOvernightRestRecovery(characters, locations);
    } else {
      const elapsed = Math.max(0, this.clock.minuteOfDay - prevClock.minuteOfDay);
      this.applyPassiveRestRecovery(elapsed, characters, locations);
    }
    this.persistWorldToDb();
    this.invalidateSceneCache();
    this.maybeTriggerIncomingCall(characters, locations);
    return this.finishRoamAction(characters, locations, "skip");
  }

  wait(
    minutes: number,
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    const safeMinutes = Math.max(1, Math.min(1440, Math.floor(minutes)));
    const before = this.clock;
    this.advanceTo(advanceClock(this.clock, safeMinutes), "wait", characters, locations);
    this.companionOverride = null;
    this.persistCompanionOverride();
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.syncMissedCallsNight();
    if (this.clock.day > before.day) {
      this.applyOvernightRestRecovery(characters, locations);
    } else {
      this.applyPassiveRestRecovery(safeMinutes, characters, locations);
    }
    this.persistWorldToDb();
    this.invalidateSceneCache();
    this.maybeTriggerIncomingCall(characters, locations);
    return this.finishRoamAction(characters, locations, "wait", before);
  }

  sleep(
    characters: readonly LoadedCharacter[],
    locations: readonly LoadedLocation[]
  ): RoamSceneState {
    this.advanceTo(sleepUntilMorning(this.clock, 480), "sleep", characters, locations);
    this.companionOverride = null;
    this.persistCompanionOverride();
    this.privateRoomInvite = null;
    this.remoteMeetupInvite = null;
    this.syncMissedCallsNight();
    this.applyOvernightRestRecovery(characters, locations);
    this.persistWorldToDb();
    this.invalidateSceneCache();
    return this.finishRoamAction(characters, locations, "sleep");
  }
}
