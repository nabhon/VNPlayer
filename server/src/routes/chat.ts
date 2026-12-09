import { Hono } from "hono";
import type { ChatTurnResult } from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn } from "../engine/parser.ts";
import {
  buildPromptMessages,
  buildSummarizeMessages,
  DEFAULT_CONTEXT_SETTINGS,
} from "../engine/prompt.ts";
import type { WorldStateManager } from "../engine/worldState.ts";
import type { ConfigManager } from "../engine/configManager.ts";

export function createChatRoutes(
  dataRoot: string,
  worldState: WorldStateManager,
  configManager: ConfigManager
) {
  const chat = new Hono();

  chat.get("/history/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${characterId}"` }, 404);
    }

    const characterState = worldState.getCharacterState(character);
    const history = worldState.getChatHistory(character.id);
    const effectiveBase = worldState.getEffectiveBase(character);
    const memory = worldState.getMemory(character.id);

    return c.json({
      character,
      characterState: {
        ...characterState,
        currentBase: effectiveBase,
      },
      history,
      memory,
    });
  });

  chat.get("/memory/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    return c.json({ memory: worldState.getMemory(characterId) });
  });

  chat.put("/memory/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    const body = (await c.req.json().catch(() => null)) as {
      summary?: string;
      lastSummarizedMsgId?: number;
    } | null;

    if (!body || typeof body.summary !== "string") {
      return c.json({ error: "Missing summary string" }, 400);
    }

    const memory = worldState.setMemory(
      characterId,
      body.summary,
      body.lastSummarizedMsgId
    );
    return c.json({ memory });
  });

  chat.post("/summarize/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${characterId}"` }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      keepRecent?: number;
    } | null;

    const preset = await configManager.getActivePreset();
    const ctxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    const keepRecent =
      typeof body?.keepRecent === "number"
        ? Math.max(0, Math.floor(body.keepRecent))
        : ctxSettings.keepRecentMessages;

    const memory = worldState.getMemory(character.id);
    const history = worldState.getChatHistory(character.id);
    const unsummarized = history.filter(
      (entry) => entry.id > memory.lastSummarizedMsgId
    );

    const toSummarize =
      keepRecent > 0 ? unsummarized.slice(0, -keepRecent) : unsummarized;

    if (toSummarize.length === 0) {
      return c.json({
        memory,
        summarizedCount: 0,
        message: "Not enough older messages to summarize yet.",
      });
    }

    const provider = configManager.getActiveProvider();
    const sumMessages = buildSummarizeMessages(
      character.name,
      memory.summary,
      toSummarize
    );
    const newSummary = await provider.summarize(sumMessages, 320);
    const lastId = toSummarize[toSummarize.length - 1]!.id;
    const updated = worldState.setMemory(character.id, newSummary, lastId);

    return c.json({
      memory: updated,
      summarizedCount: toSummarize.length,
    });
  });

  chat.post("/turn", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      message?: string;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    if (!body?.message || typeof body.message !== "string" || !body.message.trim()) {
      return c.json({ error: "Message cannot be empty" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === body.characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${body.characterId}"` }, 404);
    }

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const history = worldState.getChatHistory(character.id);
    let memory = worldState.getMemory(character.id);

    // Optional Auto-Summarize when unsummarized history passes threshold
    const ctxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    if (ctxSettings.autoSummarize) {
      const unsummarized = history.filter(
        (entry) => entry.id > memory.lastSummarizedMsgId
      );
      if (unsummarized.length >= ctxSettings.summarizeThreshold) {
        const toSummarize = unsummarized.slice(
          0,
          Math.max(1, unsummarized.length - ctxSettings.keepRecentMessages)
        );
        if (toSummarize.length > 0) {
          try {
            const sumMessages = buildSummarizeMessages(
              character.name,
              memory.summary,
              toSummarize
            );
            const newSummary = await provider.summarize(sumMessages, 320);
            const lastId = toSummarize[toSummarize.length - 1]!.id;
            memory = worldState.setMemory(character.id, newSummary, lastId);
          } catch {
            // Do not block the player's turn if auto-summarize fails
          }
        }
      }
    }

    const builtPrompt = buildPromptMessages({
      preset,
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      history,
      memory,
      playerMessage: body.message.trim(),
      playerName: worldState.getPlayerName(),
    });

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      clock: scene.clock,
      playerMessage: body.message.trim(),
      history,
      preset,
      messages: builtPrompt.messages,
    });

    const maxBeats = preset.maxBeats || 3;
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace
        );

    const { characterState: updatedState, clock } = worldState.recordChatTurn(
      character,
      scene.location.id,
      body.message.trim(),
      providerOutput.rawText,
      parsed,
      5
    );

    const result: ChatTurnResult = {
      characterId: character.id,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(character),
      },
      clock,
      rawOutput: providerOutput.rawText,
      debug: {
        messages: builtPrompt.messages,
        rawOutput: providerOutput.rawText,
        estimatedTokens: builtPrompt.estimatedTokens,
        trimmedHistoryCount: builtPrompt.trimmedHistoryCount,
        providerKind: provider.kind,
        model: provider.model,
      },
    };

    return c.json(result);
  });

  return chat;
}
