import type {
  CharacterMemory,
  ChatHistoryEntry,
  ContextSettings,
  LoadedCharacter,
  MemoryEntry,
} from "@vnplayer/shared";
import { buildSummarizeMessages, DEFAULT_CONTEXT_SETTINGS } from "./prompt.ts";
import type { WorldStateManager } from "./worldState.ts";
import type { LLMProvider } from "../providers/types.ts";

export interface SummarizeBatchInput {
  worldState: WorldStateManager;
  provider: LLMProvider;
  character: LoadedCharacter;
  entriesToSummarize: readonly ChatHistoryEntry[];
  participantNames?: readonly string[];
  threadKey?: string;
}

export interface SummarizeBatchResult {
  memory: CharacterMemory;
  createdEntry: MemoryEntry;
  summarizedCount: number;
}

/**
 * Summarizes a batch of older messages for `character`, appends a permanent
 * indexed FTS5 memory entry, and updates the character's consolidated rolling summary.
 */
export async function summarizeBatchForCharacter(
  input: SummarizeBatchInput
): Promise<SummarizeBatchResult> {
  const {
    worldState,
    provider,
    character,
    entriesToSummarize,
    participantNames,
    threadKey,
  } = input;

  const existingMemory = worldState.getMemory(character.id);
  const sumMessages = buildSummarizeMessages(
    character.name,
    existingMemory.summary,
    entriesToSummarize,
    participantNames
  );
  const updatedSummary = (await provider.summarize(sumMessages, 320)).trim();

  const lastMsg = entriesToSummarize[entriesToSummarize.length - 1]!;
  const participantsLabel =
    participantNames && participantNames.length > 0
      ? participantNames.join(", ")
      : `${worldState.getPlayerName()}, ${character.name}`;

  // Store a dedicated indexed FTS5 entry capturing this batch
  const entrySnippet = updatedSummary
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-3)
    .join(" ");

  const createdEntry = worldState.addMemoryEntry({
    characterId: character.id,
    day: lastMsg.day,
    locationId: lastMsg.locationId,
    participants: participantsLabel,
    content: entrySnippet || updatedSummary,
  });

  const isSeparateThread = Boolean(threadKey && threadKey !== character.id);
  const updatedMemory = isSeparateThread
    ? worldState.setMemory(character.id, updatedSummary)
    : worldState.setMemory(character.id, updatedSummary, lastMsg.id);
  if (isSeparateThread && threadKey) {
    worldState.setThreadSummarizedMsgId(character.id, threadKey, lastMsg.id);
  }

  return {
    memory: updatedMemory,
    createdEntry,
    summarizedCount: entriesToSummarize.length,
  };
}

/**
 * Checks if unsummarized history for `character` reached `summarizeThreshold`
 * and automatically rolls older messages into SQLite memory + FTS5 index.
 */
export async function maybeAutoSummarizeCharacter(params: {
  worldState: WorldStateManager;
  provider: LLMProvider;
  character: LoadedCharacter;
  history: readonly ChatHistoryEntry[];
  contextSettings?: Partial<ContextSettings>;
  participantNames?: readonly string[];
  threadKey?: string;
}): Promise<CharacterMemory> {
  const {
    worldState,
    provider,
    character,
    history,
    contextSettings,
    participantNames,
    threadKey,
  } = params;

  const ctx: ContextSettings = {
    ...DEFAULT_CONTEXT_SETTINGS,
    ...(contextSettings ?? {}),
  };

  const memory = worldState.getMemory(character.id);
  if (!ctx.autoSummarize) return memory;

  const lastSummarizedId = worldState.getThreadSummarizedMsgId(
    character.id,
    threadKey
  );
  const unsummarized = history.filter((entry) => entry.id > lastSummarizedId);
  if (unsummarized.length < ctx.summarizeThreshold) {
    return memory;
  }

  const keepCount = Math.max(0, Math.min(unsummarized.length - 1, ctx.keepRecentMessages));
  const toSummarize =
    keepCount > 0 ? unsummarized.slice(0, -keepCount) : unsummarized;

  if (toSummarize.length === 0) return memory;

  try {
    const res = await summarizeBatchForCharacter({
      worldState,
      provider,
      character,
      entriesToSummarize: toSummarize,
      participantNames,
      threadKey,
    });
    return res.memory;
  } catch {
    // Never block the player's turn if auto-summarization fails
    return memory;
  }
}
