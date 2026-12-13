import type {
  CharacterRelationshipState,
  ChatHistoryEntry,
  LoadedCharacter,
  PresentNpc,
} from "@vnplayer/shared";

export interface TriggeredRelationship {
  target: LoadedCharacter;
  state: CharacterRelationshipState;
  triggerSource: "present" | "mentioned";
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectCharacterKeywords(char: LoadedCharacter): string[] {
  const raw = new Set<string>();
  raw.add(char.id.trim().toLowerCase());
  if (char.name?.trim()) {
    raw.add(char.name.trim().toLowerCase());
    for (const token of char.name.trim().split(/[\s\-_()/]+/)) {
      const cleaned = token.trim().toLowerCase();
      if (cleaned.length >= 3) raw.add(cleaned);
    }
  }
  for (const alias of char.aliases ?? []) {
    const cleaned = alias.trim().toLowerCase();
    if (cleaned.length >= 2) raw.add(cleaned);
  }
  return [...raw].filter((k) => k.length >= 2);
}

function textMentionsKeyword(haystackLower: string, keyword: string): boolean {
  if (!haystackLower || !keyword) return false;
  // ASCII keywords use word-boundary matching to avoid false positives (e.g. "ines" inside "machines")
  if (/^[a-z0-9_-]+$/i.test(keyword)) {
    const re = new RegExp(`(?<![a-z0-9_])${escapeRegExp(keyword)}(?![a-z0-9_])`, "i");
    return re.test(haystackLower);
  }
  // Non-ASCII scripts (e.g. Thai, Japanese, Chinese) have no word spaces — substring match
  return haystackLower.includes(keyword);
}

export function resolveRelationshipState(
  speaker: LoadedCharacter,
  targetId: string,
  runtimeRelationships?: ReadonlyMap<string, CharacterRelationshipState>
): CharacterRelationshipState {
  const key = `${speaker.id}::${targetId}`;
  const live = runtimeRelationships?.get(key);
  if (live) return live;

  const seed = speaker.relationships?.[targetId];
  if (seed) {
    return {
      fromCharacterId: speaker.id,
      toCharacterId: targetId,
      affinity: Math.max(-100, Math.min(100, Math.round(seed.affinity ?? 0))),
      standing: seed.standing?.trim() || "Colleague",
      note: seed.note?.trim() || "",
      updatedDay: null,
    };
  }

  return {
    fromCharacterId: speaker.id,
    toCharacterId: targetId,
    affinity: 0,
    standing: "Colleague / Unfamiliar",
    note: "",
    updatedDay: null,
  };
}

/**
 * Lorebook-style trigger index for character relationships:
 * Triggers READ for any other operator who is either:
 *   1. Physically present (nearbyNpcs / groupParticipants), OR
 *   2. Mentioned by id, full name, name token, or alias in playerMessage or the last 3 history messages.
 */
export function findTriggeredRelationships(params: {
  speaker: LoadedCharacter;
  allCharacters?: readonly LoadedCharacter[];
  nearbyNpcs?: readonly PresentNpc[];
  groupParticipants?: readonly LoadedCharacter[];
  recentHistory?: readonly ChatHistoryEntry[];
  playerMessage: string;
  isRemoteCall?: boolean;
  runtimeRelationships?: ReadonlyMap<string, CharacterRelationshipState>;
}): TriggeredRelationship[] {
  const {
    speaker,
    allCharacters,
    nearbyNpcs,
    groupParticipants,
    recentHistory,
    playerMessage,
    isRemoteCall = false,
    runtimeRelationships,
  } = params;

  if (!allCharacters || allCharacters.length <= 1) return [];

  const presentIds = new Set<string>();
  if (!isRemoteCall) {
    for (const n of nearbyNpcs ?? []) {
      if (n.characterId !== speaker.id) presentIds.add(n.characterId);
    }
    for (const p of groupParticipants ?? []) {
      if (p.id !== speaker.id) presentIds.add(p.id);
    }
  }

  const scanChunks = [
    playerMessage,
    ...(recentHistory ?? []).slice(-3).map((e) => e.rawText),
  ];
  const haystackLower = scanChunks.join("\n").toLowerCase();

  const results: TriggeredRelationship[] = [];
  for (const target of allCharacters) {
    if (target.id === speaker.id) continue;

    let triggerSource: "present" | "mentioned" | null = null;
    if (presentIds.has(target.id)) {
      triggerSource = "present";
    } else {
      const keywords = collectCharacterKeywords(target);
      if (keywords.some((kw) => textMentionsKeyword(haystackLower, kw))) {
        triggerSource = "mentioned";
      }
    }

    if (!triggerSource) continue;

    results.push({
      target,
      state: resolveRelationshipState(speaker, target.id, runtimeRelationships),
      triggerSource,
    });
  }

  return results;
}

export function formatTriggeredRelationshipsBlock(
  speakerName: string,
  triggered: readonly TriggeredRelationship[],
  controlMode: "tags" | "tools"
): string {
  if (triggered.length === 0) return "";

  const lines = [
    `[Operator Relationships (${speakerName}'s Current Standing)]`,
    ...triggered.map(({ target, state, triggerSource }) => {
      const tag = triggerSource === "present" ? "present here" : "mentioned in conversation";
      const affStr = state.affinity >= 0 ? `+${state.affinity}` : `${state.affinity}`;
      const noteStr = state.note ? ` — ${state.note}` : "";
      return `- ${target.name} (id: ${target.id}, ${tag}): ${state.standing} [Affinity ${affStr}/100]${noteStr}`;
    }),
    controlMode === "tools"
      ? `If ${speakerName}'s opinion or standing toward any operator above meaningfully shifts during this turn, include an entry in relationshipUpdates: [{ targetCharacterId, delta (-5..5), standing, note }]. Omit if unchanged.`
      : `If ${speakerName}'s opinion or standing toward any operator above meaningfully shifts during this turn (whether in person or from what was said about them), optionally include: <rel target="character_id" delta="-5..5" standing="short label" note="brief updated impression" />. Omit if unchanged.`,
  ];

  return lines.join("\n");
}
