import {
  resolveBaseSprite,
  resolveFaceSprite,
  type AnchorSlot,
  type CharacterRuntimeState,
  type LoadedCharacter,
  type LoadedLocation,
  type PresentNpc,
  type RoutineBlock,
  type WorldClock,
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
 * Resolves all NPCs scheduled to be in `location` at `clock` and places each
 * into a random empty AnchorSlot without overlaps.
 */
export function resolvePresentNpcs(
  characters: readonly LoadedCharacter[],
  location: LoadedLocation,
  clock: WorldClock,
  runtimeStates: ReadonlyMap<string, CharacterRuntimeState>,
  rng: () => number = Math.random
): PresentNpc[] {
  if (location.slots.length === 0) return [];

  const availableSlots = shuffleSlots(location.slots, rng);
  const present: PresentNpc[] = [];

  for (const char of characters) {
    if (availableSlots.length === 0) break;

    const activeRoutine = findActiveRoutine(char, clock);
    if (!activeRoutine || activeRoutine.locationId !== location.id) {
      continue;
    }

    const slot = availableSlots.pop()!;
    const runtime = runtimeStates.get(char.id);

    const requestedBase = runtime?.currentBase ?? activeRoutine.base ?? "default";
    const requestedFace = runtime?.currentFace ?? "neutral";

    present.push({
      characterId: char.id,
      name: char.name,
      base: resolveBaseSprite(char.availableBases, requestedBase),
      face: resolveFaceSprite(char.availableFaces, requestedFace),
      availableBases: char.availableBases,
      availableFaces: char.availableFaces,
      spriteScale: char.spriteScale ?? 1,
      spriteOffsetY: char.spriteOffsetY ?? 0,
      mood: runtime?.mood ?? char.defaultMood.mood,
      slot,
    });
  }

  return present.sort((a, b) => a.slot.zIndex - b.slot.zIndex);
}
