import { Hono } from "hono";
import type {
  CharacterRuntimeState,
  ChatTurnResult,
  GroupSpeakerTurn,
  GroupTurnResult,
  OpenConversationResult,
} from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn } from "../engine/parser.ts";
import { getElapsedMinutes } from "../engine/clock.ts";
import { makeGroupKey, pickNextGroupSpeaker } from "../engine/groupTurn.ts";
import {
  buildPromptMessages,
  DEFAULT_CONTEXT_SETTINGS,
} from "../engine/prompt.ts";
import {
  maybeAutoSummarizeCharacter,
  summarizeBatchForCharacter,
} from "../engine/summarizer.ts";
import { evaluateLorebooks } from "../engine/lorebook.ts";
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
    const memory = worldState.getMemory(characterId);
    const entries = worldState.listMemoryEntries(characterId);
    const history = worldState.getChatHistory(characterId);
    const unsummarizedCount = history.filter(
      (e) => e.id > memory.lastSummarizedMsgId
    ).length;
    const preset = await configManager.getActivePreset();
    const ctx = { ...DEFAULT_CONTEXT_SETTINGS, ...(preset.context ?? {}) };
    return c.json({
      memory,
      entries,
      unsummarizedCount,
      summarizeThreshold: ctx.summarizeThreshold,
    });
  });

  chat.get("/memory/:characterId/entries", (c) => {
    const characterId = c.req.param("characterId");
    const query = (c.req.query("q") ?? "").trim();
    const entries = query
      ? worldState.searchMemories(characterId, query, 10)
      : worldState.listMemoryEntries(characterId);
    return c.json({ entries, query });
  });

  chat.delete("/memory/entry/:entryId", (c) => {
    const entryId = Number(c.req.param("entryId"));
    if (Number.isNaN(entryId)) {
      return c.json({ error: "Invalid entryId" }, 400);
    }
    const deleted = worldState.deleteMemoryEntry(entryId);
    return c.json({ ok: deleted });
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
    const res = await summarizeBatchForCharacter({
      worldState,
      provider,
      character,
      entriesToSummarize: toSummarize,
    });

    return c.json({
      memory: res.memory,
      createdEntry: res.createdEntry,
      summarizedCount: res.summarizedCount,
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

    // Auto-Summarize when unsummarized history reaches threshold
    const ctxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    memory = await maybeAutoSummarizeCharacter({
      worldState,
      provider,
      character,
      history,
      contextSettings: ctxSettings,
    });

    // Lightweight SQLite FTS5 keyword recall (zero token bloat when nothing matches)
    const recalledMemories =
      ctxSettings.enableMemoryRecall !== false
        ? worldState.searchMemories(
            character.id,
            body.message.trim(),
            ctxSettings.maxRecalledMemories ?? 3
          )
        : [];

    const triggeredLore = evaluateLorebooks({
      lorebooks: data.lorebooks,
      playerMessage: body.message.trim(),
      history,
      locationName: scene.location.name,
      locationDescription: scene.location.description,
      characterNames: [character.name],
    });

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
      recalledMemories,
      triggeredLore,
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

  // ---- Group Conversations (Multi-NPC & NPC <-> NPC Exchanges) ----

  chat.get("/group/history", async (c) => {
    const rawIds = (c.req.query("participants") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawIds.length === 0) {
      return c.json({ error: "Missing participants query parameter" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const participants = rawIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length === 0) {
      return c.json({ error: "No valid participants found" }, 404);
    }

    const groupKey = makeGroupKey(participants.map((p) => p.id));
    const history = worldState.getGroupChatHistory(groupKey);
    const characterStates: Record<string, CharacterRuntimeState> = {};
    for (const p of participants) {
      const st = worldState.getCharacterState(p);
      characterStates[p.id] = {
        ...st,
        currentBase: worldState.getEffectiveBase(p),
      };
    }

    return c.json({ groupKey, history, characterStates });
  });

  chat.post("/group/turn", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      participantIds?: string[];
      message?: string;
      targetSpeakerId?: string;
      lastSpeakerId?: string;
      autoChain?: number;
    } | null;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < 2) {
      return c.json({ error: "Group turn requires at least 2 participantIds" }, 400);
    }
    if (!body?.message || typeof body.message !== "string" || !body.message.trim()) {
      return c.json({ error: "Message cannot be empty" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const participants = body.participantIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length < 2) {
      return c.json({ error: "At least 2 valid characters are required" }, 404);
    }

    const groupKey = makeGroupKey(participants.map((p) => p.id));
    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const maxBeats = preset.maxBeats || 3;
    const groupSettings = configManager.getGroupChatSettings();
    const hasExplicitChain = typeof body.autoChain === "number";
    const maxFollowUps = hasExplicitChain
      ? Math.max(0, Math.min(4, Math.floor(body.autoChain!)))
      : groupSettings.mode === "manual"
        ? 0
        : groupSettings.maxFollowUps;

    async function runSpeakerStep(
      speaker: (typeof participants)[number],
      promptText: string,
      playerMessageToStore: string | null,
      minutesToAdvance: number
    ) {
      const speakerState = worldState.getCharacterState(speaker);
      const effectiveBase = worldState.getEffectiveBase(speaker);
      const history = worldState.getGroupChatHistory(groupKey);
      const ctxSettings = {
        ...DEFAULT_CONTEXT_SETTINGS,
        ...(preset.context ?? {}),
      };
      const participantNames = [
        worldState.getPlayerName(),
        ...participants.map((p) => p.name),
      ];
      const memory = await maybeAutoSummarizeCharacter({
        worldState,
        provider,
        character: speaker,
        history,
        contextSettings: ctxSettings,
        participantNames,
      });
      const recalledMemories =
        ctxSettings.enableMemoryRecall !== false
          ? worldState.searchMemories(
              speaker.id,
              promptText,
              ctxSettings.maxRecalledMemories ?? 3
            )
          : [];

      const triggeredLore = evaluateLorebooks({
        lorebooks: data.lorebooks,
        playerMessage: promptText,
        history,
        locationName: scene.location.name,
        locationDescription: scene.location.description,
        characterNames: participants.map((p) => p.name),
      });

      const groupStates = new Map<string, CharacterRuntimeState>();
      for (const p of participants) {
        groupStates.set(p.id, worldState.getCharacterState(p));
      }

      const builtPrompt = buildPromptMessages({
        preset,
        character: speaker,
        characterState: { ...speakerState, currentBase: effectiveBase },
        location: scene.location,
        allLocations: data.locations,
        clock: worldState.getClock(),
        nearbyNpcs: scene.presentNpcs,
        allCharacters: data.characters,
        groupParticipants: participants,
        groupStates,
        history,
        memory,
        recalledMemories,
        triggeredLore,
        playerMessage: promptText,
        playerName: worldState.getPlayerName(),
        userPersona: configManager.getUserPersona(),
      });

      const providerOutput = await provider.generateTurn({
        character: speaker,
        characterState: { ...speakerState, currentBase: effectiveBase },
        location: scene.location,
        allLocations: data.locations,
        clock: worldState.getClock(),
        playerMessage: promptText,
        history,
        preset,
        messages: builtPrompt.messages,
      });

      const parsed = providerOutput.toolArgs
        ? parseToolTurn(
            providerOutput.toolArgs,
            speaker,
            effectiveBase,
            maxBeats,
            speakerState.currentFace,
            data.locations,
            scene.location.id
          )
        : parseTagTurn(
            providerOutput.rawText,
            speaker,
            effectiveBase,
            maxBeats,
            speakerState.currentFace,
            data.locations,
            scene.location.id
          );

      const { characterState: updatedState, clock } = worldState.recordGroupTurn(
        groupKey,
        speaker,
        scene.location.id,
        playerMessageToStore,
        providerOutput.rawText,
        parsed,
        minutesToAdvance
      );

      const turnItem: GroupSpeakerTurn = {
        speakerCharacterId: speaker.id,
        speakerName: speaker.name,
        beats: parsed.beats,
        ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
        ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
        characterState: {
          ...updatedState,
          currentBase: worldState.getEffectiveBase(speaker),
        },
        rawOutput: providerOutput.rawText,
      };

      return {
        turnItem,
        parsed,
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
    }

    // Step 1: First NPC responds to the player
    const firstSpeaker = pickNextGroupSpeaker(
      participants,
      body.lastSpeakerId,
      body.message.trim(),
      body.targetSpeakerId
    );
    const first = await runSpeakerStep(
      firstSpeaker,
      body.message.trim(),
      body.message.trim(),
      5
    );

    const turns: GroupSpeakerTurn[] = [first.turnItem];
    let latestClock = first.clock;
    let latestDebug = first.debug;
    let prevSpeaker = firstSpeaker;
    let prevParsed = first.parsed;

    // Step 2: Natural / Lively / Explicit NPC <-> NPC follow-ups
    for (let step = 0; step < maxFollowUps; step++) {
      if (prevParsed.nextSpeaker === "user" || prevParsed.nextSpeaker === "player") {
        break;
      }

      const otherCandidates = participants.filter(
        (p) => p.id !== prevSpeaker.id
      );
      if (otherCandidates.length === 0) break;

      const prevDialogueText = prevParsed.beats
        .map((b) => b.dialogue ?? "")
        .join(" ");

      const explicitNextChar = prevParsed.nextSpeaker
        ? otherCandidates.find(
            (p) =>
              p.id.toLowerCase() === prevParsed.nextSpeaker ||
              p.name.toLowerCase() === prevParsed.nextSpeaker
          )
        : undefined;

      // Check if previous NPC directly addressed another NPC by name/first name
      const mentionedChar = !explicitNextChar
        ? otherCandidates.find((p) => {
            const first = p.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
            const lowerDlg = prevDialogueText.toLowerCase();
            return (
              lowerDlg.includes(p.name.toLowerCase()) ||
              (first.length >= 2 &&
                new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
                  lowerDlg
                ))
            );
          })
        : undefined;

      // In "natural" mode (without explicit autoChain), stop unless AI passed the mic or named another NPC
      const forceStep =
        hasExplicitChain || (groupSettings.mode === "lively" && step === 0);
      if (!forceStep && !explicitNextChar && !mentionedChar) {
        break;
      }

      const nextSpeaker =
        explicitNextChar ??
        mentionedChar ??
        pickNextGroupSpeaker(otherCandidates, prevSpeaker.id, prevDialogueText);

      const isFinalStep = step === maxFollowUps - 1;
      const exchangePrompt = `[NPC_EXCHANGE] Respond naturally as ${nextSpeaker.name} directly to what ${prevSpeaker.name} just said (discuss, agree, tease, or argue with them, and feel free to involve ${worldState.getPlayerName()}).${isFinalStep ? ` Wrap up your thought and end with <next speaker="user" /> so ${worldState.getPlayerName()} can jump back in.` : ""}`;

      const followUp = await runSpeakerStep(nextSpeaker, exchangePrompt, null, 1);
      turns.push(followUp.turnItem);
      latestClock = followUp.clock;
      latestDebug = followUp.debug;
      prevSpeaker = nextSpeaker;
      prevParsed = followUp.parsed;
    }

    const lastTurn = turns[turns.length - 1]!;
    const result: GroupTurnResult = {
      groupKey,
      speakerCharacterId: first.turnItem.speakerCharacterId,
      speakerName: first.turnItem.speakerName,
      participantIds: participants.map((p) => p.id),
      beats: first.turnItem.beats,
      turns,
      ...(lastTurn.moodUpdate ? { moodUpdate: lastTurn.moodUpdate } : {}),
      ...(lastTurn.moveSuggestion ? { moveSuggestion: lastTurn.moveSuggestion } : {}),
      characterState: first.turnItem.characterState,
      clock: latestClock,
      rawOutput: lastTurn.rawOutput,
      debug: latestDebug,
    };

    return c.json(result);
  });

  // NPC <-> NPC exchange in group chat (discuss, banter, or argue without player input)
  chat.post("/group/continue", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      participantIds?: string[];
      lastSpeakerId?: string;
      targetSpeakerId?: string;
    } | null;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < 2) {
      return c.json({ error: "Group continue requires at least 2 participantIds" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const participants = body.participantIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length < 2) {
      return c.json({ error: "At least 2 valid characters are required" }, 404);
    }

    const groupKey = makeGroupKey(participants.map((p) => p.id));
    const history = worldState.getGroupChatHistory(groupKey);
    const lastAssistant = [...history]
      .reverse()
      .find((e) => e.role === "assistant");
    const lastSpeakerId =
      body.lastSpeakerId ??
      lastAssistant?.speakerCharacterId ??
      lastAssistant?.characterId ??
      null;

    const speaker = pickNextGroupSpeaker(
      participants,
      lastSpeakerId,
      undefined,
      body.targetSpeakerId
    );
    const lastSpeakerName =
      participants.find((p) => p.id === lastSpeakerId)?.name ?? "the other person";

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const speakerState = worldState.getCharacterState(speaker);
    const effectiveBase = worldState.getEffectiveBase(speaker);
    const memory = worldState.getMemory(speaker.id);

    const groupStates = new Map<string, CharacterRuntimeState>();
    for (const p of participants) {
      groupStates.set(p.id, worldState.getCharacterState(p));
    }

    const exchangePrompt = `[NPC_EXCHANGE] Respond naturally as ${speaker.name} directly to what ${lastSpeakerName} just said (discuss, tease, agree, or disagree with them, and optionally include ${worldState.getPlayerName()}). Do not write dialogue for other characters.`;

    const builtPrompt = buildPromptMessages({
      preset,
      character: speaker,
      characterState: { ...speakerState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      allCharacters: data.characters,
      groupParticipants: participants,
      groupStates,
      history,
      memory,
      playerMessage: exchangePrompt,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
    });

    const providerOutput = await provider.generateTurn({
      character: speaker,
      characterState: { ...speakerState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      playerMessage: exchangePrompt,
      history,
      preset,
      messages: builtPrompt.messages,
    });

    const maxBeats = preset.maxBeats || 3;
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id
        )
      : parseTagTurn(
          providerOutput.rawText,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id
        );

    const { characterState: updatedState, clock } = worldState.recordGroupTurn(
      groupKey,
      speaker,
      scene.location.id,
      null, // no user message appended
      providerOutput.rawText,
      parsed,
      2
    );

    const singleTurn: GroupSpeakerTurn = {
      speakerCharacterId: speaker.id,
      speakerName: speaker.name,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(speaker),
      },
      rawOutput: providerOutput.rawText,
    };

    const result: GroupTurnResult = {
      groupKey,
      speakerCharacterId: speaker.id,
      speakerName: speaker.name,
      participantIds: participants.map((p) => p.id),
      beats: parsed.beats,
      turns: [singleTurn],
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      characterState: singleTurn.characterState,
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

  chat.post("/group/regenerate", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      participantIds?: string[];
      speakerCharacterId?: string;
    } | null;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < 2) {
      return c.json({ error: "Group regenerate requires at least 2 participantIds" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const participants = body.participantIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length < 2) {
      return c.json({ error: "At least 2 valid characters are required" }, 404);
    }

    const groupKey = makeGroupKey(participants.map((p) => p.id));
    const history = worldState.getGroupChatHistory(groupKey);
    if (history.length === 0) {
      return c.json({ error: "No previous group turn to regenerate" }, 400);
    }

    const last = history[history.length - 1]!;
    const speakerId =
      body.speakerCharacterId ??
      last.speakerCharacterId ??
      last.characterId;
    const speaker =
      participants.find((p) => p.id === speakerId) ?? participants[0]!;

    const trimmedHistory =
      last.role === "assistant" ? history.slice(0, -1) : history;
    const lastEntry = trimmedHistory[trimmedHistory.length - 1];
    const promptText =
      lastEntry?.role === "user"
        ? lastEntry.rawText
        : `[NPC_EXCHANGE] Respond naturally as ${speaker.name} to the ongoing group conversation.`;
    const historyBefore =
      lastEntry?.role === "user"
        ? trimmedHistory.slice(0, -1)
        : trimmedHistory;

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const speakerState = worldState.getCharacterState(speaker);
    const effectiveBase = worldState.getEffectiveBase(speaker);
    const memory = worldState.getMemory(speaker.id);

    const groupStates = new Map<string, CharacterRuntimeState>();
    for (const p of participants) {
      groupStates.set(p.id, worldState.getCharacterState(p));
    }

    const builtPrompt = buildPromptMessages({
      preset,
      character: speaker,
      characterState: { ...speakerState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      nearbyNpcs: scene.presentNpcs,
      allCharacters: data.characters,
      groupParticipants: participants,
      groupStates,
      history: historyBefore,
      memory,
      playerMessage: promptText,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
    });

    const providerOutput = await provider.generateTurn({
      character: speaker,
      characterState: { ...speakerState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      playerMessage: promptText,
      history: historyBefore,
      preset,
      messages: builtPrompt.messages,
    });

    const maxBeats = preset.maxBeats || 3;
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id
        )
      : parseTagTurn(
          providerOutput.rawText,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id
        );

    const { characterState: updatedState, clock } =
      worldState.replaceLastGroupAssistantTurn(
        groupKey,
        speaker,
        scene.location.id,
        providerOutput.rawText,
        parsed
      );

    const regenTurn: GroupSpeakerTurn = {
      speakerCharacterId: speaker.id,
      speakerName: speaker.name,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(speaker),
      },
      rawOutput: providerOutput.rawText,
    };

    const result: GroupTurnResult = {
      groupKey,
      speakerCharacterId: speaker.id,
      speakerName: speaker.name,
      participantIds: participants.map((p) => p.id),
      beats: parsed.beats,
      turns: [regenTurn],
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      characterState: regenTurn.characterState,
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
