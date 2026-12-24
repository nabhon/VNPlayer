import { parseDelivery } from "@vnplayer/shared";
import { conversationContext, parseOptions } from "../engine/conversationContext.ts";
import { Hono } from "hono";
import {
  checkLocationAccess,
  CHOICE_INTERACTIONS,
  findLocationRoute,
  type CharacterMemory,
  type ChatHistoryEntry,
  type ChoiceInteraction,
  getPrivateRoomId,
  type CharacterRuntimeState,
  type ChatTurnResult,
  type GroupSpeakerTurn,
  type GroupTurnResult,
  type LoadedLocation,
  type OpenConversationResult,
} from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn, stripMindTag } from "../engine/parser.ts";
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
import {
  evaluateLorebooks,
  formatTriggeredLoreDebug,
} from "../engine/lorebook.ts";
import type { WorldStateManager } from "../engine/worldState.ts";
import type { ConfigManager } from "../engine/configManager.ts";

export function createChatRoutes(
  dataRoot: string,
  worldState: WorldStateManager,
  configManager: ConfigManager
) {
  const chat = new Hono();

  function resolveRequestedMoveLocation(
    requestedLocationId: string | undefined,
    currentLocation: LoadedLocation,
    allLocations: readonly LoadedLocation[],
    minuteOfDay: number,
    allowedPrivateOwnerIds: readonly string[],
    isRemoteCall = false,
    speakerLocationId?: string | null
  ): LoadedLocation | null {
    const id = requestedLocationId?.trim();
    if (!id) return null;
    const target = allLocations.find((loc) => loc.id === id);
    if (!target || target.id === currentLocation.id) return null;
    if (target.isPrivateRoom) {
      return target.ownerCharacterId && allowedPrivateOwnerIds.includes(target.ownerCharacterId)
        ? target
        : null;
    }
    if (isRemoteCall) {
      return speakerLocationId && target.id === speakerLocationId ? target : null;
    }
    const direct = checkLocationAccess(currentLocation, target, minuteOfDay);
    if (direct.allowed) return target;
    const route = findLocationRoute(currentLocation, target, allLocations, minuteOfDay);
    return route ? target : null;
  }

  function buildRecallQuery(
    primaryText: string,
    scenarioPrompt?: string | null,
    recentHistory?: readonly ChatHistoryEntry[]
  ): string {
    const parts: string[] = [];
    const cleanedPrimary = primaryText.trim();
    const isBoilerplatePrompt = /^\[(NPC_EXCHANGE|SCENE_OPENING|COMMS_OPENING|INCOMING_COMMS_CALL|CHARACTER_ARRIVED)\b/i.test(
      cleanedPrimary
    );
    if (cleanedPrimary && !isBoilerplatePrompt) {
      parts.push(cleanedPrimary);
    }
    if (scenarioPrompt?.trim()) {
      parts.push(scenarioPrompt.trim());
    }
    if (recentHistory && recentHistory.length > 0) {
      for (const entry of recentHistory.slice(-2)) {
        const text = entry.beats?.length
          ? entry.beats
              .map((b) => b.dialogue || b.action || "")
              .filter(Boolean)
              .join(" ")
          : stripMindTag(entry.rawText);
        if (text.trim()) parts.push(text.trim());
      }
    }
    return parts.join(" ").trim();
  }

  function getPersonalUnsummarizedHistory(
    characterId: string,
    memory: CharacterMemory
  ): ChatHistoryEntry[] {
    const directHistory = worldState.getChatHistory(characterId);
    return directHistory
      .filter((entry) => entry.id > memory.lastSummarizedMsgId)
      .slice(-8);
  }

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
      delivery?: unknown;
      isRemoteCall?: boolean;
      requestedMoveLocationId?: string;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    if (!body?.message || typeof body.message !== "string" || !body.message.trim()) {
      return c.json({ error: "Message cannot be empty" }, 400);
    }

    const isRemoteCall = Boolean(body.isRemoteCall);
    const delivery = parseDelivery(body.delivery, isRemoteCall);
    if (delivery === null) return c.json({ error: "Invalid player delivery" }, 400);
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
    const charLocInfo = isRemoteCall
      ? worldState.getCharacterCurrentLocation(
          character,
          data.locations,
          configManager.getRoamingMode()
        )
      : null;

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

    const activeScenario = worldState.getActiveScenario();
    // Lightweight SQLite FTS5 keyword recall (zero token bloat when nothing matches)
    const recallQuery = buildRecallQuery(
      body.message.trim(),
      activeScenario?.prompt
    );
    const recalledMemories =
      ctxSettings.enableMemoryRecall !== false && recallQuery
        ? worldState.searchMemories(
            character.id,
            recallQuery,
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

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    const requestedMoveLocation = resolveRequestedMoveLocation(
      body.requestedMoveLocationId,
      scene.location,
      data.locations,
      scene.clock.minuteOfDay,
      [character.id],
      isRemoteCall,
      charLocInfo?.locationId
    );
    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, [character], body.message, isRemoteCall, undefined, {
        speakerId: character.id,
        userName,
        allLocations: data.locations,
      }),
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
      delivery,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario: worldState.getActiveScenario(),
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
      characterLocationName: charLocInfo?.locationName,
      isCharacterResting: charLocInfo?.isResting,
      requestedMoveLocation,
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
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
    });

    const maxBeats = preset.maxBeats || 3;
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        );

    if (
      requestedMoveLocation &&
      !requestedMoveLocation.isPrivateRoom &&
      (!parsed.moveSuggestion || parsed.moveSuggestion.locationId !== requestedMoveLocation.id)
    ) {
      parsed.moveSuggestion = {
        locationId: requestedMoveLocation.id,
        locationName: requestedMoveLocation.name,
        ...(parsed.moveSuggestion?.reason ? { reason: parsed.moveSuggestion.reason } : {}),
      };
    }

    if (parsed.moveSuggestion?.locationId === getPrivateRoomId(character.id)) {
      worldState.grantPrivateRoomInvite(character.id, parsed.moveSuggestion.locationId);
    } else if (isRemoteCall && parsed.moveSuggestion) {
      worldState.grantRemoteMeetupInvite(character.id, parsed.moveSuggestion.locationId);
    }
    if (parsed.relationshipUpdates?.length) {
      worldState.applyRelationshipUpdates(
        character,
        parsed.relationshipUpdates,
        data.characters
      );
    }

    const { characterState: updatedState, clock } = worldState.recordChatTurn(
      character,
      isRemoteCall ? "comms_call" : scene.location.id,
      body.message.trim(),
      providerOutput.rawText,
      parsed,
      5,
      delivery
    );

    const result: ChatTurnResult = {
      characterId: character.id,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      ...(parsed.comeOverSuggestion
        ? { comeOverSuggestion: parsed.comeOverSuggestion }
        : {}),
      ...(parsed.relationshipUpdates
        ? { relationshipUpdates: parsed.relationshipUpdates }
        : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(character),
      },
      clock,
      rawOutput: providerOutput.rawText,
      debug: {
        messages: builtPrompt.messages,
        rawOutput: providerOutput.rawText,
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
        ...(triggeredLore.length > 0
          ? { triggeredLore: formatTriggeredLoreDebug(triggeredLore) }
          : {}),
        estimatedTokens: builtPrompt.estimatedTokens,
        trimmedHistoryCount: builtPrompt.trimmedHistoryCount,
        providerKind: provider.kind,
        model: provider.model,
      },
    };

    return c.json(result);
  });

  // Time-gap aware opening vs resume when entering VN Interact Mode (or remote PRTS call)
  chat.post("/open", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      gapThresholdMinutes?: number;
      isRemoteCall?: boolean;
      isIncomingCall?: boolean;
      forceOpening?: boolean;
      scenarioPrompt?: string;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }

    const isIncomingCall = Boolean(body.isIncomingCall);
    const isRemoteCall = Boolean(body.isRemoteCall || isIncomingCall);
    const forceOpening = Boolean(
      body.forceOpening || body.scenarioPrompt?.trim() || isIncomingCall
    );
    const scenarioPrompt = body.scenarioPrompt?.trim() || "";
    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === body.characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${body.characterId}"` }, 404);
    }

    const threshold =
      typeof body.gapThresholdMinutes === "number"
        ? Math.max(1, body.gapThresholdMinutes)
        : 90;

    let scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const history = worldState.getChatHistory(character.id);

    const elapsedMinutes = getElapsedMinutes(
      characterState.lastInteractedDay,
      characterState.lastInteractedMinute,
      scene.clock
    );

    // Night call pickup roll & missed-call tracking (skipped when operator initiated the incoming call)
    let priorMissedCallsTonight = 0;
    let pickupChance: number | undefined;
    if (isRemoteCall && !isIncomingCall) {
      const attempt = worldState.attemptRemoteCall(character);
      pickupChance = attempt.pickupChance;
      if (!attempt.answered) {
        const missedRes: OpenConversationResult = {
          mode: "missed",
          answered: false,
          missedCallsTonight: attempt.missedCallsTonight,
          priorMissedCallsTonight: attempt.priorMissedCallsTonight,
          pickupChance: attempt.pickupChance,
          elapsedMinutes,
          characterId: character.id,
          beats: [],
          characterState: { ...characterState, currentBase: effectiveBase },
          clock: attempt.clock,
        };
        return c.json(missedRes);
      }
      priorMissedCallsTonight = attempt.priorMissedCallsTonight;
      scene = worldState.getScene(data.characters, data.locations);
    }

    const lastAssistant = [...history]
      .reverse()
      .find((entry) => entry.role === "assistant" && entry.beats && entry.beats.length > 0);

    // Recent face-to-face conversation: resume seamlessly from the last beat.
    // Remote calls ALWAYS generate a fresh AI greeting when answered.
    if (
      !isRemoteCall &&
      !forceOpening &&
      elapsedMinutes !== null &&
      elapsedMinutes < threshold &&
      lastAssistant?.beats
    ) {
      worldState.pinCharacterAtLocation(character.id, scene.location.id);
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

    // First meeting, >= threshold minutes passed, OR remote call answered: generate fresh opening greeting
    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const memory = worldState.getMemory(character.id);
    const gapText =
      elapsedMinutes === null
        ? "This is the first time you are talking today."
        : `About ${Math.round((elapsedMinutes / 60) * 10) / 10} hours (${elapsedMinutes} minutes) have passed since you last spoke.`;

    const charLocInfo = isRemoteCall
      ? worldState.getCharacterCurrentLocation(
          character,
          data.locations,
          configManager.getRoamingMode()
        )
      : null;

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    let openingPrompt: string;
    if (scenarioPrompt) {
      openingPrompt = `[SCENARIO_OPENING] Begin this situation right now at ${scene.location.name} (${scene.clock.formattedTime}, ${scene.clock.period}). Situation: ${scenarioPrompt} Open naturally in 1-2 short beats.`;
    } else if (isIncomingCall) {
      const charLocLabel = charLocInfo?.locationName || "another sector";
      openingPrompt = `[INCOMING_COMMS_CALL] You just called ${userName} over the Rhodes Island PRTS mobile comms link from ${charLocLabel} (${scene.clock.formattedTime}, ${scene.clock.period}), and they just picked up. Speak first naturally in 1-2 short beats — checking in, mentioning something on your mind, or asking how their shift is going. Remember this is a mobile comms/phone call, not face-to-face.`;
    } else if (isRemoteCall) {
      const charLocLabel = charLocInfo?.locationName || "another sector / off-duty";
      const nightNote =
        scene.clock.period === "night"
          ? ` It is late at night (${scene.clock.formattedTime}).`
          : "";
      const restNote = charLocInfo?.isResting
        ? " You were currently resting/off-shift."
        : "";
      const missedNote =
        priorMissedCallsTonight > 0
          ? ` Before you finally picked up, ${userName} already called you ${priorMissedCallsTonight} time(s) tonight without an answer — react naturally to the repeated late-night rings based on your Trust (${characterState.trust}%) and personality (you can be noticeably annoyed, groggy, or terse if you aren't close).`
          : "";
      openingPrompt = `[COMMS_OPENING] ${userName} just called you over the Rhodes Island PRTS long-distance comms link from ${scene.location.name} while you are at ${charLocLabel} (${scene.clock.formattedTime}, ${scene.clock.period}).${nightNote}${restNote}${missedNote} ${gapText} Answer the call naturally in 1-2 short beats. Remember this is a remote call, not face-to-face.`;
    } else {
      const activity = scene.presentNpcs.find((n) => n.characterId === character.id)?.activity;
      openingPrompt = `[SCENE_OPENING] ${userName} just walked up to you at ${scene.location.name} (${scene.clock.formattedTime}, ${scene.clock.period}). ${activity ? "You were " + activity + "." : ""} ${gapText} React and greet them naturally in 1-2 short beats.`;
    }

    const activeScenario = worldState.getActiveScenario();
    const openCtxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    const openRecallQuery = buildRecallQuery(
      scenarioPrompt || "",
      activeScenario?.prompt,
      history
    );
    const openRecalledMemories =
      openCtxSettings.enableMemoryRecall !== false && openRecallQuery
        ? worldState.searchMemories(
            character.id,
            openRecallQuery,
            openCtxSettings.maxRecalledMemories ?? 3
          )
        : [];

    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, [character], openingPrompt, isRemoteCall, undefined, {
        speakerId: character.id,
        userName,
        allLocations: data.locations,
      }),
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
      recalledMemories: openRecalledMemories,
      playerMessage: openingPrompt,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario,
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
      characterLocationName: charLocInfo?.locationName,
      isCharacterResting: charLocInfo?.isResting,
      priorMissedCallsTonight,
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
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
    });

    const maxBeats = Math.min(2, preset.maxBeats || 3);
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        );

    const { characterState: updatedState, clock } = worldState.recordOpeningTurn(
      character,
      isRemoteCall ? "comms_call" : scene.location.id,
      providerOutput.rawText,
      parsed
    );

    const result: OpenConversationResult = {
      mode: "opening",
      ...(isRemoteCall
        ? {
            answered: true,
            missedCallsTonight: 0,
            priorMissedCallsTonight,
            pickupChance,
          }
        : {}),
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
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
        estimatedTokens: builtPrompt.estimatedTokens,
        trimmedHistoryCount: builtPrompt.trimmedHistoryCount,
        providerKind: provider.kind,
        model: provider.model,
      },
    };

    return c.json(result);
  });

  // Generate an in-person arrival greeting after a character agreed to come over from a remote call
  chat.post("/arrive", async (c) => {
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

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const history = worldState.getChatHistory(character.id);
    const memory = worldState.getMemory(character.id);

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    const arrivalPrompt = `[CHARACTER_ARRIVED] After ending the remote comms call, you walked over and have now just arrived in person at ${scene.location.name} (${scene.clock.formattedTime}, ${scene.clock.period}) to meet ${userName}. You are now face-to-face. Greet them naturally in 1-2 short beats.`;

    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, [character], arrivalPrompt, false, undefined, {
        speakerId: character.id,
        userName,
        allLocations: data.locations,
      }),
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
      playerMessage: arrivalPrompt,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario: worldState.getActiveScenario(),
      isRemoteCall: false,
    });

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      allLocations: data.locations,
      clock: scene.clock,
      playerMessage: arrivalPrompt,
      history,
      preset,
      messages: builtPrompt.messages,
      isRemoteCall: false,
    });

    const maxBeats = Math.min(2, preset.maxBeats || 3);
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          false
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          false
        );

    const { characterState: updatedState, clock } = worldState.recordOpeningTurn(
      character,
      scene.location.id,
      providerOutput.rawText,
      parsed
    );

    const result: OpenConversationResult = {
      mode: "arrival",
      elapsedMinutes: 0,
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
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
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
      isRemoteCall?: boolean;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }

    const isRemoteCall = Boolean(body.isRemoteCall);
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

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    const promptText = lastUser
      ? lastUser.rawText
      : isRemoteCall
        ? `[COMMS_OPENING] Answer ${userName}'s remote comms call naturally.`
        : `[SCENE_OPENING] Greet ${userName} naturally.`;
    const historyBeforePrompt = lastUser
      ? trimmedHistory.filter((e) => e.id < lastUser.id)
      : trimmedHistory;

    const preset = await configManager.getActivePreset();
    const provider = configManager.getActiveProvider();
    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const memory = worldState.getMemory(character.id);
    const charLocInfo = isRemoteCall
      ? worldState.getCharacterCurrentLocation(
          character,
          data.locations,
          configManager.getRoamingMode()
        )
      : null;

    const triggeredLore = evaluateLorebooks({
      lorebooks: data.lorebooks,
      playerMessage: promptText,
      history: historyBeforePrompt,
      locationName: scene.location.name,
      locationDescription: scene.location.description,
      characterNames: [character.name],
    });

    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, [character], promptText, isRemoteCall, last.id, {
        speakerId: character.id,
        userName,
        allLocations: data.locations,
      }),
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
      triggeredLore,
      playerMessage: promptText,
      delivery: lastUser?.delivery,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario: worldState.getActiveScenario(),
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
      characterLocationName: charLocInfo?.locationName,
      isCharacterResting: charLocInfo?.isResting,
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
      isRemoteCall,
      characterLocationId: charLocInfo?.locationId,
    });

    const maxBeats = preset.maxBeats || 3;
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          maxBeats,
          characterState.currentFace,
          data.locations,
          scene.location.id,
          isRemoteCall,
          charLocInfo?.locationId
        );

    if (parsed.moveSuggestion?.locationId === getPrivateRoomId(character.id)) {
      worldState.grantPrivateRoomInvite(character.id, parsed.moveSuggestion.locationId);
    } else if (isRemoteCall && parsed.moveSuggestion) {
      worldState.grantRemoteMeetupInvite(character.id, parsed.moveSuggestion.locationId);
    }
    if (parsed.relationshipUpdates?.length) {
      worldState.applyRelationshipUpdates(
        character,
        parsed.relationshipUpdates,
        data.characters
      );
    }

    const { characterState: updatedState, clock } =
      worldState.replaceLastAssistantTurn(
        character,
        isRemoteCall ? "comms_call" : scene.location.id,
        providerOutput.rawText,
        parsed
      );

    const result: ChatTurnResult = {
      characterId: character.id,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      ...(parsed.moveSuggestion ? { moveSuggestion: parsed.moveSuggestion } : {}),
      ...(parsed.comeOverSuggestion
        ? { comeOverSuggestion: parsed.comeOverSuggestion }
        : {}),
      ...(parsed.relationshipUpdates
        ? { relationshipUpdates: parsed.relationshipUpdates }
        : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(character),
      },
      clock,
      rawOutput: providerOutput.rawText,
      debug: {
        messages: builtPrompt.messages,
        rawOutput: providerOutput.rawText,
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
        ...(triggeredLore.length > 0
          ? { triggeredLore: formatTriggeredLoreDebug(triggeredLore) }
          : {}),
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

    const isNarratorMode = worldState.getActiveScenario()?.mode === "narrator";
    const groupKey = resolveGroupKey(
      participants.map((p) => p.id),
      isNarratorMode
    );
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

  const chains = new Map<string, { stopped: boolean }>();
  chat.post("/group/stop/:id", (c) => {
    const chain = chains.get(worldState.getActiveSaveId() + ":" + c.req.param("id"));
    if (chain) chain.stopped = true;
    return c.json({ stopped: Boolean(chain) });
  });

  function resolveGroupKey(participantIds: readonly string[], isNarratorMode: boolean): string {
    if (isNarratorMode && participantIds.length === 1) {
      return `narrator:${participantIds[0]!.trim()}`;
    }
    return makeGroupKey(participantIds);
  }

  chat.post("/group/turn", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      chainId?: string;
      encounterId?: string;
      participantIds?: string[];
      message?: string;
      delivery?: unknown;
      targetSpeakerId?: string;
      lastSpeakerId?: string;
      autoChain?: number;
      isScenarioOpening?: boolean;
      requestedMoveLocationId?: string;
    } | null;

    const activeScenario = worldState.getActiveScenario();
    const isNarratorMode = activeScenario?.mode === "narrator";
    const minParticipants = isNarratorMode ? 1 : 2;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < minParticipants) {
      return c.json(
        { error: `Group turn requires at least ${minParticipants} participantIds` },
        400
      );
    }
    if (!body?.message || typeof body.message !== "string" || !body.message.trim()) {
      return c.json({ error: "Message cannot be empty" }, 400);
    }

    const parsedDelivery = isNarratorMode || body.isScenarioOpening ? undefined : parseDelivery(body.delivery);
    if (parsedDelivery === null) return c.json({ error: "Invalid player delivery" }, 400);
    const delivery = parsedDelivery;
    const chainKey = worldState.getActiveSaveId() + ":" + (body.chainId || crypto.randomUUID());
    const chain = { stopped: false };
    chains.set(chainKey, chain);
    try {
      const data = await loadAllGameData(dataRoot);
      const participants = body.participantIds
        .map((id) => data.characters.find((ch) => ch.id === id))
        .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
      if (participants.length < minParticipants) {
        return c.json(
          { error: `At least ${minParticipants} valid characters are required` },
          404
        );
      }

      if (body.targetSpeakerId && !participants.some((p) => p.id === body.targetSpeakerId)) {
        return c.json({ error: "Select a current participant" }, 400);
      }
      const groupKey = resolveGroupKey(
        participants.map((p) => p.id),
        isNarratorMode
      );
      const preset = await configManager.getActivePreset();
      const provider = configManager.getActiveProvider();
      const scene = worldState.getScene(data.characters, data.locations);
      const isScenarioOpening = Boolean(body.isScenarioOpening);
      const isScenario = isScenarioOpening || Boolean(activeScenario);
      const maxBeats = isScenarioOpening
        ? Math.min(2, preset.maxBeats || 3)
        : preset.maxBeats || 3;
      const groupSettings = configManager.getGroupChatSettings();
      const hasExplicitChain = typeof body.autoChain === "number";
      const baseFollowUps = hasExplicitChain
        ? Math.max(0, Math.min(4, Math.floor(body.autoChain!)))
        : groupSettings.mode === "manual"
          ? 0
          : groupSettings.maxFollowUps;
      const maxFollowUps =
        !hasExplicitChain && isScenario
          ? Math.min(baseFollowUps, participants.length - 1)
          : baseFollowUps;

      const requestedMoveLocation = isNarratorMode
        ? null
        : resolveRequestedMoveLocation(
            body.requestedMoveLocationId,
            scene.location,
            data.locations,
            scene.clock.minuteOfDay,
            participants.map((p) => p.id)
          );

      async function runSpeakerStep(
        speaker: (typeof participants)[number],
        promptText: string,
        playerMessageToStore: string | null,
        minutesToAdvance: number,
        stepRequestedMoveLocation: LoadedLocation | null = null
      ) {
        const speakerState = worldState.getCharacterState(speaker);
        const effectiveBase = worldState.getEffectiveBase(speaker);
        const history = worldState.getGroupChatHistory(groupKey);
        const ctxSettings = {
          ...DEFAULT_CONTEXT_SETTINGS,
          ...(preset.context ?? {}),
        };
        const participantNames = isNarratorMode
          ? participants.map((p) => p.name)
          : [worldState.getPlayerName(), ...participants.map((p) => p.name)];
        const memory = await maybeAutoSummarizeCharacter({
          worldState,
          provider,
          character: speaker,
          history,
          contextSettings: ctxSettings,
          participantNames,
          threadKey: groupKey,
        });
        const recallQuery = buildRecallQuery(
          promptText,
          activeScenario?.prompt,
          history
        );
        const recalledMemories =
          ctxSettings.enableMemoryRecall !== false && recallQuery
            ? worldState.searchMemories(
                speaker.id,
                recallQuery,
                ctxSettings.maxRecalledMemories ?? 3
              )
            : [];
        const personalUserHistory = getPersonalUnsummarizedHistory(
          speaker.id,
          memory
        );

        const triggeredLore = evaluateLorebooks({
          lorebooks: data.lorebooks,
          playerMessage: recallQuery || promptText,
          history,
          locationName: scene.location.name,
          locationDescription: scene.location.description,
          characterNames: participants.map((p) => p.name),
        });

        const groupStates = new Map<string, CharacterRuntimeState>();
        for (const p of participants) {
          groupStates.set(p.id, worldState.getCharacterState(p));
        }

        const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
        const builtPrompt = buildPromptMessages({
          continuity: conversationContext(worldState, scene, participants, recallQuery || promptText, false, undefined, {
            speakerId: speaker.id,
            userName,
            allLocations: data.locations,
          }),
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
          historySummarizedMsgId: worldState.getThreadSummarizedMsgId(
            speaker.id,
            groupKey
          ),
          personalUserHistory,
          memory,
          recalledMemories,
          triggeredLore,
          playerMessage: promptText,
          delivery,
          deliveryFollowUp: playerMessageToStore === null,
          playerName: worldState.getPlayerName(),
          userPersona: configManager.getUserPersona(),
        responseLanguage: configManager.getResponseLanguage(),
        relationships: worldState.getRelationships(),
        activeScenario,
        isNarratorMode,
        requestedMoveLocation: stepRequestedMoveLocation,
        });

        const providerOutput = await provider.generateTurn({
          listenerIds: participants.map((p) => p.id).filter((id) => id !== speaker.id),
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

        if (scene.saveId !== worldState.getActiveSaveId()) throw new Error("Save changed during group turn");
        const parsed = providerOutput.toolArgs
          ? parseToolTurn(
              providerOutput.toolArgs,
              speaker,
              effectiveBase,
              maxBeats,
              speakerState.currentFace,
              data.locations,
              scene.location.id, false, null, participants
            )
          : parseTagTurn(
              providerOutput.rawText,
              speaker,
              effectiveBase,
              maxBeats,
              speakerState.currentFace,
              data.locations,
              scene.location.id, false, null, participants
            );

        if (isNarratorMode) {
          parsed.moveSuggestion = undefined;
          parsed.comeOverSuggestion = undefined;
          if (parsed.moodUpdate) parsed.moodUpdate.trustDelta = 0;
        } else if (
          stepRequestedMoveLocation &&
          !stepRequestedMoveLocation.isPrivateRoom &&
          (!parsed.moveSuggestion ||
            parsed.moveSuggestion.locationId !== stepRequestedMoveLocation.id)
        ) {
          parsed.moveSuggestion = {
            locationId: stepRequestedMoveLocation.id,
            locationName: stepRequestedMoveLocation.name,
            ...(parsed.moveSuggestion?.reason ? { reason: parsed.moveSuggestion.reason } : {}),
          };
        }

        if (parsed.relationshipUpdates?.length) {
        worldState.applyRelationshipUpdates(
          speaker,
          parsed.relationshipUpdates,
          data.characters
        );
      }

      const { characterState: updatedState, clock } = worldState.recordGroupTurn(
          groupKey,
          speaker,
          scene.location.id,
          playerMessageToStore,
          providerOutput.rawText,
          parsed,
          minutesToAdvance,
          {
            delivery,
            playerMessageRole: isNarratorMode ? "system" : "user",
            isNarratorMode,
          }
        );

        if (parsed.moveSuggestion?.locationId === getPrivateRoomId(speaker.id)) {
          worldState.grantPrivateRoomInvite(speaker.id, parsed.moveSuggestion.locationId);
        }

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
            ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
            ...(triggeredLore.length > 0
              ? { triggeredLore: formatTriggeredLoreDebug(triggeredLore) }
              : {}),
            estimatedTokens: builtPrompt.estimatedTokens,
            trimmedHistoryCount: builtPrompt.trimmedHistoryCount,
            providerKind: provider.kind,
            model: provider.model,
          },
        };
      }

      const joined = body.encounterId && worldState.encounters?.history(worldState.getActiveSaveId())
        .find((r) => r.id === body.encounterId && r.locationId === scene.location.id &&
          r.pair.every((id) => participants.some((p) => p.id === id) && scene.presentNpcs.some((n) => n.characterId === id)));
      if (body.encounterId && !joined) return c.json({ error: "The speakers are no longer together." }, 409);
      // Step 1: First NPC responds to the player
      // If requesting a participant's private room, route directly to that room's owner
      const effectiveTargetSpeakerId =
        requestedMoveLocation?.isPrivateRoom &&
        requestedMoveLocation.ownerCharacterId &&
        participants.some((p) => p.id === requestedMoveLocation.ownerCharacterId)
          ? requestedMoveLocation.ownerCharacterId
          : body.targetSpeakerId;
      const firstSpeaker = pickNextGroupSpeaker(
        participants,
        body.lastSpeakerId,
        body.message.trim(),
        effectiveTargetSpeakerId
      );
      const rawMsg = body.message.trim();
      const groupUserName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
      const firstPromptText = joined
        ? `[${groupUserName} joins your existing conversation: ${JSON.stringify(joined.transcript)}]\n${rawMsg}`
        : isNarratorMode && !body.isScenarioOpening
          ? `[NARRATOR / STAGE DIRECTION] ${rawMsg}`
          : rawMsg;
      const firstStoredMessage = body.isScenarioOpening
        ? null
        : isNarratorMode
          ? `[Narrator] ${rawMsg}`
          : rawMsg;
      const first = await runSpeakerStep(
        firstSpeaker,
        firstPromptText,
        firstStoredMessage,
        body.isScenarioOpening ? 0 : 5,
        requestedMoveLocation
      );

      const turns: GroupSpeakerTurn[] = [first.turnItem];
      const spokenIds = new Set<string>([firstSpeaker.id]);
      let latestClock = first.clock;
      let latestDebug = first.debug;
      let prevSpeaker = firstSpeaker;
      let prevParsed = first.parsed;

      // Step 2: Natural / Lively / Explicit NPC <-> NPC follow-ups
      for (let step = 0; step < maxFollowUps; step++) {
        if (chain.stopped || c.req.raw.signal.aborted) break;
        if (prevParsed.nextSpeaker === "user" || prevParsed.nextSpeaker === "player") {
          break;
        }

        const otherCandidates = participants.filter((p) =>
          !hasExplicitChain && isScenario ? !spokenIds.has(p.id) : p.id !== prevSpeaker.id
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
        const exchangePrompt = isNarratorMode
          ? `[NPC_EXCHANGE] Respond naturally as ${nextSpeaker.name} directly to what ${prevSpeaker.name} just said (discuss, agree, tease, comfort, or argue with them). ${worldState.getPlayerName()} is NOT present in this scene.${isFinalStep ? ` Wrap up your thought and end with <next speaker="user" /> to pause for the narrator.` : ""}`
          : `[NPC_EXCHANGE] Respond naturally as ${nextSpeaker.name} directly to what ${prevSpeaker.name} just said (discuss, agree, tease, or argue with them, and feel free to involve ${worldState.getPlayerName()}).${isFinalStep ? ` Wrap up your thought and end with <next speaker="user" /> so ${worldState.getPlayerName()} can jump back in.` : ""}`;

        const followUp = await runSpeakerStep(nextSpeaker, exchangePrompt, null, 1);
        turns.push(followUp.turnItem);
        spokenIds.add(nextSpeaker.id);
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
    } finally {
      chains.delete(chainKey);
    }
  });

  // NPC <-> NPC exchange in group chat (discuss, banter, or argue without player input)
  chat.post("/group/continue", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      participantIds?: string[];
      lastSpeakerId?: string;
      targetSpeakerId?: string;
    } | null;

    const activeScenario = worldState.getActiveScenario();
    const isNarratorMode = activeScenario?.mode === "narrator";
    const minParticipants = isNarratorMode ? 1 : 2;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < minParticipants) {
      return c.json(
        { error: `Group continue requires at least ${minParticipants} participantIds` },
        400
      );
    }

    const data = await loadAllGameData(dataRoot);
    const participants = body.participantIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length < minParticipants) {
      return c.json(
        { error: `At least ${minParticipants} valid characters are required` },
        404
      );
    }

    const groupKey = resolveGroupKey(
      participants.map((p) => p.id),
      isNarratorMode
    );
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

    const exchangePrompt = isNarratorMode
      ? participants.length === 1
        ? `[NPC_EXCHANGE] Continue the scene naturally as ${speaker.name} alone at ${scene.location.name} (internal thoughts, actions, or muttering aloud). ${worldState.getPlayerName()} is NOT present in this scene. Do not invent other characters speaking.`
        : `[NPC_EXCHANGE] Respond naturally as ${speaker.name} directly to what ${lastSpeakerName} just said (discuss, tease, agree, comfort, or disagree with them). ${worldState.getPlayerName()} is NOT present in this scene. Do not write dialogue for other characters.`
      : `[NPC_EXCHANGE] Respond naturally as ${speaker.name} directly to what ${lastSpeakerName} just said (discuss, tease, agree, or disagree with them, and optionally include ${worldState.getPlayerName()}). Do not write dialogue for other characters.`;

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    const contCtxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    const contRecallQuery = buildRecallQuery(
      exchangePrompt,
      activeScenario?.prompt,
      history
    );
    const contRecalledMemories =
      contCtxSettings.enableMemoryRecall !== false && contRecallQuery
        ? worldState.searchMemories(
            speaker.id,
            contRecallQuery,
            contCtxSettings.maxRecalledMemories ?? 3
          )
        : [];
    const personalUserHistory = getPersonalUnsummarizedHistory(
      speaker.id,
      memory
    );
    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, participants, contRecallQuery || exchangePrompt, false, undefined, {
        speakerId: speaker.id,
        userName,
        allLocations: data.locations,
      }),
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
      historySummarizedMsgId: worldState.getThreadSummarizedMsgId(
        speaker.id,
        groupKey
      ),
      personalUserHistory,
      memory,
      recalledMemories: contRecalledMemories,
      playerMessage: exchangePrompt,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario,
      isNarratorMode,
    });

    const providerOutput = await provider.generateTurn({
      listenerIds: participants.map((p) => p.id).filter((id) => id !== speaker.id),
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
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id, false, null, participants
        )
      : parseTagTurn(
          providerOutput.rawText,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id, false, null, participants
        );

    if (isNarratorMode) {
      parsed.moveSuggestion = undefined;
      parsed.comeOverSuggestion = undefined;
      if (parsed.moodUpdate) parsed.moodUpdate.trustDelta = 0;
    }

    if (parsed.relationshipUpdates?.length) {
      worldState.applyRelationshipUpdates(
        speaker,
        parsed.relationshipUpdates,
        data.characters
      );
    }

    const { characterState: updatedState, clock } = worldState.recordGroupTurn(
      groupKey,
      speaker,
      scene.location.id,
      null, // no user message appended
      providerOutput.rawText,
      parsed,
      2,
      { isNarratorMode }
    );

    if (parsed.moveSuggestion?.locationId === getPrivateRoomId(speaker.id)) {
      worldState.grantPrivateRoomInvite(speaker.id, parsed.moveSuggestion.locationId);
    }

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
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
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

    const activeScenario = worldState.getActiveScenario();
    const isNarratorMode = activeScenario?.mode === "narrator";
    const minParticipants = isNarratorMode ? 1 : 2;

    if (!Array.isArray(body?.participantIds) || body.participantIds.length < minParticipants) {
      return c.json(
        { error: `Group regenerate requires at least ${minParticipants} participantIds` },
        400
      );
    }

    const data = await loadAllGameData(dataRoot);
    const participants = body.participantIds
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));
    if (participants.length < minParticipants) {
      return c.json(
        { error: `At least ${minParticipants} valid characters are required` },
        404
      );
    }

    const groupKey = resolveGroupKey(
      participants.map((p) => p.id),
      isNarratorMode
    );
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
    const isPromptEntry =
      lastEntry?.role === "user" ||
      (isNarratorMode && lastEntry?.role === "system");
    const promptText = isPromptEntry
      ? lastEntry!.rawText
      : `[NPC_EXCHANGE] Respond naturally as ${speaker.name} to the ongoing ${participants.length === 1 ? "solo" : "group"} conversation.`;
    const historyBefore = isPromptEntry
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

    const userName = configManager.getUserPersona().name?.trim() || worldState.getPlayerName();
    const regenCtxSettings = {
      ...DEFAULT_CONTEXT_SETTINGS,
      ...(preset.context ?? {}),
    };
    const regenRecallQuery = buildRecallQuery(
      promptText,
      activeScenario?.prompt,
      historyBefore
    );
    const regenRecalledMemories =
      regenCtxSettings.enableMemoryRecall !== false && regenRecallQuery
        ? worldState.searchMemories(
            speaker.id,
            regenRecallQuery,
            regenCtxSettings.maxRecalledMemories ?? 3
          )
        : [];
    const personalUserHistory = getPersonalUnsummarizedHistory(
      speaker.id,
      memory
    );
    const builtPrompt = buildPromptMessages({
      continuity: conversationContext(worldState, scene, participants, regenRecallQuery || promptText, false, last.id, {
        speakerId: speaker.id,
        userName,
        allLocations: data.locations,
      }),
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
      historySummarizedMsgId: worldState.getThreadSummarizedMsgId(
        speaker.id,
        groupKey
      ),
      personalUserHistory,
      memory,
      recalledMemories: regenRecalledMemories,
      playerMessage: promptText,
      delivery: isPromptEntry ? lastEntry?.delivery : last.delivery,
      deliveryFollowUp: !isPromptEntry,
      playerName: worldState.getPlayerName(),
      userPersona: configManager.getUserPersona(),
      responseLanguage: configManager.getResponseLanguage(),
      relationships: worldState.getRelationships(),
      activeScenario: worldState.getActiveScenario(),
    });

    const providerOutput = await provider.generateTurn({
      listenerIds: participants.map((p) => p.id).filter((id) => id !== speaker.id),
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
    if (scene.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id, false, null, participants
        )
      : parseTagTurn(
          providerOutput.rawText,
          speaker,
          effectiveBase,
          maxBeats,
          speakerState.currentFace,
          data.locations,
          scene.location.id, false, null, participants
        );

    const { characterState: updatedState, clock } =
      worldState.replaceLastGroupAssistantTurn(
        groupKey,
        speaker,
        scene.location.id,
        providerOutput.rawText,
        parsed
      );

    if (parsed.moveSuggestion?.locationId === getPrivateRoomId(speaker.id)) {
      worldState.grantPrivateRoomInvite(speaker.id, parsed.moveSuggestion.locationId);
    }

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
        ...(parsed.innerThought ? { innerThought: parsed.innerThought } : {}),
        estimatedTokens: builtPrompt.estimatedTokens,
        trimmedHistoryCount: builtPrompt.trimmedHistoryCount,
        providerKind: provider.kind,
        model: provider.model,
      },
    };

    return c.json(result);
  });

  const instructions: Record<ChoiceInteraction, string> = {
    reply: "Spoken dialogue ONLY (zero *actions* or stage directions). Give a direct verbal answer, counterpoint, or candid reaction to what they just said.",
    gesture: "Physical body language FIRST — begin every option with a concrete *action* in asterisks (a glance, posture shift, hand movement, stepping closer/back), followed by at most a few brief words or silence. No long speeches.",
    observe: "Point out one specific, concrete detail you actually notice right now — their expression, posture, tone, hands, an item, or something in this room — without reading minds.",
    comfort: "Focus strictly on emotional care and easing pressure: validate what they carry, offer quiet reassurance, or give them breathing room. Warm and unhurried, never lecturing or problem-solving.",
    tease: "Playful banter, dry wit, or lighthearted teasing — playfully poke at a habit, exaggeration, or remark they just made. Must feel wry or mischievous, not earnestly polite.",
    invite: "Explicitly propose going somewhere together (another sector or a quieter spot) OR making a concrete plan to meet later. Leave acceptance and timing open.",
    activity: "Propose doing something concrete and hands-on together RIGHT HERE in this location (sharing food/drink, sparring, tinkering, reading, watching the view, sitting down) using what fits this room.",
    assist: "Jump straight into practical, concrete help — offer to shoulder part of their workload, fetch supplies, fix a problem, or handle a specific task for them right now.",
    discuss: "Dig deeper into the topic — ask a probing follow-up question, challenge an assumption, or offer a fresh perspective/alternative angle.",
    intimate: "Express genuine romantic warmth, personal vulnerability, longing, or closeness grounded in the moment and your Trust — not generic polite care. Match their personality and mood; never assume consent or force physical intimacy if trust or privacy does not fit.",
  };

  // On-demand Arknights-style dialogue choice generator (never mutates history or clock)
  chat.post("/choices", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      interaction?: unknown;
      targetSpeakerId?: string;
      characterId?: string;
      participantIds?: string[];
      isRemoteCall?: boolean;
    } | null;

    const interaction = CHOICE_INTERACTIONS.find((id) => id === body?.interaction);
    if (body?.interaction !== undefined && !interaction) {
      return c.json({ error: "Unknown interaction" }, 400);
    }
    const data = await loadAllGameData(dataRoot);
    const ids =
      Array.isArray(body?.participantIds) && body.participantIds.length > 0
        ? body.participantIds
        : body?.characterId
          ? [body.characterId]
          : [];

    const participants = ids
      .map((id) => data.characters.find((ch) => ch.id === id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch));

    if (participants.length === 0 || participants.length !== ids.length || new Set(ids).size !== ids.length) {
      return c.json({ error: "Missing valid characterId or participantIds" }, 400);
    }

    const isGroup = participants.length > 1;
    const isRemoteCall = Boolean(body?.isRemoteCall) && !isGroup;
    const scene = worldState.getScene(data.characters, data.locations);
    const provider = configManager.getActiveProvider();
    const persona = configManager.getUserPersona();
    const responseLanguage = configManager.getResponseLanguage();
    const activeScenario = worldState.getActiveScenario();

    const history = isGroup
      ? worldState.getGroupChatHistory(makeGroupKey(participants.map((p) => p.id)))
      : worldState.getChatHistory(participants[0]!.id);

    const recentTranscript = history
      .slice(-6)
      .map((entry) => {
        const who =
          entry.role === "user"
            ? persona.name || "Doctor"
            : data.characters.find((ch) => ch.id === (entry.speakerCharacterId ?? entry.characterId))?.name ??
              participants[0]!.name;
        const text =
          entry.beats && entry.beats.length > 0
            ? entry.beats
                .map((b) =>
                  [b.action ? `*${b.action}*` : "", b.dialogue ? `"${b.dialogue}"` : ""]
                    .filter(Boolean)
                    .join(" ")
                )
                .join(" ")
            : stripMindTag(entry.rawText);
        return `${who}: ${text}`;
      })
      .join("\n");

    const castDesc = participants
      .map((p) => `${p.name} (${p.shortDescription})`)
      .join("; ");

    const target = participants.find((p) => p.id === body?.targetSpeakerId);
    if (body?.targetSpeakerId !== undefined && !target) {
      return c.json({ error: "Select a current participant" }, 400);
    }
    if (body?.isRemoteCall && interaction === "gesture") {
      return c.json({ error: "Gestures require an in-person conversation" }, 400);
    }
    const continuity = conversationContext(worldState, scene, participants, recentTranscript, isRemoteCall, undefined, {
      speakerId: target?.id ?? participants[0]?.id,
      userName: persona.name?.trim() || worldState.getPlayerName(),
      allLocations: data.locations,
    });
    const systemPrompt = [
      `Write player options for ${persona.name || "Doctor"} in ${responseLanguage === "th" ? "natural spoken Thai" : "natural English"}.`,
      ...(interaction ? [
        'Only return JSON {"choices":["...","...","..."]}.',
        "Write three distinct first-person player responses to the latest exchange. Vary the approach within this one category.",
        interaction + ": " + instructions[interaction],
        interaction !== "intimate" ? "" : isRemoteCall
          ? "Use words alone to convey closeness over the call."
          : isGroup
            ? "Group conversation. Keep warmth appropriate for everyone present, respect the selected addressee and avoid private disclosures."
            : scene.location.isPrivateRoom || scene.location.id === "doctor_quarters"
              ? "Private conversation. Offer personal words or a gentle request for closeness if welcome."
              : "Public setting. Keep affection discreet and avoid assuming privacy.",
        "Enclose any actions in *asterisks*. Never narrate another character's response or execute a command.",
      ] : [
        'Only return JSON {"choices":["...","...","..."],"interactions":["...","..."]}.',
        "Offer 3 distinct, concise visual novel dialogue choices and two richer first-person interactions. Each interaction combines *an action* with a complete sentence. Vary tone and intent.",
      ]),
      "Ground actions in the current scene. Never invent objects, assume agreement or decide another character's response.",
      isRemoteCall ? "Remote call. Use only verbal interactions or actions on the player's end. No physical contact." : "In person.",
      `Setting: ${scene.location.name} — ${scene.location.description}. Day ${scene.clock.day}, ${scene.clock.formattedTime}.`,
      `Cast: ${castDesc}. Address: ${target?.name ?? "everyone"}.`,
      ...participants.map((p) => {
        const state = worldState.getCharacterState(p);
        const traitSummary = p.attributes.personality.replace(/\s+/g, " ").trim().slice(0, 260);
        return `${p.name}: mood ${state.mood}, trust ${state.trust}/200.${interaction ? " Personality: " + traitSummary : ""}`;
      }),
      activeScenario?.prompt, persona.personality, continuity,
    ].filter(Boolean).join("\n");

    const userName = persona.name?.trim() || worldState.getPlayerName() || "Doctor";
    const addressee = target?.name ?? participants.map((p) => p.name).join(" and ");
    const userPrompt = interaction
      ? [
          recentTranscript ? `Recent conversation:\n${recentTranscript}` : "Opening — no lines yet.",
          `Generate 3 sharply distinct [${interaction.toUpperCase()}] options for ${userName} addressing ${addressee}.`,
          `Strictly embody "${interaction}" (${instructions[interaction]}) — do NOT drift into generic polite replies. Make the 3 options take 3 noticeably different angles (e.g., understated/subtle, direct/candid, bold/expressive).`,
        ].join("\n\n")
      : recentTranscript || "Suggest opening lines.";

    try {
      const raw = await provider.summarize([
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ], 500, 0.85);
      const result = parseOptions(raw);
      if (!result.choices.length && (interaction || !result.interactions.length)) {
        return c.json({ error: "Model did not return usable choices" }, 502);
      }
      return c.json(interaction ? { choices: result.choices } : result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to generate choices" },
        502
      );
    }
  });

  return chat;
}
