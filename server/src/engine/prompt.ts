import { parseDelivery, playerMoods, playerExpressions, type PlayerDelivery } from "@vnplayer/shared";
import {
  checkLocationAccess,
  findLocationRoute,
  getMoraleStatusLabel,
  getPrivateRoomId,
  type ActiveScenario,
  type CharacterMemory,
  type CharacterRelationshipState,
  type CharacterRuntimeState,
  ChatHistoryEntry,
  ChatMessagePayload,
  ContextSettings,
  LoadedCharacter,
  LoadedLocation,
  MemoryEntry,
  PresetConfig,
  PresentNpc,
  type ResponseLanguage,
  TriggeredLoreEntry,
  UserPersona,
  WorldClock,
} from "@vnplayer/shared";
import {
  findTriggeredRelationships,
  formatTriggeredRelationshipsBlock,
  resolveRelationshipState,
} from "./relationships.ts";
import { stripMindTag } from "./parser.ts";

export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = {
  maxContextTokens: 8192,
  maxHistoryMessages: 24,
  autoSummarize: true,
  summarizeThreshold: 12,
  keepRecentMessages: 6,
  enableMemoryRecall: true,
  maxRecalledMemories: 3,
};

export interface BuildPromptInput {
  continuity?: string;
  preset: PresetConfig;
  character: LoadedCharacter;
  characterState: CharacterRuntimeState;
  location: LoadedLocation;
  allLocations?: readonly LoadedLocation[];
  clock: WorldClock;
  nearbyNpcs: readonly PresentNpc[];
  allCharacters?: readonly LoadedCharacter[];
  groupParticipants?: readonly LoadedCharacter[];
  groupStates?: ReadonlyMap<string, CharacterRuntimeState>;
  history: readonly ChatHistoryEntry[];
  historySummarizedMsgId?: number;
  personalUserHistory?: readonly ChatHistoryEntry[];
  memory: CharacterMemory;
  recalledMemories?: readonly MemoryEntry[];
  triggeredLore?: readonly TriggeredLoreEntry[];
  playerMessage: string;
  delivery?: PlayerDelivery;
  deliveryFollowUp?: boolean;
  playerName?: string;
  userPersona?: UserPersona;
  isRemoteCall?: boolean;
  characterLocationId?: string | null;
  characterLocationName?: string | null;
  isCharacterResting?: boolean;
  priorMissedCallsTonight?: number;
  responseLanguage?: ResponseLanguage;
  relationships?: ReadonlyMap<string, CharacterRelationshipState>;
  activeScenario?: ActiveScenario | null;
  isNarratorMode?: boolean;
  requestedMoveLocation?: LoadedLocation | null;
}

export interface BuiltPrompt {
  messages: ChatMessagePayload[];
  estimatedTokens: number;
  trimmedHistoryCount: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function estimateMessageTokens(msg: ChatMessagePayload): number {
  return estimateTokens(msg.content) + 4;
}

export function resolveTemplate(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    return key in vars ? vars[key]! : `{{${key}}}`;
  });
}

function formatBaseLabels(character: LoadedCharacter): string {
  const entries = character.availableBases.map((key) => {
    const label = character.spriteLabels?.[key];
    return label ? `${key} (${label})` : key;
  });
  return entries.length > 0 ? entries.join(", ") : "default";
}

function observedDelivery(value?: PlayerDelivery, voiceOnly = false, brief = false) {
  const cues = parseDelivery(value, voiceOnly);
  const tone = cues?.mood && playerMoods[cues.mood];
  const face = cues?.expression && playerExpressions[cues.expression];
  return [
    tone && "Tone: " + (brief ? tone[0] : tone[0] + " (" + tone[2] + ")"),
    face && "Expression: " + (brief ? face[0] : face[0] + " (" + face[2] + ")"),
  ].filter(Boolean).join(" / ");
}

function formatHistoryEntry(
  entry: ChatHistoryEntry,
  activeSpeakerId: string,
  allCharacters?: readonly LoadedCharacter[],
  isGroup = false,
  voiceOnly = false
): ChatMessagePayload {
  const stamp = `[Day ${entry.day} · ${entry.formattedTime} · ${entry.locationId}]`;
  if (entry.role === "user") {
    const past = observedDelivery(entry.delivery, voiceOnly, true);
    return {
      role: "user",
      content: `${stamp} ${past ? `[Earlier delivery: ${past}] ` : ""}${entry.rawText}`,
    };
  }
  if (isGroup) {
    const speakerId = entry.speakerCharacterId ?? entry.characterId;
    const speakerName =
      allCharacters?.find((c) => c.id === speakerId)?.name ?? speakerId;
    if (speakerId === activeSpeakerId) {
      return {
        role: "assistant",
        content: stripMindTag(entry.rawText),
      };
    }
    // Another NPC spoke this line — present as user-side context so {{char}} responds to them
    const spokenText = entry.beats?.length
      ? entry.beats
          .map((b) =>
            [b.action ? `*${b.action}*` : "", b.dialogue ? `"${b.dialogue}"` : ""]
              .filter(Boolean)
              .join(" ")
          )
          .join(" ")
      : stripMindTag(entry.rawText);
    return {
      role: "user",
      content: `${stamp} [${speakerName}]: ${spokenText}`,
    };
  }
  return {
    role: "assistant",
    content: stripMindTag(entry.rawText),
  };
}

function describeTrustFeeling(trust: number, userName: string): string {
  if (trust < 25) return `unfamiliar and guarded with ${userName}; keep professional distance`;
  if (trust < 50) return `acquainted with ${userName}; polite or casual comradeship, still reserved personally`;
  if (trust < 100) return `comfortable and trusting toward ${userName}, still grounded in duty and personal boundaries`;
  if (trust < 150) return `deeply trusting of ${userName}; candid and close in private, composed in public`;
  return `sworn confidant to ${userName}; unguarded in private, steady and natural on duty`;
}

function describeMoraleFeeling(energy: number): string {
  if (energy < 20) return "exhausted and frayed; patience is very thin, strongly wants rest";
  if (energy < 40) return "worn down and tired; shorter fuse, less willing to go out of your way";
  if (energy < 65) return "somewhat drained; functional, running on habit";
  if (energy < 85) return "steady and alert";
  return "well-rested and clear-headed";
}

function formatFeltState(
  state: CharacterRuntimeState,
  userName: string
): string {
  const lines = [
    `Mood: ${state.mood} | Energy: ${state.energy}% (${describeMoraleFeeling(state.energy)})`,
    `How you feel about ${userName}: Trust ${state.trust}% (${describeTrustFeeling(state.trust, userName)})`,
  ];
  if (state.statusNote?.trim()) {
    lines.push(`On your mind just before this: ${state.statusNote.trim()}`);
  }
  return lines.join("\n");
}

function formatPersonalUserHistory(
  entries: readonly ChatHistoryEntry[],
  userName: string
): string {
  if (!entries.length) return "";
  const lines = entries.slice(-8).map((entry) => {
    const who = entry.role === "user" ? userName : "You";
    const text = entry.beats?.length
      ? entry.beats
          .map((b) =>
            [b.action ? `*${b.action}*` : "", b.dialogue ? `"${b.dialogue}"` : ""]
              .filter(Boolean)
              .join(" ")
          )
          .join(" ")
      : stripMindTag(entry.rawText)
          .replace(/<(?:state|move|come_over|rel|relationship|appointment|next)\b[^>]*\/?>/gi, "")
          .replace(/<\/?beat\b[^>]*>/gi, "")
          .trim();
    const compact = text.replace(/\s+/g, " ").trim().slice(0, 220);
    return `- [Day ${entry.day} · ${entry.formattedTime} @ ${entry.locationId}] ${who}: ${compact}`;
  });
  return `[Your Recent Private History with ${userName} (Only You Know This Unless You Share It)]\n${lines.join("\n")}`;
}

function formatUserPersona(persona?: UserPersona): string {
  if (!persona) return "";
  const lines: string[] = [];
  const gender = persona.gender?.trim() || "";
  const species = persona.species?.trim() || "";
  const header = [gender, species].filter(Boolean).join(", ");
  lines.push(
    `[Player: ${persona.name?.trim() || "Player"}${header ? ` (${header})` : ""}]`
  );
  if (persona.appearance?.trim()) lines.push(`Appearance: ${persona.appearance.trim()}`);
  if (persona.personality?.trim()) lines.push(`Personality: ${persona.personality.trim()}`);
  if (persona.notes?.trim()) lines.push(`Notes: ${persona.notes.trim()}`);
  return lines.length > 1 || Boolean(gender) ? lines.join("\n") : "";
}

function formatNearbyNpcs(
  nearbyNpcs: readonly PresentNpc[],
  speaker: LoadedCharacter,
  allCharacters?: readonly LoadedCharacter[],
  runtimeRelationships?: ReadonlyMap<string, CharacterRelationshipState>
): string {
  const others = nearbyNpcs.filter((n) => n.characterId !== speaker.id);
  if (others.length === 0) return "None (just the two of you)";
  return others
    .map((n) => {
      const full = allCharacters?.find((c) => c.id === n.characterId);
      const outfitLabel = full?.spriteLabels?.[n.base] ?? n.base;
      const rel = resolveRelationshipState(speaker, n.characterId, runtimeRelationships);
      const hasKnownTie =
        Boolean(rel.note) ||
        rel.affinity !== 0 ||
        rel.standing !== "Colleague / Unfamiliar";
      const relText = hasKnownTie
        ? `your standing: ${rel.standing}${rel.note ? ` — ${rel.note}` : ""}`
        : "unfamiliar colleague";
      const activityText = n.activity ? `${n.activity}, ` : "";
      return `${n.name} (${activityText}mood: ${n.mood}, wearing: ${outfitLabel}; ${relText})`;
    })
    .join("; ");
}

function formatAvailableLocations(
  allLocations: readonly LoadedLocation[] | undefined,
  currentLocation: LoadedLocation,
  minuteOfDay: number,
  speakerCharacterId: string,
  isRemoteCall: boolean
) {
  const indirect: string[] = [];
  if (!allLocations?.length) return { list: "None", indirect };
  const ownRoomId = getPrivateRoomId(speakerCharacterId);
  const reachable = allLocations.filter((l) => {
    if (l.id === currentLocation.id) return false;
    if (l.isPrivateRoom) {
      return l.id === ownRoomId && l.ownerCharacterId === speakerCharacterId;
    }
    if (checkLocationAccess(currentLocation, l, minuteOfDay).allowed) return true;
    // The world resolves all hops in one move. Give the model the same final targets.
    if (isRemoteCall || !findLocationRoute(currentLocation, l, allLocations, minuteOfDay)) return false;
    indirect.push(`${l.id} (${l.name})`);
    return true;
  });
  const list = reachable
    .map((l) =>
      l.isPrivateRoom
        ? `${l.id} (${l.name} — your private room, invite-only)`
        : `${l.id} (${l.name})`
    )
    .join(", ");
  return { list: list || "None", indirect };
}

export function buildPromptMessages(input: BuildPromptInput): BuiltPrompt {
  const {
    preset,
    character,
    characterState,
    location,
    allLocations,
    clock,
    nearbyNpcs,
    allCharacters,
    groupParticipants,
    groupStates,
    history,
    historySummarizedMsgId,
    personalUserHistory,
    memory,
    recalledMemories,
    triggeredLore,
    playerMessage,
    playerName = "Doctor",
    userPersona,
    isRemoteCall = false,
    characterLocationId,
    characterLocationName,
    isCharacterResting = false,
    priorMissedCallsTonight = 0,
    responseLanguage = "en",
    relationships,
    activeScenario,
    isNarratorMode: explicitNarratorMode,
    requestedMoveLocation = null,
  } = input;
  const isNarratorMode = Boolean(
    explicitNarratorMode ?? activeScenario?.mode === "narrator"
  );

  const ctx: ContextSettings = {
    ...DEFAULT_CONTEXT_SETTINGS,
    ...(preset.context ?? {}),
  };

  const effectiveUserName = userPersona?.name?.trim() || playerName;
  const destinations = formatAvailableLocations(
    allLocations, location, clock.minuteOfDay, character.id, isRemoteCall
  );

  const vars: Record<string, string> = {
    char: character.name,
    user: effectiveUserName,
    userPersona: formatUserPersona(userPersona),
    day: String(clock.day),
    weekday: clock.weekday,
    time: clock.formattedTime,
    period: clock.period,
    locationName: location.name,
    locationDescription: location.description,
    availableLocations: destinations.list,
    nearbyNpcs: isRemoteCall
      ? "None (remote comms call)"
      : formatNearbyNpcs(nearbyNpcs, character, allCharacters, relationships),
    gender: character.attributes.gender,
    race: character.attributes.race || character.attributes.species || "Unknown",
    species: character.attributes.race || character.attributes.species || "Unknown",
    faction: character.attributes.faction || "Rhodes Island",
    operatorClass: character.attributes.operatorClass || "Specialist",
    branch: character.attributes.branch || "",
    infectionStatus: character.attributes.infectionStatus || "Non-Infected",
    combatExperience: character.attributes.combatExperience || "",
    placeOfBirth: character.attributes.placeOfBirth || "",
    age: character.attributes.age,
    height: character.attributes.height,
    weight: character.attributes.weight,
    eyeColor: character.attributes.eyeColor,
    hairColor: character.attributes.hairColor,
    hairStyle: character.attributes.hairStyle,
    likes: character.attributes.likes.join(", ") || "None",
    dislikes: character.attributes.dislikes.join(", ") || "None",
    personality: character.attributes.personality,
    speechStyle: character.attributes.speechStyle,
    backstory: character.attributes.backstory,
    mood: characterState.mood,
    energy: String(characterState.energy),
    morale: String(characterState.energy),
    moraleStatus: getMoraleStatusLabel(characterState.energy),
    trust: String(characterState.trust),
    affection: String(characterState.trust),
    statusNote: characterState.statusNote || "None",
    feltState: formatFeltState(characterState, effectiveUserName),
    baseLabels: formatBaseLabels(character),
    maxBeats: String(preset.maxBeats || 3),
    memorySummary: memory.summary.trim()
      ? `[Your Memories of Earlier Events]\n${memory.summary.trim()}`
      : "",
    recalledMemory:
      recalledMemories && recalledMemories.length > 0
        ? `[Recalled Past Memories]\n${recalledMemories
            .map(
              (m) =>
                `- [Day ${m.day} @ ${m.locationId}${m.participants ? ` · with ${m.participants}` : ""}] ${m.content}`
            )
            .join("\n")}`
        : "",
    lorebook:
      triggeredLore && triggeredLore.length > 0
        ? `[World Lore]\n${triggeredLore
            .map((t) => t.entry.content.trim())
            .filter(Boolean)
            .join("\n\n")}`
        : "",
  };

  const currentPlayerMsg: ChatMessagePayload = {
    role: "user",
    content: isRemoteCall
      ? `[Day ${clock.day} · ${clock.formattedTime} · COMMS CALL] ${playerMessage}`
      : `[Day ${clock.day} · ${clock.formattedTime} · ${location.id}] ${playerMessage}`,
  };

  const isGroup = (groupParticipants?.length ?? 0) > 1;

  // Partition enabled blocks into pre-history and post-history
  const preHistory: ChatMessagePayload[] = [];
  const postHistory: ChatMessagePayload[] = [];
  let sawHistoryBlock = false;
  let presetUsedNearbyVar = false;
  let presetUsedLocations = false;
  let presetUsedRecallVar = false;
  let presetUsedLoreVar = false;
  let presetUsedStatusNote = false;
  let presetUsedFeltState = false;
  let presetUsedMindTag = false;

  const beforeCharLore = (triggeredLore ?? [])
    .filter((t) => t.entry.position === 0)
    .map((t) => t.entry.content.trim())
    .filter(Boolean);
  const afterCharLore = (triggeredLore ?? [])
    .filter((t) => t.entry.position === 1)
    .map((t) => t.entry.content.trim())
    .filter(Boolean);
  const atDepthLore = (triggeredLore ?? []).filter(
    (t) => t.entry.position === 4 && t.entry.content.trim()
  );

  for (const block of preset.blocks) {
    if (!block.enabled) continue;
    if (block.role === "history") {
      sawHistoryBlock = true;
      continue;
    }

    if (/\{\{\s*availableLocations\s*\}\}/.test(block.content)) {
      presetUsedLocations = true;
    }
    if (/\{\{\s*nearbyNpcs\s*\}\}/.test(block.content)) {
      presetUsedNearbyVar = true;
    }
    if (/\{\{\s*recalledMemory\s*\}\}/.test(block.content)) {
      presetUsedRecallVar = true;
    }
    if (/\{\{\s*lorebook\s*\}\}/.test(block.content)) {
      presetUsedLoreVar = true;
    }
    if (/\{\{\s*statusNote\s*\}\}/.test(block.content)) {
      presetUsedStatusNote = true;
    }
    if (/\{\{\s*feltState\s*\}\}/.test(block.content)) {
      presetUsedFeltState = true;
    }
    if (/<mind\b/i.test(block.content) || /\binnerThought\b/.test(block.content)) {
      presetUsedMindTag = true;
    }

    const rendered = resolveTemplate(block.content, vars).trim();
    if (!rendered) continue;

    // Position 0: inject Before Character Profile block
    if (block.id === "character_card" && !presetUsedLoreVar && beforeCharLore.length > 0) {
      preHistory.push({
        role: "system",
        content: `[World Info]\n${beforeCharLore.join("\n\n")}`,
      });
    }

    const msg: ChatMessagePayload = {
      role: block.role,
      content: rendered,
    };
    if (!sawHistoryBlock) {
      preHistory.push(msg);
    } else {
      postHistory.push(msg);
    }

    // Position 1: inject After Character Profile block
    if (block.id === "character_card" && !presetUsedLoreVar && afterCharLore.length > 0) {
      preHistory.push({
        role: "system",
        content: `[World Info]\n${afterCharLore.join("\n\n")}`,
      });
    }
  }

  // Fallback if preset had no "character_card" block id
  const hadCharCard = preset.blocks.some(
    (b) => b.enabled && b.id === "character_card"
  );
  if (!hadCharCard && !presetUsedLoreVar) {
    const combined = [...beforeCharLore, ...afterCharLore];
    if (combined.length > 0) {
      preHistory.push({
        role: "system",
        content: `[World Info]\n${combined.join("\n\n")}`,
      });
    }
  }

  // Static localized Thai output directive (placed in preHistory to preserve prefix cache)
  if (responseLanguage === "th") {
    const userGender = userPersona?.gender?.trim() || "";
    const lowerGender = userGender.toLowerCase();
    const isFemaleUser =
      /\b(female|woman|girl|she\/her)\b/i.test(lowerGender) ||
      /(หญิง|ผู้หญิง|สาว)/.test(userGender);
    const isMaleUser =
      !isFemaleUser &&
      (/\b(male|man|boy|he\/him)\b/i.test(lowerGender) || /(ชาย|ผู้ชาย|หนุ่ม)/.test(userGender));
    const userGenderDirective = !userGender
      ? null
      : isFemaleUser
        ? `- ${effectiveUserName}'s gender is ${userGender} (ผู้หญิง): ALWAYS refer to and address ${effectiveUserName} as female in Thai dialogue, narration, and <mind> (e.g., ด็อกเตอร์/คุณ/เธอ) even when their messages omit ค่ะ/คะ — NEVER misgender ${effectiveUserName} with masculine terms or pronouns like นาย, หนุ่ม, or ผู้ชาย.`
        : isMaleUser
          ? `- ${effectiveUserName}'s gender is ${userGender} (ผู้ชาย): ALWAYS refer to and address ${effectiveUserName} as male in Thai dialogue, narration, and <mind> even when their messages omit ครับ — NEVER misgender ${effectiveUserName} with feminine terms.`
          : `- ${effectiveUserName}'s gender is ${userGender}: ALWAYS respect this gender in Thai dialogue, narration, and <mind> even when their messages omit gendered particles.`;

    preHistory.push({
      role: "system",
      content: [
        `[Language & Localization: Natural Thai]`,
        `Write ALL inner thoughts (<mind>), narration (*...*), and spoken dialogue ("...") in natural, idiomatic Thai — think and compose directly in Thai rather than translating literally from English.`,
        `- Avoid "translationese" (สำนวนแปล): do NOT overuse literal pronouns like ฉัน/คุณ/มัน in every sentence; drop subjects naturally as real Thai speakers do, and avoid stiff passive voice (ถูก...) or textbook phrasing.`,
        `- Match ${character.name}'s exact personality, rank, and speech style in Thai: choose fitting first/second-person pronouns (e.g., ฉัน/เรา/หนู/ดิฉัน and ด็อกเตอร์/คุณ/ท่านด็อกเตอร์), sentence-final particles (นะ, ล่ะ, สิ, เหรอ, งั้น, เดี๋ยว, ค่ะ/ครับ/คะ), and formality level.`,
        ...(userGenderDirective ? [userGenderDirective] : []),
        `- Keep Arknights proper nouns and lore terms natural (e.g., Rhodes Island / โรดส์ไอแลนด์, PRTS, Originium / ออริจิเนียม, Oripathy / โอริพาธี, Arts) without awkward literal translations.`,
        `- STRICT TAG INTEGRITY: Keep ALL XML tags (<mind>, <beat>, <move>, <come_over>, <rel>, <appointment>, <next>, <state>), attribute names, and attribute values (face, base, pos, fx, location, mood, note) in English exactly as specified.`,
      ].join("\n"),
    });
  }

  // Static engine & stage protocol (placed in preHistory so it stays prefix-cached
  // instead of flooding the high-attention dynamic tail right before generation)
  const staticProtocolParts: string[] = [];
  if (!presetUsedMindTag) {
    staticProtocolParts.push(
      preset.controlMode === "tools"
        ? `Before filling beats, use innerThought for 2–4 brief first-person ("I") sentences of private thinking as ${character.name} (your current situation, schedule, reaction, and what you hold back vs. say). Never write meta-commentary.`
        : `Before your first <beat>, begin with a brief private <mind>...</mind> block (2–4 short sentences strictly in first-person "I") thinking directly as ${character.name}: ground yourself in your current situation/schedule, react honestly through your values and mood, and decide what you say aloud vs. hold back. Never write meta-commentary inside <mind>.`
    );
  }
  staticProtocolParts.push(
    "Only when discussing concrete future plans, propose one public meeting for " + effectiveUserName + " and current participants. Use game time, dayOffset 0–7, duration 5–180 minutes. Wait for calendar confirmation. " +
      (preset.controlMode === "tools"
        ? "Use appointment with dayOffset, time, location, activity and duration."
        : 'Optional format outside beats: <appointment dayOffset="1" time="12:00" location="venue_id" duration="30" activity="Lunch" />')
  );
  if (preset.timingHints) {
    staticProtocolParts.push(
      "Optional delivery: speed slow, normal, fast or instant. Use a brief pause only for hesitation, 0–1200 milliseconds (" +
        (preset.controlMode === "tools"
          ? "pauseBeforeMs on a beat)."
          : 'e.g. <beat face="neutral" speed="slow" pause="450">...</beat>).')
    );
  }
  if (isRemoteCall) {
    staticProtocolParts.push(
      `[Stage Kinetics] Optionally add fx="hop|nod|tremble|recoil" on a <beat> (or fx in deliver_vn_turn) only when your physical reaction on your end of the call clearly warrants it; omit when calm.`
    );
  } else {
    staticProtocolParts.push(
      `[Stage Kinetics] Optionally add pos="normal|close|very_close" and/or fx="emphasis|hesitate|lean_in|startled|shake|shake_hard|hop|nod|tremble|lunge|recoil" on a <beat>${preset.controlMode === "tools" ? " (or pos/fx in deliver_vn_turn)" : ""} only when proximity or physical motion genuinely calls for it; omit when calm.`
    );
  }
  preHistory.push({
    role: "system",
    content: `[Output & Stage Protocol]\n${staticProtocolParts.join("\n")}`,
  });

  // Dynamic per-turn context (placed AFTER chat_history, right before currentPlayerMsg)
  // Keeping all per-turn mutating values after chat_history preserves LLM prefix cache hits
  // across the entire static system prompt, character card, memory summary, and chat history.
  const dynamicParts: string[] = [];
  if (input.continuity) dynamicParts.push(input.continuity);
  if (!presetUsedFeltState && !presetUsedStatusNote && characterState.statusNote?.trim()) {
    dynamicParts.push(`[On Your Mind] ${characterState.statusNote.trim()}`);
  }
  if (!isNarratorMode && destinations.indirect.length) {
    const field = preset.controlMode === "tools" ? "suggestMove.locationId" : "<move location=\"...\">";
    dynamicParts.push(
      `[Travel] Use the final destination ID in ${field}. Route hops are handled automatically.` +
      (presetUsedLocations ? "" : ` Additional reachable destinations: ${destinations.indirect.join(", ")}.`)
    );
  }

  // Active Scenario Mode directive (staged custom scene)
  if (activeScenario?.prompt?.trim()) {
    const isSoloNarrator = isNarratorMode && activeScenario.characterIds.length === 1;
    dynamicParts.push(
      [
        `[Active Scenario Mode${isNarratorMode ? " — Narrator / NPC-Only Scene" : ""}]`,
        `Current situation at ${location.name} (Day ${clock.day} · ${clock.formattedTime}): ${activeScenario.prompt.trim()}`,
        ...(isNarratorMode
          ? [
              `IMPORTANT: ${effectiveUserName} is NOT physically present in this scene. ${isSoloNarrator ? "You are alone here." : "Only the selected operators are here."} Never speak directly TO ${effectiveUserName} or act as if they are in the room — however, you MAY freely talk ABOUT ${effectiveUserName} in the third person, sharing your honest feelings, opinions, or personal memories involving ${effectiveUserName} when it fits the conversation. Treat any [NARRATOR] text as an external scene event rather than spoken dialogue.`,
            ]
          : []),
        `Stay anchored to what is happening right now and react naturally.`,
      ].join("\n")
    );
  }

  // Public-sector tone grounding (prevents lingering private/intimate tone bleed into everyday public decks)
  if (!isRemoteCall && !location.isPrivateRoom && location.id !== "doctor_quarters") {
    dynamicParts.push(
      `[Scene Setting] You are in a shared Rhodes Island sector (${location.name}) where others pass through. Keep your demeanor natural for a public space; do not carry over prior private/intimate tone into ordinary conversation unless ${effectiveUserName} steers it there.`
    );
  }

  // Always guarantee nearby NPC awareness even if a custom preset omitted {{nearbyNpcs}}
  const otherNearby = nearbyNpcs.filter((n) => n.characterId !== character.id);
  if (!isRemoteCall && !presetUsedNearbyVar && otherNearby.length > 0 && !isGroup) {
    dynamicParts.push(
      `[People Nearby in ${location.name}] Present in this same area right now: ${vars.nearbyNpcs}. You are aware they are here and can naturally notice, mention, or keep your voice down around them.`
    );
  }

  const ownPrivateRoom = allLocations?.find(
    (l) => l.isPrivateRoom && l.ownerCharacterId === character.id
  );

  // Private room invite awareness (face-to-face when not already in own room)
  if (!isRemoteCall && !isNarratorMode && ownPrivateRoom && location.id !== ownPrivateRoom.id) {
    dynamicParts.push(
      `[Private Quarters] Your own private room is ${ownPrivateRoom.name} (location id: ${ownPrivateRoom.id}). It is invite-only — ${effectiveUserName} can only go there if you choose to invite them via ${preset.controlMode === "tools" ? `suggestMove: { locationId: "${ownPrivateRoom.id}", reason: "..." }` : `<move location="${ownPrivateRoom.id}" reason="..." />`}. You do NOT have to invite or agree if your trust (${characterState.trust}%) or mood does not feel right for it.`
    );
  }

  // Player-initiated Move button suggestion (guides AI to reply naturally and emit <move>)
  if (!isNarratorMode && requestedMoveLocation && requestedMoveLocation.id !== location.id) {
    const moveSyntax =
      preset.controlMode === "tools"
        ? `suggestMove: { locationId: "${requestedMoveLocation.id}", reason: "brief in-character note" }`
        : `<move location="${requestedMoveLocation.id}" reason="brief in-character note" />`;
    if (requestedMoveLocation.isPrivateRoom && requestedMoveLocation.ownerCharacterId === character.id) {
      dynamicParts.push(
        `[Location Move Request — Your Private Quarters] ${effectiveUserName} is suggesting heading to your private room: ${requestedMoveLocation.name} (location id: ${requestedMoveLocation.id}). React naturally in-character. If you agree based on your current Trust (${characterState.trust}%), mood (${characterState.mood}), and personality, emit ${moveSyntax} so you can head there together. If you are not comfortable or prefer not to, decline naturally in-character and do NOT emit a move tag.`
      );
    } else if (!requestedMoveLocation.isPrivateRoom) {
      dynamicParts.push(
        `[Location Move Request] ${effectiveUserName} is suggesting moving together to ${requestedMoveLocation.name} (location id: ${requestedMoveLocation.id}). Respond naturally in-character to going there and include ${moveSyntax} at the end of your response so the relocation integrates smoothly with the conversation.`
      );
    }
  }

  // Long-distance mobile PRTS comms call rules
  if (isRemoteCall) {
    const charLocDesc = characterLocationName?.trim()
      ? characterLocationName.trim()
      : "another sector / off-duty";
    const charLocId = characterLocationId?.trim() || null;
    const isInOwnPrivateRoom = Boolean(
      ownPrivateRoom && charLocId === ownPrivateRoom.id
    );
    const callLines: string[] = [
      `[Long-Distance Comms Call Active]`,
      `You are speaking with ${effectiveUserName} over a LONG-DISTANCE mobile PRTS comms / phone call (handheld comms device / earpiece) — NOT face-to-face and NOT a physical hologram projector.`,
      `${effectiveUserName} is currently at ${location.name}. You (${character.name}) are at ${charLocDesc}${charLocId ? ` (location id: ${charLocId})` : ""}${isCharacterResting ? " (currently resting/off-shift)" : ""}.`,
      `PHYSICAL DISTANCE RULES: Do NOT describe any physical contact or in-person actions with ${effectiveUserName} (no touching, hugging, handing over items, standing right next to them, looking over their shoulder, pouring drinks, etc.), and do NOT describe hologram projectors or floating projections. Any *action* beats must stay strictly on your own end of the phone/comms call (e.g., holding your comms device, tapping your earpiece, leaning back, sighing into the mic, glancing at your phone screen).`,
      `MEETING UP — DIRECTION MATTERS (DO NOT CONFUSE THESE TWO):`,
      `1) YOU GOING TO ${effectiveUserName.toUpperCase()} (<come_over>): ONLY if ${effectiveUserName} asks YOU to come over to ${location.name} (and you genuinely agree in-character based on mood, morale ${characterState.energy}%, trust ${characterState.trust}%, time ${clock.formattedTime} ${clock.period}, and personality), emit ${preset.controlMode === "tools" ? 'agreeToComeOver: { reason: "..." } in deliver_vn_turn' : '<come_over reason="brief in-character note" /> at the very end of your response'}. NEVER emit this if ${effectiveUserName} offered to come meet YOU instead.`,
    ];
    if (charLocId && !isInOwnPrivateRoom) {
      callLines.push(
        `2) ${effectiveUserName.toUpperCase()} COMING TO MEET YOU (<move>): If ${effectiveUserName} asks to come meet YOU at ${charLocDesc} (or you invite them to come over to where you are right now) and you agree, emit ${preset.controlMode === "tools" ? `suggestMove: { locationId: "${charLocId}", reason: "..." }` : `<move location="${charLocId}" reason="brief in-character note" />`}. Do NOT use <move /> for unrelated sectors where you aren't located.`
      );
    }
    if (ownPrivateRoom) {
      callLines.push(
        `${charLocId && !isInOwnPrivateRoom ? "3)" : "2)"} PRIVATE ROOM INVITE (<move>): Your private room is ${ownPrivateRoom.name} (id: ${ownPrivateRoom.id}). If ${effectiveUserName} asks to visit your room (or you choose to invite them over to your room) and you agree, emit ${preset.controlMode === "tools" ? `suggestMove: { locationId: "${ownPrivateRoom.id}", reason: "..." }` : `<move location="${ownPrivateRoom.id}" reason="brief in-character note" />`}. You do NOT have to agree if your Trust (${characterState.trust}%) or mood does not warrant it.`
      );
    }
    if (priorMissedCallsTonight > 0) {
      callLines.push(
        `MISSED CALLS TONIGHT: Before you picked up, ${effectiveUserName} already tried calling you ${priorMissedCallsTonight} time(s) tonight without an answer. React naturally based on your Trust (${characterState.trust}%) and personality — if you aren't close, you may sound noticeably annoyed, groggy, or terse about being rung repeatedly late at night.`
      );
    }
    dynamicParts.push(callLines.join("\n"));
  }

  // Trigger-indexed NPC-to-NPC relationships (present in scene OR mentioned in recent chat)
  const triggeredRelationships = findTriggeredRelationships({
    speaker: character,
    allCharacters,
    nearbyNpcs,
    groupParticipants,
    recentHistory: history,
    playerMessage,
    isRemoteCall,
    runtimeRelationships: relationships,
  });
  if (triggeredRelationships.length > 0) {
    dynamicParts.push(
      formatTriggeredRelationshipsBlock(
        character.name,
        triggeredRelationships,
        preset.controlMode
      )
    );
  }

  // Inject speaker's recent unsummarized 1-on-1 history with the user when in a group/narrator thread
  if (personalUserHistory && personalUserHistory.length > 0) {
    dynamicParts.push(
      formatPersonalUserHistory(personalUserHistory, effectiveUserName)
    );
  }

  // Auto-inject recalled FTS5 memories right after chat_history if matches exist
  if (!presetUsedRecallVar && vars.recalledMemory) {
    dynamicParts.push(vars.recalledMemory);
  }

  // Inject group conversation instructions when 2+ NPCs are active
  if (isGroup && groupParticipants) {
    const others = groupParticipants
      .filter((p) => p.id !== character.id)
      .map((p) => {
        const st = groupStates?.get(p.id);
        return `- ${p.name} (id: ${p.id}): ${p.shortDescription || p.attributes.personality} (mood: ${st?.mood ?? p.defaultMood.mood})`;
      })
      .join("\n");
    dynamicParts.push(
      [
        isNarratorMode
          ? `[NPC-Only Scene Active — ${effectiveUserName} Is NOT Present]`
          : `[Group Conversation Active]`,
        `You are speaking ONLY as ${character.name}. Do NOT write dialogue for other characters.`,
        isNarratorMode
          ? `Other operators physically present in this scene with you (${effectiveUserName} is absent):`
          : `Other NPCs actively in this conversation with you and ${effectiveUserName}:`,
        others,
        isNarratorMode
          ? `Interact ONLY with the other operators listed above (discuss, agree, tease, comfort, or argue directly with them). Do NOT speak directly to ${effectiveUserName} (they are not here), though you may freely talk ABOUT ${effectiveUserName} in third person using your own personal memories and feelings. Do NOT emit <move> or <appointment>, and keep trust_delta="0" (use <rel> to update relationships with the other operators here).`
          : `Feel free to respond directly to what other NPCs say (agree, tease, discuss, or argue) as well as ${effectiveUserName}.`,
        `Each operator only knows their own personal history with ${effectiveUserName} unless someone shares it aloud here.`,
        "Use your relationships as guidance. You may trail off with a dash to let a listener interject. Never force an exit.",
        preset.controlMode === "tools"
          ? "Set nextSpeaker to another participant ID for a natural interjection, otherwise user. Optional beat.reaction: {character, face, fx} for a silent listener."
          : 'End with <next speaker="character_id" /> for a natural interjection, otherwise <next speaker="user" />. Inside a beat optionally add <reaction character="listener_id" face="happy" fx="nod" /> for a silent listener.',
        "Use only other participants for reactions, at most one per beat and two per response.",
      ].join("\n")
    );
  } else if (isNarratorMode) {
    dynamicParts.push(
      [
        `[Solo Narrator Scene Active — ${effectiveUserName} Is NOT Present]`,
        `You are alone in this scene as ${character.name}. React naturally through internal thoughts, actions, or muttering aloud to the narrator cues. You may think or reflect about ${effectiveUserName} based on your own memories, without speaking as if they are in the room.`,
        `Do NOT speak directly to ${effectiveUserName}, do NOT emit <move> or <appointment>, and keep trust_delta="0".`,
      ].join("\n")
    );
  }

  const dynamicTurnContext: ChatMessagePayload[] =
    dynamicParts.length > 0
      ? [{ role: "system", content: dynamicParts.join("\n\n") }]
      : [];

  // Filter to unsummarized history (after thread's lastSummarizedMsgId), capped by maxHistoryMessages
  const effectiveSummarizedId =
    typeof historySummarizedMsgId === "number"
      ? historySummarizedMsgId
      : memory.lastSummarizedMsgId;
  const unsummarized = history.filter(
    (entry) => entry.id > effectiveSummarizedId
  );
  const capped = unsummarized.slice(-Math.max(0, ctx.maxHistoryMessages));
  let trimmedHistoryCount = Math.max(0, unsummarized.length - capped.length);

  // Resolve delivery after preset expansion and before budgeting. Never trim it as history.
  const delivery = !isNarratorMode && observedDelivery(input.delivery, isRemoteCall);
  if (delivery) {
    const scope = input.deliveryFollowUp
      ? "Player delivery on the line that started this exchange (not the intervening NPC's delivery)"
      : "Current player delivery";
    const cue = `[${scope}] ${delivery}`;
    if (!input.deliveryFollowUp) currentPlayerMsg.content = cue + "\n" + currentPlayerMsg.content;
    postHistory.push({
      role: "system",
      content: [
        cue,
        "Use these observations for this utterance even if earlier mood, persona or examples differ. Preserve contrasts with the words.",
        "Respond naturally in character according to your relationship. Do not recite labels, assume hidden thoughts, invent player actions or copy the player's mood onto the speaker.",
        "Keep the requested language and output format. These cues expire after this exchange.",
      ].join("\n"),
    });
  }

  // Calculate fixed token overhead
  const fixedMessages = [
    ...preHistory,
    ...dynamicTurnContext,
    currentPlayerMsg,
    ...postHistory,
  ];
  const fixedTokens = fixedMessages.reduce(
    (sum, m) => sum + estimateMessageTokens(m),
    0
  );
  const responseReserve = Math.max(128, preset.sampler.max_tokens || 512);
  const availableForHistory = Math.max(
    0,
    ctx.maxContextTokens - fixedTokens - responseReserve
  );

  // Fit history from newest to oldest within token budget
  const fittedHistory: ChatMessagePayload[] = [];
  let historyTokens = 0;

  if (sawHistoryBlock && availableForHistory > 0) {
    for (let i = capped.length - 1; i >= 0; i--) {
      const formatted = formatHistoryEntry(
        capped[i]!,
        character.id,
        allCharacters,
        isGroup,
        isRemoteCall || isNarratorMode
      );
      const cost = estimateMessageTokens(formatted);
      if (historyTokens + cost > availableForHistory) {
        trimmedHistoryCount += i + 1;
        break;
      }
      fittedHistory.unshift(formatted);
      historyTokens += cost;
    }
  } else if (!sawHistoryBlock) {
    trimmedHistoryCount = unsummarized.length;
  } else {
    trimmedHistoryCount += capped.length;
  }

  // Insert Position 4 (At Depth) lorebook entries into fittedHistory
  const historyWithDepthLore = [...fittedHistory];
  if (!presetUsedLoreVar && atDepthLore.length > 0) {
    for (const item of atDepthLore) {
      const depth = Math.max(0, Math.floor(item.entry.depth ?? 2));
      const insertAt = Math.max(0, historyWithDepthLore.length - depth);
      historyWithDepthLore.splice(insertAt, 0, {
        role: "system",
        content: `[World Info] ${item.entry.content.trim()}`,
      });
    }
  }

  const messages: ChatMessagePayload[] = [
    ...preHistory,
    ...historyWithDepthLore,
    ...dynamicTurnContext,
    currentPlayerMsg,
    ...postHistory,
  ];

  return {
    messages,
    estimatedTokens: fixedTokens + historyTokens,
    trimmedHistoryCount,
  };
}

export function buildSummarizeMessages(
  characterName: string,
  existingSummary: string,
  entriesToSummarize: readonly ChatHistoryEntry[],
  participantNames?: readonly string[]
): ChatMessagePayload[] {
  const transcript = entriesToSummarize
    .map((e) => {
      const who =
        e.role === "user"
          ? "Doctor"
          : e.speakerCharacterId ?? characterName;
      const cue = e.role === "user" && observedDelivery(e.delivery, false, true);
      const past = cue ? ` [delivery at that moment only: ${cue}]` : "";
      return `[Day ${e.day} ${e.formattedTime} @ ${e.locationId}] ${who}${past}: ${stripMindTag(e.rawText)}`;
    })
    .join("\n");

  const peopleNote =
    participantNames && participantNames.length > 0
      ? `Participants involved: ${participantNames.join(", ")}.`
      : "";

  return [
    {
      role: "system",
      content: `You maintain ${characterName}'s personal memory journal aboard Rhodes Island. Consolidate what happened into concise bullet points written from ${characterName}'s perspective: preserve when and where (Day/Time/Sector), who was involved, what mattered emotionally to ${characterName}, any promises/orders/plans made, unresolved questions or lingering friction, and meaningful Trust shifts. Keep any private or intimate moments to one brief, neutral phrase so everyday scenes stay balanced. Under 220 words.`,
    },
    {
      role: "user",
      content: [
        peopleNote,
        existingSummary.trim()
          ? `Existing Personal Memory:\n${existingSummary.trim()}\n`
          : "",
        `New Excerpt to Fold In:\n${transcript}\n`,
        `Return ${characterName}'s updated consolidated Personal Memory:`,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}
