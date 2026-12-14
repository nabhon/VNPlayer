import {
  DEFAULT_PREFERRED_REST_TIME,
  ACTIVITIES,
  type ActivityId,
  getPrivateRoomId,
  resolveBaseSprite,
  resolveFaceSprite,
  type AnchorSlot,
  type BaseKey,
  type CharacterRuntimeState,
  type LoadedCharacter,
  type LoadedLocation,
  type PresentNpc,
  type RoutineBlock,
  type WorldClock,
  type WorldRoamingMode,
} from "@vnplayer/shared";
import { isTimeInRange } from "./clock.ts";

export function findActiveRoutine(
  character: LoadedCharacter,
  clock: WorldClock
): RoutineBlock | null {
  for (const block of character.routine) {
    if (!block.days.includes(clock.weekday)) continue;
    if (isTimeInRange(clock.minuteOfDay, block.from, block.to)) {
      return block;
    }
  }
  return null;
}

const activities: Record<string, ActivityId> = {
  training_room: "practicing", living_room: "relaxing", upper_deck: "watching",
  doctor_office: "working", lounge: "relaxing", engineering: "working",
};

export function activityFor(locationId: string, minute: number, explicit?: ActivityId, thai = false) {
  const hour = Math.floor(minute / 60);
  const meal = [7, 8, 11, 12, 13, 18, 19].includes(hour);
  const automatic = locationId === "canteen" && meal ? "eating" : activities[locationId];
  const id = explicit && Object.hasOwn(ACTIVITIES, explicit) ? explicit : automatic;
  return id && Object.hasOwn(ACTIVITIES, id) ? ACTIVITIES[id][thai ? 1 : 0] : undefined;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically picks a location for a freely roaming character based on
 * (characterId, day, hour-block, shuffleSeed) so their location stays stable
 * while you walk over to them, and naturally shifts every hour or on Shuffle.
 */
export function pickSeededLocation(
  characterId: string,
  locations: readonly LoadedLocation[],
  clock: WorldClock,
  shuffleSeed = 0
): LoadedLocation | null {
  if (locations.length === 0) return null;
  const hourBlock = Math.floor(clock.minuteOfDay / 60);
  const seed = `${characterId}:d${clock.day}:h${hourBlock}:s${shuffleSeed}`;
  const idx = hashString(seed) % locations.length;
  return locations[idx]!;
}

export interface ResolvedCharacterPlacement {
  locationId: string | null;
  base: BaseKey;
  isRandom: boolean;
}

export function resolveCharacterPlacement(
  character: LoadedCharacter,
  allLocations: readonly LoadedLocation[],
  clock: WorldClock,
  runtimeState: CharacterRuntimeState | undefined,
  options: {
    roamingMode?: WorldRoamingMode;
    shuffleSeed?: number;
    placements?: ReadonlyMap<string, string | null>;
    companionLocationId?: string | null;
  } = {}
): ResolvedCharacterPlacement {
  const mode = options.roamingMode ?? "routine";
  const shuffleSeed = options.shuffleSeed ?? 0;
  const publicLocations = allLocations.filter((l) => !l.isPrivateRoom);
  const ownPrivateRoomId = getPrivateRoomId(character.id);
  const hasOwnPrivateRoom = allLocations.some((l) => l.id === ownPrivateRoomId);

  if (options.companionLocationId || options.placements?.has(character.id)) {
    return {
      locationId: options.companionLocationId ?? options.placements?.get(character.id) ?? null,
      base: resolveBaseSprite(
        character.availableBases,
        runtimeState?.currentBase ?? "default"
      ),
      isRandom: false,
    };
  }

  // Manual Dormitory / Rest-sector assignment overrides routine & random roaming
  if (
    runtimeState?.restingLocationId &&
    allLocations.some((l) => l.id === runtimeState.restingLocationId)
  ) {
    return {
      locationId: runtimeState.restingLocationId,
      base: resolveBaseSprite(
        character.availableBases,
        runtimeState.currentBase ?? "default"
      ),
      isRandom: false,
    };
  }

  // In full random mode, scatter every character across PUBLIC locations only
  if (mode === "random") {
    const picked = pickSeededLocation(
      character.id,
      publicLocations,
      clock,
      shuffleSeed
    );
    const activeRoutine = findActiveRoutine(character, clock);
    return {
      locationId: picked?.id ?? null,
      base: resolveBaseSprite(
        character.availableBases,
        runtimeState?.currentBase ?? activeRoutine?.base ?? "default"
      ),
      isRandom: true,
    };
  }

  // Routine mode: active schedule block ALWAYS takes priority over preferred rest time
  const activeRoutine = findActiveRoutine(character, clock);
  if (activeRoutine) {
    if (activeRoutine.locationId.toLowerCase() === "random") {
      const picked = pickSeededLocation(
        character.id,
        publicLocations,
        clock,
        shuffleSeed
      );
      return {
        locationId: picked?.id ?? null,
        base: resolveBaseSprite(
          character.availableBases,
          runtimeState?.currentBase ?? activeRoutine.base ?? "default"
        ),
        isRandom: true,
      };
    }

    const routineLoc = allLocations.find((l) => l.id === activeRoutine.locationId);
    if (!routineLoc?.isPrivateRoom || routineLoc.ownerCharacterId === character.id) {
      return {
        locationId: activeRoutine.locationId,
        base: resolveBaseSprite(
          character.availableBases,
          runtimeState?.currentBase ?? activeRoutine.base ?? "default"
        ),
        isRandom: false,
      };
    }
  }

  // No active routine block: check preferred rest time (or default 22:00-06:00) -> own private room
  const effectiveRestTime =
    character.preferredRestTime &&
    character.preferredRestTime.from &&
    character.preferredRestTime.to
      ? character.preferredRestTime
      : DEFAULT_PREFERRED_REST_TIME;

  if (
    hasOwnPrivateRoom &&
    isTimeInRange(clock.minuteOfDay, effectiveRestTime.from, effectiveRestTime.to)
  ) {
    return {
      locationId: ownPrivateRoomId,
      base: resolveBaseSprite(
        character.availableBases,
        runtimeState?.currentBase ?? "default"
      ),
      isRandom: false,
    };
  }

  // Outside rest time with NO routine defined at all -> roam across PUBLIC locations
  if (character.routine.length === 0) {
    const picked = pickSeededLocation(
      character.id,
      publicLocations,
      clock,
      shuffleSeed
    );
    return {
      locationId: picked?.id ?? null,
      base: resolveBaseSprite(
        character.availableBases,
        runtimeState?.currentBase ?? "default"
      ),
      isRandom: true,
    };
  }

  return {
    locationId: null,
    base: resolveBaseSprite(
      character.availableBases,
      runtimeState?.currentBase ?? "default"
    ),
    isRandom: false,
  };
}

function shuffleSlots(slots: readonly AnchorSlot[], rng: () => number): AnchorSlot[] {
  const copy = [...slots];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Resolves all NPCs currently in `location` at `clock` (via routine or randomizer)
 * and places each into a random empty AnchorSlot without overlaps.
 */
export function resolvePresentNpcs(
  characters: readonly LoadedCharacter[],
  location: LoadedLocation,
  clock: WorldClock,
  runtimeStates: ReadonlyMap<string, CharacterRuntimeState>,
  rng: () => number = Math.random,
  allLocations?: readonly LoadedLocation[],
  roamingMode: WorldRoamingMode = "routine",
  shuffleSeed = 0,
  placements?: ReadonlyMap<string, string | null>
): PresentNpc[] {
  if (location.slots.length === 0) return [];

  const locsForRandom = allLocations && allLocations.length > 0 ? allLocations : [location];
  const availableSlots = shuffleSlots(location.slots, rng);
  const present: PresentNpc[] = [];

  const ordered = placements?.size ? [...characters].sort((a, b) =>
    Number(placements.has(b.id)) - Number(placements.has(a.id))) : characters;
  for (const char of ordered) {
    if (availableSlots.length === 0) break;

    // Other characters can never spawn inside someone else's private room
    if (location.isPrivateRoom && location.ownerCharacterId !== char.id) {
      continue;
    }

    const runtime = runtimeStates.get(char.id);
    const placement = resolveCharacterPlacement(
      char,
      locsForRandom,
      clock,
      runtime,
      { roamingMode, shuffleSeed, placements }
    );
    if (placement.locationId !== location.id) {
      continue;
    }

    const slot = availableSlots.pop()!;
    const requestedFace = runtime?.currentFace ?? "neutral";

    present.push({
      characterId: char.id,
      name: char.name,
      base: placement.base,
      face: resolveFaceSprite(char.availableFaces, requestedFace),
      availableBases: char.availableBases,
      availableFaces: char.availableFaces,
      ...(char.sdSpine ? { sdSpine: char.sdSpine } : {}),
      spriteScale: char.spriteScale ?? 1,
      spriteOffsetX: char.spriteOffsetX ?? 0,
      spriteOffsetY: char.spriteOffsetY ?? 0,
      mood: runtime?.mood ?? char.defaultMood.mood,
      slot,
    });
  }

  return present.sort((a, b) => a.slot.zIndex - b.slot.zIndex);
}
