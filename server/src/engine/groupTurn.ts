import type { LoadedCharacter } from "@vnplayer/shared";

/**
 * Normalizes a list of participant character IDs into a stable, order-independent group key.
 * Example: ["hana", "gravel"] -> "gravel+hana".
 */
export function makeGroupKey(participantIds: readonly string[]): string {
  const unique = [...new Set(participantIds.map((id) => id.trim()).filter(Boolean))];
  unique.sort((a, b) => a.localeCompare(b));
  return unique.join("+");
}

/**
 * Selects which NPC should speak next in a group conversation:
 * 1. Explicit targetSpeakerId if valid
 * 2. Direct mention of an NPC's name, first name, or ID in the player's message
 * 3. Round-robin to the next participant after lastSpeakerId (avoiding repeating the same speaker)
 */
export function pickNextGroupSpeaker(
  participants: readonly LoadedCharacter[],
  lastSpeakerId?: string | null,
  playerMessage?: string,
  explicitTargetId?: string | null
): LoadedCharacter {
  if (participants.length === 0) {
    throw new Error("Group conversation requires at least one participant");
  }

  if (explicitTargetId) {
    const explicit = participants.find((p) => p.id === explicitTargetId);
    if (explicit) return explicit;
  }

  if (playerMessage && playerMessage.trim()) {
    const lower = playerMessage.toLowerCase();
    for (const p of participants) {
      const firstName = p.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (
        lower.includes(p.name.toLowerCase()) ||
        (firstName.length >= 2 && new RegExp(`\\b${escapeRegex(firstName)}\\b`, "i").test(lower)) ||
        new RegExp(`\\b${escapeRegex(p.id)}\\b`, "i").test(lower)
      ) {
        return p;
      }
    }
  }

  if (lastSpeakerId && participants.length > 1) {
    const idx = participants.findIndex((p) => p.id === lastSpeakerId);
    if (idx !== -1) {
      return participants[(idx + 1) % participants.length]!;
    }
  }

  return participants[0]!;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
