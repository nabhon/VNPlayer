import { Hono } from "hono";
import type { ChatTurnResult, OpenConversationResult } from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn } from "../engine/parser.ts";
import { getElapsedMinutes } from "../engine/clock.ts";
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
      allLocations: data.locations,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      allCharacters: data.characters,
      history,
      memory,
      playerMessage: body.message.trim(),
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
    });

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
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
          characterState.currentFace,
          data.locations,
          scene.location.id
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id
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
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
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

  // Time-gap aware opening vs resume when entering VN Interact Mode
  chat.post("/open", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      gapThresholdMinutes?: number;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === body.characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${body.characterId}"` }, 404);
    }

    const threshold =
      typeof body.gapThresholdMinutes === "number"
        ? Math.max(1, body.gapThresholdMinutes)
        : 90;

    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const history = worldState.getChatHistory(character.id);

    const elapsedMinutes = getElapsedMinutes(
      characterState.lastInteractedDay,
      characterState.lastInteractedMinute,
      scene.clock
    );

    const lastAssistant = [...history]
      .reverse()
      .find((entry) => entry.role === "assistant" && entry.beats && entry.beats.length > 0);

    // Recent conversation: resume seamlessly from the last beat
    if (
      elapsedMinutes !== null &&
      elapsedMinutes < threshold &&
      lastAssistant?.beats
    ) {
      const res: OpenConversationResult = {
        mode: "resume",
        elapsedMinutes,
        characterId: character.id,
        beats: lastAssistant.beats,
        characterState: { ...characterState, currentBase: effectiveBase },
        clock: scene.clock,
      };
      return c.json(res);
    }

    // First meeting OR >= threshold minutes passed: generate fresh opening greeting
    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const memory = worldState.getMemory(character.id);
    const gapText =
      elapsedMinutes === null
        ? "This is the first time you are talking today."
        : `About ${Math.round(elapsedMinutes / 60 * 10) / 10} hours (${elapsedMinutes} minutes) have passed since you last spoke.`;

    const openingPrompt = `[SCENE_OPENING] The player just walked up to talk to you at ${scene.location.name} (${scene.clock.formattedTime}, ${scene.clock.period}). ${gapText} Greet them naturally in character in 1-2 short beats.`;

    const builtPrompt = buildPromptMessages({
      preset,
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      allCharacters: data.characters,
      history,
      memory,
      playerMessage: openingPrompt,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
    });

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      playerMessage: openingPrompt,
      history,
      preset,
      messages: builtPrompt.messages,
    });

    const maxBeats = Math.min(2, preset.maxBeats || 3);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id
        );

    const { characterState: updatedState, clock } = worldState.recordOpeningTurn(
      character,
      scene.location.id,
      providerOutput.rawText,
      parsed
    );

    const result: OpenConversationResult = {
      mode: "opening",
      elapsedMinutes,
      characterId: character.id,
      beats: parsed.beats,
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(character),
      },
      clock,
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

  // Regenerate last assistant response without duplicating history or advancing clock
  chat.post("/regenerate", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === body.characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${body.characterId}"` }, 404);
    }

    const history = worldState.getChatHistory(character.id);
    if (history.length === 0) {
      return c.json({ error: "No previous turn to regenerate" }, 400);
    }

    const last = history[history.length - 1]!;
    const trimmedHistory =
      last.role === "assistant" ? history.slice(0, -1) : history;
    const lastUser = [...trimmedHistory]
      .reverse()
      .find((entry) => entry.role === "user");

    const promptText = lastUser
      ? lastUser.rawText
      : `[SCENE_OPENING] Greet the player naturally in character.`;
    const historyBeforePrompt = lastUser
      ? trimmedHistory.filter((e) => e.id < lastUser.id)
      : trimmedHistory;

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const memory = worldState.getMemory(character.id);

    const builtPrompt = buildPromptMessages({
      preset,
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      allCharacters: data.characters,
      history: historyBeforePrompt,
      memory,
      playerMessage: promptText,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
    });

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      playerMessage: promptText,
      history: historyBeforePrompt,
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
          characterState.currentFace,
          data.locations,
          scene.location.id
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id
        );

    const { characterState: updatedState, clock } =
      worldState.replaceLastAssistantTurn(
        character,
        scene.location.id,
        providerOutput.rawText,
        parsed
      );

    const result: ChatTurnResult = {
      characterId: character.id,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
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

  chat.delete("/last/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    const deletedCount = worldState.deleteLastExchange(characterId);
    const history = worldState.getChatHistory(characterId);
    return c.json({ deletedCount, history });
  });

  return chat;
}
