import type {
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatMessagePayload,
  ContextSettings,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
  PresentNpc,
  WorldClock,
} from "@vnplayer/shared";

export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = {
  maxContextTokens: 8192,
  maxHistoryMessages: 24,
  autoSummarize: false,
  summarizeThreshold: 20,
  keepRecentMessages: 10,
};

export interface BuildPromptInput {
  preset: PresetConfig;
  character: LoadedCharacter;
  characterState: CharacterRuntimeState;
  location: LoadedLocation;
  clock: WorldClock;
  nearbyNpcs: readonly PresentNpc[];
  history: readonly ChatHistoryEntry[];
  memory: CharacterMemory;
  playerMessage: string;
  playerName?: string;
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

function formatHistoryEntry(entry: ChatHistoryEntry): ChatMessagePayload {
  const stamp = `[Day ${entry.day} · ${entry.formattedTime} · ${entry.locationId}]`;
  if (entry.role === "user") {
    return {
      role: "user",
      content: `${stamp} ${entry.rawText}`,
    };
  }
  return {
    role: "assistant",
    content: entry.rawText,
  };
}

export function buildPromptMessages(input: BuildPromptInput): BuiltPrompt {
  const {
    preset,
    character,
    characterState,
    location,
    clock,
    nearbyNpcs,
    history,
    memory,
    playerMessage,
    playerName = "Player",
  } = input;

  const ctx: ContextSettings = {
    ...DEFAULT_CONTEXT_SETTINGS,
    ...(preset.context ?? {}),
  };

  const otherNpcs = nearbyNpcs
    .filter((n) => n.characterId !== character.id)
    .map((n) => n.name);

  const vars: Record<string, string> = {
    char: character.name,
    user: playerName,
    day: String(clock.day),
    weekday: clock.weekday,
    time: clock.formattedTime,
    period: clock.period,
    locationName: location.name,
    locationDescription: location.description,
    nearbyNpcs: otherNpcs.length > 0 ? otherNpcs.join(", ") : "None",
    gender: character.attributes.gender,
    species: character.attributes.species,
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
    affection: String(characterState.affection),
    statusNote: characterState.statusNote || "None",
    baseLabels: formatBaseLabels(character),
    maxBeats: String(preset.maxBeats || 3),
    memorySummary: memory.summary.trim()
      ? `[Memory of Earlier Events]\n${memory.summary.trim()}`
      : "",
  };

  const currentPlayerMsg: ChatMessagePayload = {
    role: "user",
    content: `[Day ${clock.day} · ${clock.formattedTime} · ${location.id}] ${playerMessage}`,
  };

  // Partition enabled blocks into pre-history and post-history
  const preHistory: ChatMessagePayload[] = [];
  const postHistory: ChatMessagePayload[] = [];
  let sawHistoryBlock = false;

  for (const block of preset.blocks) {
    if (!block.enabled) continue;
    if (block.role === "history") {
      sawHistoryBlock = true;
      continue;
    }

    const rendered = resolveTemplate(block.content, vars).trim();
    if (!rendered) continue;

    const msg: ChatMessagePayload = {
      role: block.role,
      content: rendered,
    };
    if (!sawHistoryBlock) {
      preHistory.push(msg);
    } else {
      postHistory.push(msg);
    }
  }

  // Filter to unsummarized history (after lastSummarizedMsgId), capped by maxHistoryMessages
  const unsummarized = history.filter(
    (entry) => entry.id > memory.lastSummarizedMsgId
  );
  const capped = unsummarized.slice(-Math.max(0, ctx.maxHistoryMessages));
  let trimmedHistoryCount = Math.max(0, unsummarized.length - capped.length);

  // Calculate fixed token overhead
  const fixedMessages = [...preHistory, currentPlayerMsg, ...postHistory];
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
      const formatted = formatHistoryEntry(capped[i]!);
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

  const messages: ChatMessagePayload[] = [
    ...preHistory,
    ...fittedHistory,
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
  entriesToSummarize: readonly ChatHistoryEntry[]
): ChatMessagePayload[] {
  const transcript = entriesToSummarize
    .map((e) => {
      const who = e.role === "user" ? "Player" : characterName;
      return `[Day ${e.day} ${e.formattedTime} @ ${e.locationId}] ${who}: ${e.rawText}`;
    })
    .join("\n");

  return [
    {
      role: "system",
      content:
        "You summarize Visual Novel roleplay logs into a concise, factual timeline memory. Preserve key events, promises, mood/relationship shifts, and day/location markers. Keep it under 200 words in plain bullet points.",
    },
    {
      role: "user",
      content: [
        existingSummary.trim()
          ? `Existing Memory Summary:\n${existingSummary.trim()}\n`
          : "",
        `New Conversation Excerpt to Fold In:\n${transcript}\n`,
        "Return the updated consolidated Timeline Memory Summary:",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}
