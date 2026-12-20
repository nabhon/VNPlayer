import {
  BEAT_EFFECTS,
  SPRITE_POSITIONS,
  resolveBaseSprite,
  resolveFaceSprite,
  type BaseKey,
  type BeatEffect,
  type ComeOverSuggestion,
  type LoadedCharacter,
  type LoadedLocation,
  type LocationMoveSuggestion,
  type MoodUpdate,
  type RelationshipUpdate,
  type SpritePosition,
  type VNBeat,
  type VNTurnResponse,
} from "@vnplayer/shared";

const REMOTE_CALL_ALLOWED_FX = new Set<BeatEffect>([
  "hop",
  "nod",
  "tremble",
  "recoil",
]);

function normalizeSpritePosition(
  raw: string | undefined,
  isRemoteCall: boolean
): SpritePosition | undefined {
  if (isRemoteCall || !raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((SPRITE_POSITIONS as readonly string[]).includes(cleaned)) {
    return cleaned as SpritePosition;
  }
  if (cleaned === "closer" || cleaned === "near" || cleaned === "lean_in") {
    return "close";
  }
  if (cleaned === "veryclose" || cleaned === "intimate" || cleaned === "closeup") {
    return "very_close";
  }
  if (cleaned === "default" || cleaned === "reset" || cleaned === "medium") {
    return "normal";
  }
  return undefined;
}

function normalizeBeatEffect(
  raw: string | undefined,
  isRemoteCall: boolean
): BeatEffect | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  let resolved: BeatEffect | undefined;
  if ((BEAT_EFFECTS as readonly string[]).includes(cleaned)) {
    resolved = cleaned as BeatEffect;
  } else if (cleaned === "jump" || cleaned === "bounce") {
    resolved = "hop";
  } else if (cleaned === "shiver" || cleaned === "shake_sprite") {
    resolved = "tremble";
  } else if (cleaned === "flinch" || cleaned === "step_back") {
    resolved = "recoil";
  } else if (cleaned === "slam") {
    resolved = "shake";
  } else if (cleaned === "impact" || cleaned === "hard_shake" || cleaned === "tackle") {
    resolved = "shake_hard";
  }
  if (!resolved) return undefined;
  if (isRemoteCall && !REMOTE_CALL_ALLOWED_FX.has(resolved)) {
    return undefined;
  }
  return resolved;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attrText)) !== null) {
    const key = match[1]!.toLowerCase();
    const val = match[2] ?? match[3] ?? "";
    attrs[key] = val.trim();
  }
  return attrs;
}

function splitActionAndDialogue(body: string): {
  action?: string;
  dialogue?: string;
} {
  const actions: string[] = [];
  const withoutActions = body
    .replace(/\*([^*]+)\*/g, (_m, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) actions.push(trimmed);
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();

  // Strip surrounding straight or curly quotes from spoken dialogue
  const cleanedDialogue = withoutActions
    .replace(/^["“]+|["”]+$/g, "")
    .trim();

  return {
    ...(actions.length > 0 ? { action: actions.join(" ") } : {}),
    ...(cleanedDialogue ? { dialogue: cleanedDialogue } : {}),
  };
}

function parseStateTag(rawText: string): MoodUpdate | undefined {
  const stateMatch = /<state\b([^>]*)\/?>/i.exec(rawText);
  if (!stateMatch) return undefined;
  const attrs = parseAttributes(stateMatch[1] ?? "");

  const update: MoodUpdate = {};
  if (attrs.mood) update.mood = attrs.mood;
  if (attrs.note) update.note = attrs.note;

  const trustRaw =
    attrs.trust_delta ??
    attrs.trustdelta ??
    attrs.affection_delta ??
    attrs.affectiondelta;
  if (trustRaw !== undefined && !Number.isNaN(Number(trustRaw))) {
    update.trustDelta = Number(trustRaw);
  }
  const moraleRaw =
    attrs.morale_delta ??
    attrs.moraledelta ??
    attrs.energy_delta ??
    attrs.energydelta;
  if (moraleRaw !== undefined && !Number.isNaN(Number(moraleRaw))) {
    update.energyDelta = Number(moraleRaw);
  }

  return Object.keys(update).length > 0 ? update : undefined;
}

function resolveLocationSuggestion(
  rawLocation: string | undefined,
  reason: string | undefined,
  allLocations?: readonly LoadedLocation[],
  currentLocationId?: string,
  speakerCharacterId?: string,
  isRemoteCall = false,
  speakerLocationId?: string | null
): LocationMoveSuggestion | undefined {
  if (!rawLocation?.trim() || !allLocations || allLocations.length === 0) {
    return undefined;
  }
  const needle = rawLocation.trim().toLowerCase();
  const match = allLocations.find(
    (loc) =>
      loc.id.toLowerCase() === needle || loc.name.toLowerCase() === needle
  );
  if (!match || match.id === currentLocationId) {
    return undefined;
  }
  // A character may NEVER suggest entering another character's private room
  if (match.isPrivateRoom && match.ownerCharacterId !== speakerCharacterId) {
    return undefined;
  }
  // During a remote call, <move> is only permitted for:
  // 1. Inviting the player to the speaker's own private room, OR
  // 2. Letting the player come meet the speaker at the speaker's current location.
  if (isRemoteCall) {
    const isOwnPrivateRoom =
      Boolean(match.isPrivateRoom) && match.ownerCharacterId === speakerCharacterId;
    const isSpeakerCurrentLocation =
      Boolean(speakerLocationId) && match.id === speakerLocationId;
    if (!isOwnPrivateRoom && !isSpeakerCurrentLocation) {
      return undefined;
    }
  }
  return {
    locationId: match.id,
    locationName: match.name,
    ...(reason?.trim() ? { reason: reason.trim() } : {}),
  };
}

function parseMoveTag(
  rawText: string,
  allLocations?: readonly LoadedLocation[],
  currentLocationId?: string,
  speakerCharacterId?: string,
  isRemoteCall = false,
  speakerLocationId?: string | null
): LocationMoveSuggestion | undefined {
  const match = /<(?:move|suggest_move)\b([^>]*)\/?>/i.exec(rawText);
  if (!match) return undefined;
  const attrs = parseAttributes(match[1] ?? "");
  const rawLoc = attrs.location ?? attrs.locationid ?? attrs.to ?? attrs.target;
  return resolveLocationSuggestion(
    rawLoc,
    attrs.reason,
    allLocations,
    currentLocationId,
    speakerCharacterId,
    isRemoteCall,
    speakerLocationId
  );
}

function parseComeOverTag(
  rawText: string,
  characterId: string,
  allLocations?: readonly LoadedLocation[],
  currentLocationId?: string
): ComeOverSuggestion | undefined {
  const match = /<(?:come_over|comeover|summon_accept)\b([^>]*)\/?>/i.exec(rawText);
  if (!match || !currentLocationId) return undefined;
  const attrs = parseAttributes(match[1] ?? "");
  const currentLoc = allLocations?.find((l) => l.id === currentLocationId);
  const reason = (attrs.reason ?? attrs.note ?? "").trim();
  return {
    characterId,
    targetLocationId: currentLocationId,
    targetLocationName: currentLoc?.name ?? currentLocationId,
    ...(reason ? { reason } : {}),
  };
}

function parseNextSpeakerTag(rawText: string): string | undefined {
  const match = /<next\b([^>]*)\/?>/i.exec(rawText);
  if (!match) return undefined;
  const attrs = parseAttributes(match[1] ?? "");
  const speaker = attrs.speaker ?? attrs.character ?? attrs.id;
  return speaker ? speaker.trim().toLowerCase() : undefined;
}

function parseRelationshipTags(
  rawText: string,
  speakerCharacterId: string
): RelationshipUpdate[] | undefined {
  const regex = /<(?:rel|relationship)\b([^>]*)\/?>/gi;
  const updates: RelationshipUpdate[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawText)) !== null) {
    const attrs = parseAttributes(match[1] ?? "");
    const targetRaw = (attrs.target ?? attrs.character ?? attrs.id ?? "").trim().toLowerCase();
    if (!targetRaw || targetRaw === speakerCharacterId.toLowerCase()) continue;

    const deltaRaw = attrs.delta ?? attrs.affinity_delta ?? attrs.affinitydelta;
    const deltaNum =
      deltaRaw !== undefined && !Number.isNaN(Number(deltaRaw))
        ? Math.max(-5, Math.min(5, Math.round(Number(deltaRaw))))
        : undefined;
    const standing = (attrs.standing ?? attrs.status ?? attrs.label ?? "").trim();
    const note = (attrs.note ?? attrs.reason ?? "").trim();

    if (deltaNum === undefined && !standing && !note) continue;
    updates.push({
      targetCharacterId: targetRaw,
      ...(deltaNum !== undefined ? { delta: deltaNum } : {}),
      ...(standing ? { standing } : {}),
      ...(note ? { note } : {}),
    });
  }
  return updates.length > 0 ? updates : undefined;
}

const stripReactions = (text: string) => text.replace(/<\/?reaction\b[^>]*(?:>|$)/gi, "").trim();

/**
 * Extracts private first-person inner thoughts from <mind>...</mind>.
 */
export function parseMindTag(rawText: string): string | undefined {
  const matches = [...rawText.matchAll(/<mind\b[^>]*>([\s\S]*?)<\/mind>/gi)];
  if (matches.length === 0) return undefined;
  const combined = matches
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean)
    .join("\n\n")
    .trim();
  return combined || undefined;
}

/**
 * Strips private <mind>...</mind> cognition blocks so they never leak into
 * visible beats, fallback prose, or subsequent chat history prompts.
 */
export function stripMindTag(rawText: string): string {
  let cleaned = rawText.replace(/<mind\b[^>]*>[\s\S]*?<\/mind>/gi, "");
  // Defensive recovery if a model opened <mind> without closing before <beat>
  if (/<mind\b/i.test(cleaned) && /<beat\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/<mind\b[^>]*>[\s\S]*?(?=<beat\b)/gi, "");
  }
  return cleaned.trim();
}

function deliveryOptions(speaker: LoadedCharacter, remote: boolean, group?: readonly LoadedCharacter[]) {
  let remaining = 2;
  return (pause: unknown, speed: unknown, reaction: unknown): Partial<VNBeat> => {
    const options: Partial<VNBeat> = {};
    const ms = typeof pause === "string" ? Number(pause) : pause;
    if (typeof ms === "number" && Number.isFinite(ms)) {
      options.pauseBeforeMs = Math.min(1200, Math.max(0, Math.round(ms)));
    }
    if (speed === "instant" || speed === "slow" || speed === "normal" || speed === "fast") options.speed = speed;
    if (!remote && group && group.length > 1 && remaining && reaction && typeof reaction === "object") {
      const r = reaction as Record<string, unknown>;
      const listener = group.find((p) => p.id !== speaker.id && p.id === r.character);
      if (listener) {
        const face = listener.availableFaces.find((f) => f === r.face);
        const fx = typeof r.fx === "string" && !r.fx.startsWith("shake") ? normalizeBeatEffect(r.fx, false) : undefined;
        if (face || (fx && !fx.startsWith("shake"))) {
          options.reaction = { characterId: listener.id, face, fx: fx?.startsWith("shake") ? undefined : fx };
          remaining--;
        }
      }
    }
    return options;
  };
}

function fallbackPlainTextToBeats(
  rawText: string,
  character: LoadedCharacter,
  fallbackFace: string,
  maxBeats: number
): VNBeat[] {
  const cleaned = stripReactions(stripMindTag(rawText))
    .replace(/<state\b[^>]*\/?>/gi, "")
    .replace(/<(?:move|suggest_move)\b[^>]*\/?>/gi, "")
    .replace(/<(?:come_over|comeover|summon_accept)\b[^>]*\/?>/gi, "")
    .replace(/<(?:rel|relationship)\b[^>]*\/?>/gi, "")
    .replace(/<next\b[^>]*\/?>/gi, "")
    .replace(/<\/?beat\b[^>]*>/gi, "")
    .trim();

  const face = resolveFaceSprite(character.availableFaces, fallbackFace);
  if (!cleaned) {
    return [{ face, dialogue: "..." }];
  }

  // Split by blank lines or sentences into up to maxBeats chunks
  const paragraphs = cleaned
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks =
    paragraphs.length > 1
      ? paragraphs
      : cleaned
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  const clamped = chunks.slice(0, Math.max(1, maxBeats));
  return clamped.map((chunk) => {
    const parts = splitActionAndDialogue(chunk);
    return {
      face,
      ...parts,
      ...(!parts.action && !parts.dialogue ? { dialogue: chunk } : {}),
    };
  });
}

/**
 * Parses XML-style <beat face="..." base="...">...</beat> and <state ... /> tags
 * into a validated VNTurnResponse with 1..maxBeats beats.
 */
function meeting(value: unknown) {
  if (!value || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const number = (n: unknown) => typeof n === "number" || (typeof n === "string" && /^\d+$/.test(n)) ? Number(n) : NaN;
  const dayOffset = number(v.dayOffset ?? v.dayoffset);
  const duration = number(v.duration);
  const { time, location, activity } = v;
  if (!Number.isInteger(dayOffset) || dayOffset < 0 || dayOffset > 7 ||
      !Number.isInteger(duration) || duration < 5 || duration > 180 ||
      typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      typeof location !== "string" || typeof activity !== "string" || !activity.trim()) return {};
  return { appointment: { dayOffset, duration, time, location, activity: activity.trim().slice(0, 100) } };
}

export function parseTagTurn(
  rawText: string,
  character: LoadedCharacter,
  currentBase: BaseKey,
  maxBeats = 3,
  fallbackFace = "neutral",
  allLocations?: readonly LoadedLocation[],
  currentLocationId?: string,
  isRemoteCall = false,
  speakerLocationId?: string | null,
  group?: readonly LoadedCharacter[]
): VNTurnResponse {
  const delivery = deliveryOptions(character, isRemoteCall, group);
  const safeMax = Math.max(1, Math.min(3, Math.floor(maxBeats)));
  const innerThought = parseMindTag(rawText);
  rawText = stripMindTag(rawText);
  const proposal = meeting(parseAttributes(/<appointment\b([^>]*)>/i.exec(rawText)?.[1] ?? ""));
  rawText = rawText.replace(/<\/?appointment\b[^>]*>/gi, "");
  const moodUpdate = parseStateTag(rawText);
  const moveSuggestion = parseMoveTag(
    rawText,
    allLocations,
    currentLocationId,
    character.id,
    isRemoteCall,
    speakerLocationId
  );
  const comeOverSuggestion = isRemoteCall
    ? parseComeOverTag(rawText, character.id, allLocations, currentLocationId)
    : undefined;
  const relationshipUpdates = parseRelationshipTags(rawText, character.id);
  const nextSpeaker = parseNextSpeakerTag(rawText);

  const beatRegex = /<beat\b([^>]*)>([\s\S]*?)<\/beat>/gi;
  const beats: VNBeat[] = [];
  let match: RegExpExecArray | null;

  while ((match = beatRegex.exec(rawText)) !== null && beats.length < safeMax) {
    const attrs = parseAttributes(match[1] ?? "");
    const raw = match[2] ?? "";
    const reaction = /<reaction\b([^>]*)>/i.exec(raw);
    const body = stripReactions(raw);
    if (!body) continue;

    const face = resolveFaceSprite(character.availableFaces, attrs.face);
    const resolvedBase = attrs.base
      ? resolveBaseSprite(character.availableBases, attrs.base)
      : undefined;
    const pos = normalizeSpritePosition(
      attrs.pos ?? attrs.distance ?? attrs.zoom,
      isRemoteCall
    );
    const fx = normalizeBeatEffect(
      attrs.fx ?? attrs.effect ?? attrs.motion,
      isRemoteCall
    );

    const parts = splitActionAndDialogue(body);
    beats.push({
      ...delivery(attrs.pause, attrs.speed, reaction && parseAttributes(reaction[1])),
      face,
      ...(resolvedBase && resolvedBase !== currentBase ? { base: resolvedBase } : {}),
      ...(pos ? { pos } : {}),
      ...(fx ? { fx } : {}),
      ...parts,
      ...(!parts.action && !parts.dialogue ? { dialogue: body } : {}),
    });
  }

  if (beats.length === 0) {
    return {
      ...(innerThought ? { innerThought } : {}),
      beats: fallbackPlainTextToBeats(rawText, character, fallbackFace, safeMax),
      ...(moodUpdate ? { moodUpdate } : {}),
      ...(moveSuggestion ? { moveSuggestion } : {}),
      ...(comeOverSuggestion ? { comeOverSuggestion } : {}),
      ...(relationshipUpdates ? { relationshipUpdates } : {}),
      ...proposal,
      ...(nextSpeaker ? { nextSpeaker } : {}),
    };
  }

  return {
    ...(innerThought ? { innerThought } : {}),
    beats,
    ...(moodUpdate ? { moodUpdate } : {}),
    ...(moveSuggestion ? { moveSuggestion } : {}),
    ...(comeOverSuggestion ? { comeOverSuggestion } : {}),
    ...(relationshipUpdates ? { relationshipUpdates } : {}),
    ...proposal,
    ...(nextSpeaker ? { nextSpeaker } : {}),
  };
}

/**
 * Normalizes OpenAI-style function calling JSON (deliver_vn_turn) into a validated VNTurnResponse.
 */
export function parseToolTurn(
  toolArgs: unknown,
  character: LoadedCharacter,
  currentBase: BaseKey,
  maxBeats = 3,
  fallbackFace = "neutral",
  allLocations?: readonly LoadedLocation[],
  currentLocationId?: string,
  isRemoteCall = false,
  speakerLocationId?: string | null,
  group?: readonly LoadedCharacter[]
): VNTurnResponse {
  const delivery = deliveryOptions(character, isRemoteCall, group);
  const safeMax = Math.max(1, Math.min(3, Math.floor(maxBeats)));
  if (!toolArgs || typeof toolArgs !== "object") {
    return {
      beats: [
        {
          face: resolveFaceSprite(character.availableFaces, fallbackFace),
          dialogue: "...",
        },
      ],
    };
  }

  const proposal = meeting((toolArgs as { appointment?: unknown }).appointment);
  const obj = toolArgs as {
    innerThought?: string;
    beats?: Array<{
      speed?: string;
      pauseBeforeMs?: number;
      reaction?: unknown;
      face?: string;
      base?: string;
      pos?: string;
      fx?: string;
      action?: string;
      dialogue?: string;
    }>;
    mood?: string;
    trustDelta?: number;
    affectionDelta?: number;
    moraleDelta?: number;
    energyDelta?: number;
    note?: string;
    suggestMove?: {
      locationId?: string;
      reason?: string;
    };
    agreeToComeOver?: {
      reason?: string;
    };
    relationshipUpdates?: Array<{
      targetCharacterId?: string;
      delta?: number;
      standing?: string;
      note?: string;
    }>;
    nextSpeaker?: string;
  };

  const rawBeats = Array.isArray(obj.beats) ? obj.beats.slice(0, safeMax) : [];
  const beats: VNBeat[] = rawBeats
    .map((b) => {
      const face = resolveFaceSprite(character.availableFaces, b?.face);
      const resolvedBase = b?.base
        ? resolveBaseSprite(character.availableBases, b.base)
        : undefined;
      const pos = normalizeSpritePosition(b?.pos, isRemoteCall);
      const fx = normalizeBeatEffect(b?.fx, isRemoteCall);
      const action = typeof b?.action === "string" ? stripReactions(b.action) : undefined;
      const dialogue =
        typeof b?.dialogue === "string" ? stripReactions(b.dialogue) : undefined;

      return {
        ...delivery(b?.pauseBeforeMs, b?.speed, b?.reaction),
        face,
        ...(resolvedBase && resolvedBase !== currentBase ? { base: resolvedBase } : {}),
        ...(pos ? { pos } : {}),
        ...(fx ? { fx } : {}),
        ...(action ? { action } : {}),
        ...(dialogue ? { dialogue } : {}),
      };
    })
    .filter((b) => b.action || b.dialogue);

  const moodUpdate: MoodUpdate = {};
  if (typeof obj.mood === "string" && obj.mood.trim()) {
    moodUpdate.mood = obj.mood.trim();
  }
  const rawTrustDelta = obj.trustDelta ?? obj.affectionDelta;
  if (typeof rawTrustDelta === "number" && !Number.isNaN(rawTrustDelta)) {
    moodUpdate.trustDelta = rawTrustDelta;
  }
  const rawMoraleDelta = obj.moraleDelta ?? obj.energyDelta;
  if (typeof rawMoraleDelta === "number" && !Number.isNaN(rawMoraleDelta)) {
    moodUpdate.energyDelta = rawMoraleDelta;
  }
  if (typeof obj.note === "string" && obj.note.trim()) {
    moodUpdate.note = obj.note.trim();
  }

  const moveSuggestion = resolveLocationSuggestion(
    obj.suggestMove?.locationId,
    obj.suggestMove?.reason,
    allLocations,
    currentLocationId,
    character.id,
    isRemoteCall,
    speakerLocationId
  );

  let comeOverSuggestion: ComeOverSuggestion | undefined;
  if (isRemoteCall && obj.agreeToComeOver && currentLocationId) {
    const currentLoc = allLocations?.find((l) => l.id === currentLocationId);
    const reason =
      typeof obj.agreeToComeOver.reason === "string"
        ? obj.agreeToComeOver.reason.trim()
        : "";
    comeOverSuggestion = {
      characterId: character.id,
      targetLocationId: currentLocationId,
      targetLocationName: currentLoc?.name ?? currentLocationId,
      ...(reason ? { reason } : {}),
    };
  }

  const relationshipUpdates: RelationshipUpdate[] = [];
  if (Array.isArray(obj.relationshipUpdates)) {
    for (const item of obj.relationshipUpdates) {
      const targetRaw =
        typeof item?.targetCharacterId === "string"
          ? item.targetCharacterId.trim().toLowerCase()
          : "";
      if (!targetRaw || targetRaw === character.id.toLowerCase()) continue;
      const deltaNum =
        typeof item?.delta === "number" && !Number.isNaN(item.delta)
          ? Math.max(-5, Math.min(5, Math.round(item.delta)))
          : undefined;
      const standing =
        typeof item?.standing === "string" ? item.standing.trim() : "";
      const note = typeof item?.note === "string" ? item.note.trim() : "";
      if (deltaNum === undefined && !standing && !note) continue;
      relationshipUpdates.push({
        targetCharacterId: targetRaw,
        ...(deltaNum !== undefined ? { delta: deltaNum } : {}),
        ...(standing ? { standing } : {}),
        ...(note ? { note } : {}),
      });
    }
  }

  const nextSpeaker =
    typeof obj.nextSpeaker === "string" && obj.nextSpeaker.trim()
      ? obj.nextSpeaker.trim().toLowerCase()
      : undefined;

  const innerThought =
    typeof obj.innerThought === "string" && obj.innerThought.trim()
      ? obj.innerThought.trim()
      : undefined;

  return {
    ...(innerThought ? { innerThought } : {}),
    beats:
      beats.length > 0
        ? beats
        : [
            {
              face: resolveFaceSprite(character.availableFaces, fallbackFace),
              dialogue: "...",
            },
          ],
    ...(Object.keys(moodUpdate).length > 0 ? { moodUpdate } : {}),
    ...(moveSuggestion ? { moveSuggestion } : {}),
    ...(comeOverSuggestion ? { comeOverSuggestion } : {}),
    ...(relationshipUpdates.length > 0 ? { relationshipUpdates } : {}),
    ...proposal,
    ...(nextSpeaker ? { nextSpeaker } : {}),
  };
}
