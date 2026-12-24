import { deliveryLabel, PlayerDeliverySelector, usePlayerDelivery } from "./PlayerDeliverySelector";
import { resolveFaceSprite } from "@vnplayer/shared";
import { InteractionChoices } from "./InteractionChoices.tsx";
import { MemoryReports } from "./MemoryReports.tsx";
import { Calendar } from "./Calendar.tsx";
import { DialogueText } from "./DialogueText.tsx";
import { Atmosphere, useSpriteLighting } from "./Atmosphere.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ActiveScenario,
  EncounterRecord,
  BaseKey,
  BeatEffect,
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  ComeOverSuggestion,
  FaceKey,
  GroupTurnResult,
  LoadedLocation,
  LocationMoveSuggestion,
  MemoryEntry,
  OpenConversationResult,
  PresentNpc,
  SpritePosition,
  TurnDebugInfo,
  VNBeat,
  WorldClock,
} from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";
import { useAssetPreloader, useAssetUrl } from "../hooks/useAssetPreloader.ts";
import { PromptInspector } from "./drawers/PromptInspector.tsx";

export interface VNStageProps {
  language?: "th" | "en";
  period: WorldClock["period"];
  encounter?: EncounterRecord;
  replay?: boolean;
  npc: PresentNpc;
  initialParticipants?: PresentNpc[];
  presentNpcs: readonly PresentNpc[];
  location: LoadedLocation;
  isRemoteCall?: boolean;
  remoteLocationName?: string | null;
  initialOpenResult?: OpenConversationResult | null;
  activeScenario?: ActiveScenario | null;
  autoStartScenarioPrompt?: string | null;
  saveId?: string;
  isRestored?: boolean;
  moveSuggestionRequest?: {
    nonce: number;
    locationId: string;
    locationName: string;
  } | null;
  onMoveRequestHandled?: () => void;
  onInputLockedChange?: (locked: boolean) => void;
  onParticipantsChange?: (participantIds: string[]) => void;
  onClockUpdate: (clock: WorldClock) => void;
  onAcceptMove: (
    targetLocationId: string,
    companionCharacterIds: string[]
  ) => Promise<void>;
  onAcceptComeOver?: (characterId: string) => Promise<void>;
  onRequestEndScenario?: () => void;
  onLeave: () => void;
}

interface QueuedBeat {
  speakerCharacterId: string;
  beat: VNBeat;
  characterState?: CharacterRuntimeState;
  moveSuggestion?: LocationMoveSuggestion;
}

const GROUP_POSITIONS: Record<number, number[]> = {
  1: [50],
  2: [33, 67],
  3: [22, 50, 78],
};

const SPRITE_POS_TRANSFORM: Record<
  SpritePosition,
  { scale: number; offsetY: number }
> = {
  normal: { scale: 1.0, offsetY: 0 },
  close: { scale: 1.24, offsetY: 9 },
  very_close: { scale: 1.52, offsetY: 18 },
};

const SPRITE_FX_CLASS: Partial<Record<BeatEffect, string>> = {
  emphasis: "ak-fx-emphasis",
  hesitate: "ak-fx-hesitate",
  lean_in: "ak-fx-lean",
  startled: "ak-fx-startled",
  hop: "ak-fx-hop",
  nod: "ak-fx-nod",
  tremble: "ak-fx-tremble",
  lunge: "ak-fx-lunge",
  recoil: "ak-fx-recoil",
};

export function VNStage({
  language,
  period,
  encounter,
  replay = false,
  npc,
  initialParticipants,
  presentNpcs,
  location,
  isRemoteCall = false,
  remoteLocationName = null,
  initialOpenResult = null,
  activeScenario = null,
  autoStartScenarioPrompt = null,
  saveId,
  isRestored = false,
  moveSuggestionRequest = null,
  onMoveRequestHandled,
  onInputLockedChange,
  onParticipantsChange,
  onClockUpdate,
  onAcceptMove,
  onAcceptComeOver,
  onRequestEndScenario,
  onLeave,
}: VNStageProps) {
  const { svgFilter: spriteLightingFilter, spriteStyle: spriteLightingStyle } =
    useSpriteLighting(location, period);
  const isNarratorMode = activeScenario?.mode === "narrator";

  // Active participants on stage (1 = solo, 2-3 = group conversation)
  const startingRoster =
    initialParticipants && initialParticipants.length > 0
      ? initialParticipants
      : [npc];
  const [participants, setParticipants] = useState<PresentNpc[]>(startingRoster);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string>(
    startingRoster[0]!.characterId
  );

  const [charStates, setCharStates] = useState<
    Record<string, CharacterRuntimeState>
  >({});
  const [spriteStates, setSpriteStates] = useState<
    Record<string, { base: BaseKey; face: FaceKey; pos?: SpritePosition }>
  >(() => {
    const init: Record<string, { base: BaseKey; face: FaceKey; pos?: SpritePosition }> = {};
    for (const p of startingRoster) {
      init[p.characterId] = { base: p.base, face: p.face, pos: "normal" };
    }
    return init;
  });
  const [stageShake, setStageShake] = useState<"shake" | "shake_hard" | null>(
    null
  );
  const [spriteFx, setSpriteFx] = useState<{
    characterId: string;
    fx: BeatEffect;
  } | null>(null);

  const [history, setHistory] = useState<ChatHistoryEntry[]>([]);
  const [memory, setMemory] = useState<CharacterMemory>({
    characterId: npc.characterId,
    summary: "",
    lastSummarizedMsgId: 0,
  });
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>([]);
  const [memorySearch, setMemorySearch] = useState("");
  const [unsummarizedCount, setUnsummarizedCount] = useState(0);
  const [summarizeThreshold, setSummarizeThreshold] = useState(12);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [lastDebug, setLastDebug] = useState<TurnDebugInfo | null>(null);

  // Beat playback queue (supports multi-speaker chained turns)
  const [beatQueue, setBeatQueue] = useState<QueuedBeat[]>([]);
  const [beatIndex, setBeatIndex] = useState(0);
  const [observing, setObserving] = useState(!!encounter);
  const joinedId = useRef(replay ? undefined : encounter?.id);
  const assetUrl = useAssetUrl();
  useAssetPreloader(participants, beatQueue, beatIndex);
  const [revealed, setRevealed] = useState(false);
  const finishTyping = useCallback(() => setRevealed(true), []);

  // Input & move state (persist unsent draft across mobile tab reloads)
  const draftKey = `vn.draft:${startingRoster.map((p) => p.characterId).sort().join("+")}`;
  const [input, setInput] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    try {
      if (input) sessionStorage.setItem(draftKey, input);
      else sessionStorage.removeItem(draftKey);
    } catch {
      // ignore storage errors
    }
  }, [draftKey, input]);

  useEffect(() => {
    onParticipantsChange?.(participants.map((p) => p.characterId));
  }, [participants, onParticipantsChange]);
  const [sending, setSending] = useState(false);
  const [moving, setMoving] = useState(false);
  const [pendingMove, setPendingMove] = useState<LocationMoveSuggestion | null>(
    null
  );
  const [pendingComeOver, setPendingComeOver] =
    useState<ComeOverSuggestion | null>(null);
  const [arriving, setArriving] = useState(false);
  const [arrivalBanner, setArrivalBanner] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [chainId, setChainId] = useState("");
  const [reaction, setReaction] = useState<VNBeat["reaction"]>();
  const previousLocation = useRef(location.id);
  useEffect(() => {
    if (previousLocation.current === location.id) return;
    previousLocation.current = location.id;
    setArrivalBanner(`Arrived · ${location.name}`);
    const timer = window.setTimeout(() => setArrivalBanner(null), 3200);
    return () => window.clearTimeout(timer);
  }, [location.id, location.name]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isGroup = !isRemoteCall && participants.length > 1;
  const usesGroupEndpoints = isGroup || isNarratorMode;
  const activeSpeaker =
    participants.find((p) => p.characterId === activeSpeakerId) ??
    participants[0]!;
  const participantIdsKey = participants
    .map((p) => p.characterId)
    .sort()
    .join(",");

  const [delivery, setDelivery] = usePlayerDelivery(
    JSON.stringify([saveId, participantIdsKey, activeScenario?.id, isRemoteCall, isNarratorMode]),
    isRestored, isRemoteCall
  );

  // Nearby NPCs in the same location who aren't in the chat yet (cap group at 3, disabled on remote calls)
  const invitableNpcs =
    !observing && !isRemoteCall && participants.length < 3
      ? presentNpcs.filter(
          (n) => !participants.some((p) => p.characterId === n.characterId)
        )
      : [];

  // Keep primary participant synced when a remote call transitions to a physical PresentNpc
  useEffect(() => {
    setParticipants((prev) =>
      prev.map((p) => (p.characterId === npc.characterId ? npc : p))
    );
  }, [npc]);

  const refreshHistory = useCallback(async (): Promise<ChatHistoryEntry[] | null> => {
    try {
      if (usesGroupEndpoints) {
        const idsParam = participants.map((p) => p.characterId).join(",");
        const res = await fetch(
          `/api/chat/group/history?participants=${encodeURIComponent(idsParam)}`
        );
        if (!res.ok) return null;
        const data = (await res.json()) as {
          history: ChatHistoryEntry[];
          characterStates: Record<string, CharacterRuntimeState>;
        };
        setHistory(data.history);
        setCharStates((prev) => ({ ...prev, ...data.characterStates }));
        setSpriteStates((prev) => {
          const next = { ...prev };
          for (const [id, st] of Object.entries(data.characterStates)) {
            next[id] = {
              base: st.currentBase ?? prev[id]?.base ?? "default",
              face: st.currentFace ?? prev[id]?.face ?? "neutral",
              pos: prev[id]?.pos ?? "normal",
            };
          }
          return next;
        });
        return data.history;
      } else {
        const res = await fetch(
          `/api/chat/history/${encodeURIComponent(activeSpeaker.characterId)}`
        );
        if (!res.ok) return null;
        const data = (await res.json()) as {
          characterState: CharacterRuntimeState;
          history: ChatHistoryEntry[];
          memory?: CharacterMemory;
        };
        setCharStates((prev) => ({
          ...prev,
          [activeSpeaker.characterId]: data.characterState,
        }));
        setHistory(data.history);
        if (data.memory) {
          setMemory(data.memory);
          setMemoryDraft(data.memory.summary);
        }
        setSpriteStates((prev) => ({
          ...prev,
          [activeSpeaker.characterId]: {
            base:
              data.characterState.currentBase ??
              prev[activeSpeaker.characterId]?.base ??
              activeSpeaker.base,
            face: data.characterState.currentFace,
          },
        }));
        return data.history;
      }
    } catch {
      // Non-fatal
      return null;
    }
  }, [participants, usesGroupEndpoints, activeSpeaker.characterId, activeSpeaker.base]);

  const restoreLastBeatFromHistory = useCallback(
    (loadedHistory: readonly ChatHistoryEntry[], roster: readonly PresentNpc[]): boolean => {
      const lastAssistant = [...loadedHistory]
        .reverse()
        .find((e) => e.role === "assistant" && e.beats && e.beats.length > 0);
      if (!lastAssistant?.beats || lastAssistant.beats.length === 0) return false;
      const fallbackNpc = roster[0] ?? npc;
      const speakerId =
        lastAssistant.speakerCharacterId ??
        lastAssistant.characterId ??
        fallbackNpc.characterId;
      const speakerNpc =
        roster.find((p) => p.characterId === speakerId) ?? fallbackNpc;
      const queued: QueuedBeat[] = lastAssistant.beats.map((b) => ({
        speakerCharacterId: speakerId,
        beat: { ...b, fx: undefined, reaction: undefined },
      }));
      const lastIdx = queued.length - 1;
      const lastBeat = queued[lastIdx]!.beat;
      setActiveSpeakerId(speakerId);
      setBeatQueue(queued);
      setBeatIndex(lastIdx);
      setSpriteStates((prev) => ({
        ...prev,
        [speakerId]: {
          base: prev[speakerId]?.base ?? speakerNpc.base,
          face: lastBeat.face,
          pos:
            !isRemoteCall && lastBeat.pos
              ? lastBeat.pos
              : (prev[speakerId]?.pos ?? "normal"),
        },
      }));
      setRevealed(true);
      return true;
    },
    [npc, isRemoteCall]
  );

  // Initial solo opening / resume when first entering VNStage
  useEffect(() => {
    let cancelled = false;
    async function applyOpenData(data: OpenConversationResult) {
      setCharStates((prev) => ({
        ...prev,
        [npc.characterId]: data.characterState,
      }));
      setSpriteStates((prev) => ({
        ...prev,
        [npc.characterId]: {
          base: data.characterState.currentBase ?? npc.base,
          face: data.characterState.currentFace,
        },
      }));
      onClockUpdate(data.clock);
      if (data.debug) setLastDebug(data.debug);

      if (data.beats.length > 0) {
        const queued: QueuedBeat[] = data.beats.map((b) => ({
          speakerCharacterId: npc.characterId,
          beat: data.mode === "resume" ? { ...b, fx: undefined, reaction: undefined } : b,
          characterState: data.characterState,
        }));
        setBeatQueue(queued);
        if (data.mode === "resume") {
          const lastIdx = queued.length - 1;
          const lastBeat = queued[lastIdx]!.beat;
          setBeatIndex(lastIdx);
          setSpriteStates((prev) => ({
            ...prev,
            [npc.characterId]: {
              base: prev[npc.characterId]?.base ?? npc.base,
              face: lastBeat.face,
              pos: !isRemoteCall && lastBeat.pos ? lastBeat.pos : (prev[npc.characterId]?.pos ?? "normal"),
            },
          }));
          setRevealed(true);
        } else {
          setBeatIndex(0);
          setRevealed(false);
          await refreshHistory();
        }
      }
    }

    async function initConversation() {
      if (encounter) {
        setBeatQueue(encounter.transcript.map((line) => {
          const actor = startingRoster.find((p) => p.characterId === line.speaker)!;
          return {
            speakerCharacterId: line.speaker,
            beat: {
              face: resolveFaceSprite(actor.availableFaces, line.face ?? actor.face),
              dialogue: line.text,
            },
          };
        }));
        setBeatIndex(0);
        setRevealed(false);
        return;
      }
      setSending(true);
      try {
        const loadedHistory = await refreshHistory();
        if (cancelled) return;
        if (
          initialOpenResult &&
          initialOpenResult.characterId === npc.characterId
        ) {
          await applyOpenData(initialOpenResult);
          return;
        }
        // Restored session (or returning to an existing Group / Narrator / Scenario thread): resume last beat directly without re-opening
        if (
          (isRestored || (!autoStartScenarioPrompt && (startingRoster.length > 1 || isNarratorMode))) &&
          loadedHistory &&
          loadedHistory.length > 0
        ) {
          if (restoreLastBeatFromHistory(loadedHistory, startingRoster)) {
            return;
          }
        }
        // Multi-character or Narrator Scenario auto-opening (1-3 participants)
        if (autoStartScenarioPrompt && (startingRoster.length > 1 || isNarratorMode)) {
          const groupRes = await fetch("/api/chat/group/turn", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              participantIds: startingRoster.map((p) => p.characterId),
              targetSpeakerId: startingRoster[0]!.characterId,
              isScenarioOpening: true,
              message: isNarratorMode
                ? `[SCENARIO_OPENING] Begin this staged NPC-only scene immediately in-character at ${location.name}. The Doctor is NOT present in this scene. Scenario: ${autoStartScenarioPrompt} Open the scene naturally in 1-2 short beats.`
                : `[SCENARIO_OPENING] Begin this staged scene immediately in-character at ${location.name}. Scenario: ${autoStartScenarioPrompt} Open the scene naturally in 1-2 short beats.`,
            }),
          });
          if (!groupRes.ok || cancelled) return;
          const groupData = (await groupRes.json()) as GroupTurnResult;
          if (cancelled) return;
          onClockUpdate(groupData.clock);
          if (groupData.debug) setLastDebug(groupData.debug);
          const queued: QueuedBeat[] = [];
          for (const turn of groupData.turns) {
            for (const b of turn.beats) {
              queued.push({
                speakerCharacterId: turn.speakerCharacterId,
                beat: b,
                characterState: turn.characterState,
                moveSuggestion: turn.moveSuggestion,
              });
            }
          }
          if (queued.length > 0) {
            setBeatQueue(queued);
            setBeatIndex(0);
            setRevealed(false);
            await refreshHistory();
          }
          return;
        }
        // Never call 1-on-1 Doctor-present /api/chat/open for Narrator Mode or multi-NPC group threads
        if (isNarratorMode || startingRoster.length > 1) {
          return;
        }
        const openRes = await fetch("/api/chat/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: npc.characterId,
            ...(isRemoteCall ? { isRemoteCall: true } : {}),
            ...(autoStartScenarioPrompt
              ? { forceOpening: true, scenarioPrompt: autoStartScenarioPrompt }
              : {}),
          }),
        });
        if (!openRes.ok || cancelled) return;
        const data = (await openRes.json()) as OpenConversationResult;
        if (cancelled) return;
        await applyOpenData(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to open chat");
        }
      } finally {
        if (!cancelled) setSending(false);
      }
    }
    initConversation();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [npc.characterId]);

  // Reload history (and restore that thread's latest beat) whenever group roster changes after mount
  const didMountRosterRef = useRef(false);
  useEffect(() => {
    if (!didMountRosterRef.current) {
      didMountRosterRef.current = true;
      return;
    }
    if (observing) return;
    let cancelled = false;
    void refreshHistory().then((loaded) => {
      if (cancelled || !loaded || loaded.length === 0) return;
      restoreLastBeatFromHistory(loaded, participants);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantIdsKey, observing]);

  const activeQueued = beatQueue[beatIndex] ?? null;
  const activeBeat = activeQueued?.beat ?? null;
  const isTyping = !revealed && Boolean(activeBeat?.action || activeBeat?.dialogue);
  const hasMoreBeats = activeBeat !== null && beatIndex < beatQueue.length - 1;
  const inputLocked = observing || sending || isTyping || hasMoreBeats;

  useEffect(() => {
    onInputLockedChange?.(
      inputLocked || moving || Boolean(pendingMove) || Boolean(pendingComeOver)
    );
  }, [inputLocked, moving, pendingMove, pendingComeOver, onInputLockedChange]);

  useEffect(() => {
    setReaction(undefined);
    const cue = activeBeat?.reaction;
    if (!isGroup || !cue || sending || cue.characterId === activeQueued?.speakerCharacterId ||
      !participants.some((p) => p.characterId === cue.characterId)) return;
    setReaction(cue);
    const timer = window.setTimeout(() => setReaction(undefined), 700);
    return () => window.clearTimeout(timer);
  }, [activeBeat, activeQueued, isGroup, participants, sending]);

  // Apply active queued beat's speaker spotlight, face/base, and mood state
  useEffect(() => {
    if (!activeQueued) return;
    const spId = activeQueued.speakerCharacterId;
    setActiveSpeakerId(spId);
    if (activeQueued.characterState) {
      setCharStates((prev) => ({
        ...prev,
        [spId]: activeQueued.characterState!,
      }));
    }
    setSpriteStates((prev) => {
      const pInfo = participants.find((p) => p.characterId === spId);
      const current = prev[spId] ?? {
        base: pInfo?.base ?? "default",
        face: pInfo?.face ?? "neutral",
        pos: "normal" as SpritePosition,
      };
      return {
        ...prev,
        [spId]: {
          base: activeQueued.beat.base ?? current.base,
          face: activeQueued.beat.face,
          pos: isRemoteCall
            ? "normal"
            : (activeQueued.beat.pos ?? current.pos),
        },
      };
    });

    setSpriteFx(null);
    setStageShake(null);
    const fx = activeQueued.beat.fx;
    if (!fx) return;

    let rafId = 0;
    let clearTimer = 0;
    if (fx === "shake" || fx === "shake_hard") {
      setStageShake(null);
      rafId = window.requestAnimationFrame(() => {
        setStageShake(fx);
        clearTimer = window.setTimeout(() => setStageShake(null), 580);
      });
    } else if (SPRITE_FX_CLASS[fx]) {
      setSpriteFx(null);
      rafId = window.requestAnimationFrame(() => {
        setSpriteFx({ characterId: spId, fx });
        clearTimer = window.setTimeout(() => setSpriteFx(null), 560);
      });
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (clearTimer) window.clearTimeout(clearTimer);
    };
  }, [activeQueued, participants, isRemoteCall]);



  // Auto-focus input ONLY on desktop (fine pointer) so mobile virtual keyboard doesn't block reading
  useEffect(() => {
    if (!inputLocked && !showLog && !showMemory && !showInspector) {
      const isDesktop =
        typeof window !== "undefined" &&
        window.matchMedia("(pointer: fine)").matches &&
        window.innerWidth >= 768;
      if (isDesktop) {
        inputRef.current?.focus();
      }
    }
  }, [inputLocked, showLog, showMemory, showInspector]);

  const handleAdvanceBeat = useCallback(() => {
    if (!activeBeat) return;
    if (isTyping) {
      setRevealed(true);
      return;
    }
    if (hasMoreBeats) {
      setBeatIndex((idx) => idx + 1);
      setRevealed(false);
    }
  }, [activeBeat, isTyping, hasMoreBeats]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (showLog || showMemory || showInspector) return;
      if (e.key !== " " && e.key !== "Enter") return;
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea" || activeTag === "select" || activeTag === "button") return;
      if (isTyping || hasMoreBeats) {
        e.preventDefault();
        handleAdvanceBeat();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLog, showMemory, showInspector, isTyping, hasMoreBeats, handleAdvanceBeat, observing]);

  function handleAddParticipant(nearby: PresentNpc) {
    if (participants.length >= 3) return;
    if (participants.some((p) => p.characterId === nearby.characterId)) return;
    setParticipants((prev) => [...prev, nearby]);
    setSpriteStates((prev) => ({
      ...prev,
      [nearby.characterId]: { base: nearby.base, face: nearby.face },
    }));
  }

  function handleRemoveParticipant(characterId: string) {
    if (participants.length <= 1) return;
    if (target === characterId) setTarget("");
    joinedId.current = undefined;
    const remaining = participants.filter((p) => p.characterId !== characterId);
    setParticipants(remaining);
    if (activeSpeakerId === characterId && remaining[0]) {
      setActiveSpeakerId(remaining[0].characterId);
    }
  }

  function enqueueGroupResult(result: GroupTurnResult) {
    const turns =
      result.turns && result.turns.length > 0
        ? result.turns
        : [
            {
              speakerCharacterId: result.speakerCharacterId,
              speakerName: result.speakerName,
              beats: result.beats,
              characterState: result.characterState,
              moveSuggestion: result.moveSuggestion,
              rawOutput: result.rawOutput,
            },
          ];

    const queued: QueuedBeat[] = [];
    let latestMove: LocationMoveSuggestion | null = null;
    for (const t of turns) {
      if (t.moveSuggestion) latestMove = t.moveSuggestion;
      for (const b of t.beats) {
        queued.push({
          speakerCharacterId: t.speakerCharacterId,
          beat: b,
          characterState: t.characterState,
          moveSuggestion: t.moveSuggestion,
        });
      }
    }

    if (queued[0]) {
      setActiveSpeakerId(queued[0].speakerCharacterId);
    }
    if (result.debug) setLastDebug(result.debug);
    setPendingMove(latestMove);
    onClockUpdate(result.clock);
    setBeatQueue(queued);
    setBeatIndex(0);
    setRevealed(false);
  }

  async function sendMessageText(
    rawMessage: string,
    options?: { requestedMoveLocationId?: string }
  ) {
    const trimmed = rawMessage.trim();
    const cues = !isNarratorMode && (delivery.mood || delivery.expression) ? delivery : undefined;
    if (!trimmed || inputLocked) return;

    setSending(true);
    setError(null);
    setPendingMove(null);
    setPendingComeOver(null);
    setArrivalBanner(null);
    setInput("");

    try {
      if (usesGroupEndpoints) {
        // getRandomValues also works on phones using a local HTTP address.
        const requestId = crypto.getRandomValues(new Uint32Array(4)).join("-");
        setChainId(requestId);
        const res = await fetch("/api/chat/group/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            participantIds: participants.map((p) => p.characterId),
            message: trimmed,
            delivery: cues,
            encounterId: joinedId.current,
            targetSpeakerId: target || undefined,
            chainId: requestId,
            lastSpeakerId: activeSpeakerId,
            ...(options?.requestedMoveLocationId
              ? { requestedMoveLocationId: options.requestedMoveLocationId }
              : {}),
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Group turn failed (${res.status})`);
        }
        const result = (await res.json()) as GroupTurnResult;
        joinedId.current = undefined;
        setTarget("");
        enqueueGroupResult(result);
        await refreshHistory();
      } else {
        const res = await fetch("/api/chat/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: activeSpeaker.characterId,
            message: trimmed,
            delivery: cues,
            ...(isRemoteCall ? { isRemoteCall: true } : {}),
            ...(options?.requestedMoveLocationId
              ? { requestedMoveLocationId: options.requestedMoveLocationId }
              : {}),
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Turn failed (${res.status})`);
        }
        const result = (await res.json()) as ChatTurnResult;
        setCharStates((prev) => ({
          ...prev,
          [activeSpeaker.characterId]: result.characterState,
        }));
        if (result.debug) setLastDebug(result.debug);
        setPendingMove(result.moveSuggestion ?? null);
        setPendingComeOver(result.comeOverSuggestion ?? null);
        onClockUpdate(result.clock);
        setBeatQueue(
          result.beats.map((b) => ({
            speakerCharacterId: activeSpeaker.characterId,
            beat: b,
            characterState: result.characterState,
          }))
        );
        setBeatIndex(0);
        setRevealed(false);
        await refreshHistory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
      setInput(trimmed);
    } finally {
      setChainId("");
      setSending(false);
    }
  }

  const lastMoveRequestNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!moveSuggestionRequest) return;
    if (moveSuggestionRequest.nonce === lastMoveRequestNonceRef.current) return;
    lastMoveRequestNonceRef.current = moveSuggestionRequest.nonce;
    onMoveRequestHandled?.();
    if (inputLocked) return;
    const suggestionText =
      language === "th"
        ? `ไปที่${moveSuggestionRequest.locationName}กันไหม`
        : `Want to head over to ${moveSuggestionRequest.locationName}?`;
    void sendMessageText(suggestionText, {
      requestedMoveLocationId: moveSuggestionRequest.locationId,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveSuggestionRequest]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    await sendMessageText(input);
  }

  async function handleConfirmComeOver() {
    if (!pendingComeOver || !onAcceptComeOver || arriving) return;
    const targetCharId = activeSpeaker.characterId;
    const targetCharName = activeSpeaker.name;
    setArriving(true);
    setSending(true);
    setError(null);
    setPendingComeOver(null);
    try {
      await onAcceptComeOver(targetCharId);
      setArrivalBanner(`${targetCharName} has arrived at ${location.name}.`);

      // Generate an in-person arrival talk after the hologram transitions to physical presence
      const arriveRes = await fetch("/api/chat/arrive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: targetCharId }),
      });
      if (arriveRes.ok) {
        const data = (await arriveRes.json()) as OpenConversationResult;
        setCharStates((prev) => ({
          ...prev,
          [targetCharId]: data.characterState,
        }));
        setSpriteStates((prev) => ({
          ...prev,
          [targetCharId]: {
            base: data.characterState.currentBase ?? prev[targetCharId]?.base ?? npc.base,
            face: data.characterState.currentFace,
          },
        }));
        if (data.debug) setLastDebug(data.debug);
        onClockUpdate(data.clock);
        if (data.beats.length > 0) {
          setBeatQueue(
            data.beats.map((b) => ({
              speakerCharacterId: targetCharId,
              beat: b,
              characterState: data.characterState,
            }))
          );
          setBeatIndex(0);
          setRevealed(false);
        }
        await refreshHistory();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to bring operator over"
      );
    } finally {
      setArriving(false);
      setSending(false);
    }
  }

  async function handleNpcExchange(targetSpeakerId?: string) {
    if (!usesGroupEndpoints || inputLocked) return;
    setSending(true);
    setError(null);
    setPendingMove(null);
    try {
      const res = await fetch("/api/chat/group/continue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: participants.map((p) => p.characterId),
          lastSpeakerId: activeSpeakerId,
          ...(targetSpeakerId ? { targetSpeakerId } : {}),
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(errBody?.error ?? `Continue failed (${res.status})`);
      }
      const result = (await res.json()) as GroupTurnResult;
      enqueueGroupResult(result);
      await refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "NPC exchange failed");
    } finally {
      setSending(false);
    }
  }

  async function handleRegenerate() {
    if (sending || history.length === 0) return;
    setSending(true);
    setError(null);
    setPendingMove(null);
    setPendingComeOver(null);
    try {
      if (usesGroupEndpoints) {
        const res = await fetch("/api/chat/group/regenerate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            participantIds: participants.map((p) => p.characterId),
            speakerCharacterId: activeSpeakerId,
          }),
        });
        if (!res.ok) throw new Error(`Regenerate failed (${res.status})`);
        const result = (await res.json()) as GroupTurnResult;
        enqueueGroupResult(result);
        await refreshHistory();
      } else {
        const res = await fetch("/api/chat/regenerate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: activeSpeaker.characterId,
            ...(isRemoteCall ? { isRemoteCall: true } : {}),
          }),
        });
        if (!res.ok) throw new Error(`Regenerate failed (${res.status})`);
        const result = (await res.json()) as ChatTurnResult;
        setCharStates((prev) => ({
          ...prev,
          [activeSpeaker.characterId]: result.characterState,
        }));
        if (result.debug) setLastDebug(result.debug);
        setPendingMove(result.moveSuggestion ?? null);
        setPendingComeOver(result.comeOverSuggestion ?? null);
        onClockUpdate(result.clock);
        setBeatQueue(
          result.beats.map((b) => ({
            speakerCharacterId: activeSpeaker.characterId,
            beat: b,
            characterState: result.characterState,
          }))
        );
        setBeatIndex(0);
        setRevealed(false);
        await refreshHistory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Regenerate failed");
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteLast() {
    if (sending || history.length === 0 || usesGroupEndpoints) return;
    const res = await fetch(
      `/api/chat/last/${encodeURIComponent(activeSpeaker.characterId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      await refreshHistory();
    }
  }

  const loadMemoryDetails = useCallback(
    async (charId: string, query = "") => {
      try {
        const res = await fetch(
          `/api/chat/memory/${encodeURIComponent(charId)}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          memory: CharacterMemory;
          entries: MemoryEntry[];
          unsummarizedCount: number;
          summarizeThreshold: number;
        };
        setMemory(data.memory);
        setMemoryDraft(data.memory.summary);
        setUnsummarizedCount(data.unsummarizedCount);
        setSummarizeThreshold(data.summarizeThreshold);

        if (query.trim()) {
          const searchRes = await fetch(
            `/api/chat/memory/${encodeURIComponent(charId)}/entries?q=${encodeURIComponent(query.trim())}`
          );
          if (searchRes.ok) {
            const sData = (await searchRes.json()) as { entries: MemoryEntry[] };
            setMemoryEntries(sData.entries);
            return;
          }
        }
        setMemoryEntries(data.entries);
      } catch {
        // Non-fatal
      }
    },
    []
  );

  async function handleDeleteMemoryEntry(entryId: number) {
    const res = await fetch(`/api/chat/memory/entry/${entryId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMemoryEntries((prev) => prev.filter((e) => e.id !== entryId));
    }
  }

  async function handleSaveMemory() {
    setMemoryBusy(true);
    setMemoryNotice(null);
    try {
      const res = await fetch(
        `/api/chat/memory/${encodeURIComponent(activeSpeaker.characterId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ summary: memoryDraft }),
        }
      );
      if (!res.ok) throw new Error("Failed to save memory");
      const data = (await res.json()) as { memory: CharacterMemory };
      setMemory(data.memory);
      setMemoryNotice("Timeline memory saved.");
    } catch (err) {
      setMemoryNotice(err instanceof Error ? err.message : "Save failed");
    } finally {
      setMemoryBusy(false);
    }
  }

  async function handleSummarizeNow() {
    setMemoryBusy(true);
    setMemoryNotice(null);
    try {
      const res = await fetch(
        `/api/chat/summarize/${encodeURIComponent(activeSpeaker.characterId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keepRecent: 4 }),
        }
      );
      const data = (await res.json()) as {
        memory?: CharacterMemory;
        summarizedCount?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Summarize failed");
      if (data.memory) {
        setMemory(data.memory);
        setMemoryDraft(data.memory.summary);
      }
      await loadMemoryDetails(activeSpeaker.characterId, memorySearch);
      setMemoryNotice(
        data.summarizedCount
          ? `Summarized ${data.summarizedCount} older message(s) into memory.`
          : data.message ?? "Nothing new to summarize."
      );
    } catch (err) {
      setMemoryNotice(err instanceof Error ? err.message : "Summarize failed");
    } finally {
      setMemoryBusy(false);
    }
  }

  const activeState = charStates[activeSpeaker.characterId];
  const moodLabel = activeState?.mood ?? activeSpeaker.mood;
  const trustVal = activeState?.trust;
  const positions = GROUP_POSITIONS[participants.length] ?? [50];

  const otherParticipants = participants.filter(
    (p) => p.characterId !== activeSpeakerId
  );

  return (
    <div className="relative h-[100dvh] w-screen flex flex-col overflow-hidden bg-[#0a0c10]">
      {/* Dimmed Location Background */}
      <img
        src={assetUrl(location.backgroundUrl)}
        fetchPriority="high"
        alt={location.name}
        className={`absolute inset-0 h-full w-full object-cover scale-105 blur-[1.5px] brightness-75 ${
          stageShake === "shake_hard"
            ? "ak-fx-shake-hard"
            : stageShake === "shake"
              ? "ak-fx-shake"
              : ""
        }`}
      />
      <Atmosphere location={location} period={period} />
      {spriteLightingFilter}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/60" />

      {/* Top-Right Monochrome Cutscene Icon Bar (Log, Memory, Inspect, Leave) */}
      <div className="fixed top-3 right-3 sm:top-4 sm:right-5 z-40 flex flex-col sm:flex-row items-end sm:items-center gap-2.5 sm:gap-4 text-white/85">
        {observing ? (
          <span className="bg-black/75 px-3 py-2 font-mono text-xs tracking-widest text-cyan-200">
            {replay ? (language === "th" ? "ฟังซ้ำ" : "REPLAY") : (language === "th" ? "กำลังฟัง" : "LISTENING")}
          </span>
        ) : <>
        {/* LOG Icon (Arknights speech-bubble style) */}
        <button
          type="button"
          onClick={() => setShowLog(true)}
          title={`Conversation Log (${history.length})`}
          aria-label="Conversation Log"
          className="group relative flex h-9 w-9 items-center justify-center text-white/80 transition hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
          >
            <path d="M3 5h18v12H9l-4 3v-3H3V5z" />
            <circle cx="8.5" cy="11" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="12" cy="11" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="15.5" cy="11" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </button>

        {/* MEMORY Icon */}
        <button
          type="button"
          onClick={() => {
            setMemoryNotice(null);
            setMemorySearch("");
            setShowMemory(true);
            loadMemoryDetails(activeSpeaker.characterId);
          }}
          title="Timeline Memory & Recall"
          aria-label="Timeline Memory"
          className="group relative flex h-9 w-9 items-center justify-center text-white/80 transition hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
          >
            <path d="M4 5h16v14H4z" />
            <path d="M8 9h8M8 13h8M8 16h5" />
          </svg>
        </button>

        {/* INSPECT Icon (subtle prompt debug) */}
        <button
          type="button"
          onClick={() => setShowInspector(true)}
          title="PRTS Prompt Inspector"
          aria-label="Prompt Inspector"
          className="group relative flex h-9 w-9 items-center justify-center text-white/60 transition hover:text-cyan-300 cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            className="h-5 w-5 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
          >
            <polyline points="8 7 3 12 8 17" />
            <polyline points="16 7 21 12 16 17" />
            <line x1="13.5" y1="5" x2="10.5" y2="19" />
          </svg>
        </button>

        {/* END SCENARIO Button (when Scenario Mode is active) */}
        {activeScenario && onRequestEndScenario && (
          <button
            type="button"
            onClick={onRequestEndScenario}
            title={
              isNarratorMode
                ? "End Narrator Scene and save operator memories"
                : "End Scenario Mode and return operators to normal routines"
            }
            className="flex h-8 items-center gap-1 border border-amber-400/65 bg-amber-950/75 px-2.5 font-mono text-[10px] font-bold tracking-[0.16em] text-amber-200 uppercase backdrop-blur-md transition hover:border-rose-400 hover:bg-rose-950/80 hover:text-rose-200 cursor-pointer"
          >
            {isNarratorMode ? "END NARRATOR" : "END"}
          </button>
        )}

        </>}
        {/* LEAVE / END CALL Icon */}
        <button
          type="button"
          onClick={onLeave}
          title={
            isRemoteCall
              ? "End Comms Call"
              : isGroup || activeScenario
                ? "Step Back to Room (Conversation Stays Resumable)"
                : "Leave Conversation"
          }
          aria-label={
            isRemoteCall
              ? "End Comms Call"
              : isGroup || activeScenario
                ? "Step Back to Room"
                : "Leave Conversation"
          }
          className="group relative flex h-9 w-9 items-center justify-center text-white/80 transition hover:text-rose-300 cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
          >
            <path d="M9 21H5V3h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
        </button>
      </div>

      {/* Top-Center PRTS Remote Comms Banner (when on a long-distance call) */}
      {isRemoteCall && (
        <div className="fixed top-[4.75rem] sm:top-4 left-1/2 z-40 -translate-x-1/2 max-w-[94vw] flex flex-wrap items-center justify-center gap-2 border border-cyan-400/50 bg-black/80 px-3.5 py-1.5 font-mono text-[11px] shadow-[0_0_24px_rgba(34,211,238,0.2)] backdrop-blur-md">
          <span className="inline-flex items-center gap-1.5 text-cyan-300 uppercase tracking-wider font-semibold">
            <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
            PRTS // REMOTE COMMS
          </span>
          <span className="text-neutral-400 uppercase tracking-wider">
            · {remoteLocationName || "OFF-DUTY / AWAY"}
          </span>
          {onAcceptComeOver && !inputLocked && !pendingComeOver && (
            <button
              type="button"
              onClick={() =>
                sendMessageText(
                  `Could you come over to ${location.name} to meet me in person?`
                )
              }
              className="border border-cyan-400/60 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-200 hover:border-cyan-300 hover:bg-cyan-500/30 transition cursor-pointer"
            >
              ASK TO COME OVER
            </button>
          )}
        </div>
      )}

      {/* Brief Arrival Notice after transitioning from call to physical presence */}
      {!isRemoteCall && arrivalBanner && (
        <div className="fixed top-[4.75rem] sm:top-4 left-1/2 z-40 -translate-x-1/2 border border-emerald-400/50 bg-black/80 px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-200 shadow-xl backdrop-blur-md">
          {arrivalBanner}
        </div>
      )}

      {/* Top-Center Group Roster / Nearby Invite Bar (only when 2+ NPCs are here or in group) */}
      {(invitableNpcs.length > 0 || isGroup) && (
        <div className="fixed top-[4.75rem] sm:top-4 left-1/2 z-40 -translate-x-1/2 max-w-[94vw] flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar border border-white/15 bg-black/75 px-3 py-1.5 font-mono text-[11px] shadow-xl backdrop-blur-md">
          {participants.map((p) => {
            const isSpeaking = p.characterId === activeSpeakerId;
            return (
              <span
                key={p.characterId}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-0.5 uppercase tracking-wider ${
                  isSpeaking
                    ? "bg-cyan-500/20 border border-cyan-400/70 text-cyan-200 font-semibold"
                    : "bg-white/5 border border-white/10 text-neutral-300"
                }`}
              >
                {p.name}
                {!observing && participants.length > 1 && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => handleRemoveParticipant(p.characterId)}
                    title={`Remove ${p.name} from chat`}
                    className="ml-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </span>
            );
          })}

          {invitableNpcs.map((nearby) => (
            <button
              key={nearby.characterId}
              type="button"
              disabled={sending}
              onClick={() => handleAddParticipant(nearby)}
              className="shrink-0 border border-emerald-400/45 bg-emerald-950/50 px-2.5 py-0.5 uppercase tracking-wider text-emerald-200 hover:border-emerald-300 hover:bg-emerald-900/60 transition cursor-pointer"
            >
              + {nearby.name}
            </button>
          ))}
        </div>
      )}

      {/* Close-Up Half-Body / 2/3 Multi-Sprite Stage (1-3 NPCs side-by-side with Speaker Spotlight) */}
      <div
        className={`pointer-events-none absolute inset-0 z-20 overflow-hidden ${
          stageShake === "shake_hard"
            ? "ak-fx-shake-hard"
            : stageShake === "shake"
              ? "ak-fx-shake"
              : ""
        }`}
      >
        {participants.map((p, idx) => {
          const leftPct = positions[idx] ?? 50;
          const isSpeaking = p.characterId === activeSpeakerId;
          const sp = spriteStates[p.characterId] ?? {
            base: p.base,
            face: p.face,
            pos: "normal" as SpritePosition,
          };
          const posMod = isRemoteCall
            ? SPRITE_POS_TRANSFORM.normal
            : (SPRITE_POS_TRANSFORM[sp.pos ?? "normal"] ??
              SPRITE_POS_TRANSFORM.normal);
          const listening = reaction?.characterId === p.characterId ? reaction : undefined;
          const activeMotionClass = listening?.fx ? SPRITE_FX_CLASS[listening.fx] :
            spriteFx && spriteFx.characterId === p.characterId
              ? (SPRITE_FX_CLASS[spriteFx.fx] ?? "")
              : "";
          const sizeClass =
            participants.length === 1
              ? "h-[min(112dvh,148vw)] w-[min(112dvh,148vw)] sm:h-[112dvh] sm:w-[112dvh]"
              : participants.length === 2
                ? "h-[min(98dvh,124vw)] w-[min(98dvh,124vw)] sm:h-[104dvh] sm:w-[104dvh]"
                : "h-[min(88dvh,108vw)] w-[min(88dvh,108vw)] sm:h-[94dvh] sm:w-[94dvh]";
          const focusScale = isGroup ? (isSpeaking ? 1.03 : 0.94) : 1;

          return (
            <div
              key={p.characterId}
              style={{
                left: `${leftPct}%`,
                top: "50%",
                zIndex: isSpeaking ? 25 : 15 + idx,
                transform: `translate(calc(-50% + ${p.spriteOffsetX || 0}%), calc(-34% + ${(p.spriteOffsetY || 0) + posMod.offsetY}%)) scale(${(p.spriteScale || 1) * focusScale * posMod.scale})`,
                transformOrigin: "center center",
              }}
              className={`absolute transition-all duration-500 ease-out ${
                isRemoteCall
                  ? "ak-hologram-sprite"
                  : isGroup && !isSpeaking && !listening
                    ? "brightness-[0.6] saturate-75"
                    : "brightness-100"
              }`}
            >
              <div
                className={activeMotionClass}
                style={isRemoteCall ? undefined : spriteLightingStyle}
              >
                <SpriteRenderer
                  idle
                  paused={Boolean(activeMotionClass)}
                  characterId={p.characterId}
                  availableBases={p.availableBases}
                  availableFaces={p.availableFaces}
                  base={sp.base}
                  face={listening?.face ?? sp.face}
                  animateOnChange={!isGroup}
                  alt={p.name}
                  className={`${sizeClass} max-w-none drop-shadow-[0_18px_36px_rgba(0,0,0,0.75)]`}
                />
                {isRemoteCall && (
                  <div
                    aria-hidden="true"
                    className="ak-hologram-scanlines pointer-events-none absolute inset-0 z-30"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Centered Arknights Choice-Bar Come-Over Confirmation Overlay (Remote Call) */}
      {isRemoteCall &&
        pendingComeOver &&
        !isTyping &&
        !hasMoreBeats &&
        !sending && (
          <div className="fixed inset-x-0 top-1/2 z-40 -translate-y-1/2 flex flex-col items-center gap-3 px-4 sm:px-8">
            {pendingComeOver.reason && (
              <div className="max-w-2xl bg-black/80 border-x border-cyan-400/50 px-4 py-1 text-center text-xs italic text-cyan-100 backdrop-blur-sm">
                {activeSpeaker.name}: “{pendingComeOver.reason}”
              </div>
            )}

            <button
              type="button"
              disabled={arriving}
              onClick={handleConfirmComeOver}
              className="ak-choice-bar w-full max-w-2xl px-6 py-3 sm:py-3.5 text-center text-sm sm:text-base font-normal tracking-wide text-neutral-100 transition hover:text-white disabled:opacity-50 cursor-pointer"
            >
              {arriving
                ? `Waiting for ${activeSpeaker.name} to arrive...`
                : `Let ${activeSpeaker.name} come to ${location.name} (+10m)`}
            </button>

            <button
              type="button"
              disabled={arriving}
              onClick={() => setPendingComeOver(null)}
              className="ak-choice-bar w-full max-w-2xl px-6 py-3 sm:py-3.5 text-center text-sm sm:text-base font-normal tracking-wide text-neutral-300 transition hover:bg-neutral-800/90 hover:border-white hover:text-white disabled:opacity-50 cursor-pointer"
            >
              Keep talking on comms for now
            </button>
          </div>
        )}

      {/* Centered Arknights Choice-Bar Move Suggestion Overlay */}
      {pendingMove && !isTyping && !hasMoreBeats && !sending && (
        <div className="fixed inset-x-0 top-1/2 z-40 -translate-y-1/2 flex flex-col items-center gap-3 px-4 sm:px-8">
          {pendingMove.reason && (
            <div className="max-w-2xl bg-black/75 border-x border-white/30 px-4 py-1 text-center text-xs italic text-neutral-300 backdrop-blur-sm">
              {activeSpeaker.name}: “{pendingMove.reason}”
            </div>
          )}

          <button
            type="button"
            disabled={moving}
            onClick={async () => {
              setMoving(true);
              try {
                await onAcceptMove(
                  pendingMove.locationId,
                  participants.map((p) => p.characterId)
                );
                setPendingMove(null);
              } finally {
                setMoving(false);
              }
            }}
            className="ak-choice-bar w-full max-w-2xl px-6 py-3 sm:py-3.5 text-center text-sm sm:text-base font-normal tracking-wide text-white transition hover:bg-neutral-800/90 hover:border-white disabled:opacity-50 cursor-pointer"
          >
            {moving
              ? "Relocating..."
              : isRemoteCall
                ? `Head over to ${pendingMove.locationName} to meet ${activeSpeaker.name} (+10m)`
                : `Go to ${pendingMove.locationName} with ${activeSpeaker.name} (+10m)`}
          </button>

          <button
            type="button"
            disabled={moving}
            onClick={() => setPendingMove(null)}
            className="ak-choice-bar w-full max-w-2xl px-6 py-3 sm:py-3.5 text-center text-sm sm:text-base font-normal tracking-wide text-neutral-300 transition hover:bg-neutral-800/90 hover:border-white hover:text-white disabled:opacity-50 cursor-pointer"
          >
            {isRemoteCall ? "Keep talking on comms for now" : "Stay here for now"}
          </button>
        </div>
      )}

      {/* Spacer pushes Dialogue Gradient Bar cleanly to bottom */}
      <div className="flex-1" />

      {/* Bottom Full-Width Arknights Black Bar (Two-Part: Upward Fade Gradient + Solid Black from Name Down) */}
      <div className="relative z-30 w-full">
        {/* Part 1: Smooth Transparent-to-Black Gradient Above the Character Name */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-10 sm:h-24 w-full bg-gradient-to-t from-black/90 sm:from-black via-black/65 sm:via-black/75 to-transparent"
        />

        {/* Part 2: Pure Black Band Starting at Character Name Down to Bottom */}
        <div className="w-full bg-black/90 sm:bg-black pt-1.5 sm:pt-3 pb-[calc(0.65rem+env(safe-area-inset-bottom))] sm:pb-6 px-3.5 sm:px-8">
          <div className="mx-auto w-full max-w-5xl space-y-2 sm:space-y-3">
            {error && (
              <div className="border border-rose-500/60 border-l-4 border-l-rose-500 bg-black/90 px-4 py-2 font-mono text-xs text-rose-200">
                ALERT // {error}
              </div>
            )}

            {/* NPC <-> NPC Exchange Controls (Group Mode) */}
            {chainId && <button type="button" className="border border-white/25 bg-black/75 px-3 py-1 text-xs text-white"
              onClick={async () => {
                const res = await fetch("/api/chat/group/stop/" + chainId, { method: "POST" }).catch(() => null);
                if (res?.ok) setChainId("");
              }}>Stop after this speaker</button>}
            {!observing && isGroup && !isTyping && !hasMoreBeats && !sending && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <select aria-label="Address next message to" value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="border border-cyan-300/50 bg-black/90 px-2 py-1 text-xs text-cyan-100">
                  <option value="">To · Everyone</option>
                  {participants.map((p) => <option key={p.characterId} value={p.characterId}>To · {p.name}</option>)}
                </select>
                {otherParticipants.map((other) => (
                  <button
                    key={other.characterId}
                    type="button"
                    onClick={() => handleNpcExchange(other.characterId)}
                    className="border border-white/25 bg-black/75 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-neutral-200 hover:border-cyan-400 hover:text-cyan-200 transition cursor-pointer"
                  >
                    ▸ Let {other.name} Reply
                  </button>
                ))}
              </div>
            )}

            {/* Mobile Compact Speaker Header (full width for dialogue below) */}
            <div className="flex sm:hidden items-center justify-between gap-2 select-none">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="truncate text-sm font-semibold tracking-wide text-neutral-300">
                  {activeSpeaker.name}
                </span>
                <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                  {moodLabel}
                </span>
                {typeof trustVal === "number" && (
                  <span className="shrink-0 font-mono text-[10px] text-cyan-400/80">
                    TRUST {trustVal}%
                  </span>
                )}
              </div>
              <div className="shrink-0 flex items-center gap-2">
                {beatQueue.length > 1 && (isTyping || hasMoreBeats) && (
                  <span className="font-mono text-[10px] text-neutral-500">
                    {beatIndex + 1}/{beatQueue.length}
                  </span>
                )}
                <button
                  type="button"
                  hidden={observing}
                  disabled={sending || history.length === 0}
                  onClick={handleRegenerate}
                  title="Regenerate last response"
                  aria-label="Regenerate last response"
                  className="flex h-7 w-7 items-center justify-center border border-white/15 bg-white/[0.04] text-neutral-300 transition hover:border-cyan-400/75 hover:bg-white/10 hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                    className="h-3.5 w-3.5"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Arknights Dialogue Row: Desktop = Left Name | Center Text + Input | Right Regen; Mobile = Full-Width Text + Input */}
            <div className="flex items-start gap-3 sm:gap-6">
              {/* Left Column: Character Name (desktop only) */}
              <div className="hidden sm:block w-36 shrink-0 pt-0.5 text-right select-none">
                <div className="truncate text-lg font-medium tracking-wide text-neutral-400">
                  {activeSpeaker.name}
                </div>
                <div className="mt-0.5 flex flex-col items-end gap-0.5 font-mono text-[10px] text-neutral-500">
                  <span className="uppercase tracking-wider">{moodLabel}</span>
                  {typeof trustVal === "number" && (
                    <span className="text-cyan-400/80">TRUST {trustVal}%</span>
                  )}
                </div>
              </div>

              {/* Main Column: Character Text + Integrated Input Directly Below */}
              <div className="flex-1 min-w-0 space-y-2 sm:space-y-3.5">
                {/* Clickable Dialogue Text Area (capped & scrollable on mobile so sprite stays visible) */}
                <DialogueText
                  key={beatIndex}
                  activeBeat={activeBeat}
                  suspended={showLog || showMemory || showInspector}
                  speaker={activeSpeaker.name}
                  sending={sending}
                  isTyping={isTyping}
                  hasMoreBeats={hasMoreBeats}
                  onComplete={finishTyping}
                  handleAdvanceBeat={handleAdvanceBeat}
                />

                {/* Integrated Player Input Directly Below Character Text */}
                {!inputLocked && beatQueue.some((entry) => entry.beat.proposalId) && (
                  <Calendar thai={language === "th"} proposalId={beatQueue.find((entry) => entry.beat.proposalId)?.beat.proposalId}
                    onSuggest={(text) => {
                      setInput((draft) => draft ? draft + " " + text : text);
                      inputRef.current?.focus();
                    }} />
                )}
                {observing ? (
                  <div className="flex items-center gap-2 border-t border-white/15 pt-2 text-sm text-cyan-100">
                    <button type="button" disabled={!beatIndex}
                      className="cursor-pointer border border-white/20 px-4 py-2 disabled:opacity-30"
                      onClick={() => { setBeatIndex((i) => Math.max(0, i - 1)); setRevealed(true); }}>
                      {language === "th" ? "ก่อนหน้า" : "Back"}
                    </button>
                    {isTyping || hasMoreBeats ? (
                      <button type="button" className="ak-choice-bar flex-1 cursor-pointer py-2 text-neutral-100 hover:text-white"
                        onClick={handleAdvanceBeat}>
                        {isTyping ? (language === "th" ? "แสดงทั้งหมด" : "Reveal") : (language === "th" ? "ถัดไป" : "Next")}
                      </button>
                    ) : (
                      <button type="button" className="ak-choice-bar flex-1 cursor-pointer py-2 text-neutral-100 hover:text-white"
                        onClick={replay ? onLeave : () => setObserving(false)}>
                        {replay ? (language === "th" ? "เสร็จสิ้น" : "Done") : (language === "th" ? "เข้าร่วม" : "Join")}
                      </button>
                    )}
                  </div>
                ) : <>
                  {!isNarratorMode && <PlayerDeliverySelector value={delivery} change={setDelivery}
                    thai={language === "th"} voiceOnly={isRemoteCall} disabled={sending} />}
                  <form
                  onSubmit={(e) => {
                    if (isNarratorMode && !input.trim()) {
                      e.preventDefault();
                      handleNpcExchange(target || undefined);
                      return;
                    }
                    handleSend(e);
                  }}
                  className="flex items-center gap-2 border-t border-white/15 pt-2 sm:pt-3"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    disabled={inputLocked}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      inputLocked
                        ? hasMoreBeats
                          ? "Tap text to continue..."
                          : "Waiting..."
                        : isNarratorMode
                          ? "Direct the scene as Narrator (or press NEXT to let them continue)..."
                          : isRemoteCall
                            ? `Transmit to ${activeSpeaker.name} over PRTS comms...`
                            : isGroup
                              ? `Respond to ${participants.map((p) => p.name).join(" & ")}...`
                              : `Respond to ${activeSpeaker.name}...`
                    }
                    className="flex-1 min-w-0 bg-white/[0.05] border border-white/15 px-3 sm:px-4 py-1.5 sm:py-2 text-base sm:text-sm text-white placeholder-neutral-500 transition focus:border-cyan-400/80 focus:bg-white/[0.08] focus:outline-none disabled:opacity-50"
                  />
                  {!isNarratorMode && (
                    <InteractionChoices
                      key={JSON.stringify([sending, participantIdsKey, target, location.id, period, language, activeScenario?.id, isRemoteCall])}
                      disabled={inputLocked || !!pendingMove || !!pendingComeOver}
                      language={language}
                      characterId={activeSpeaker.characterId}
                      participantIds={isGroup ? participants.map((p) => p.characterId) : undefined}
                      targetSpeakerId={target || undefined}
                      targetName={participants.find((p) => p.characterId === target)?.name}
                      isRemoteCall={isRemoteCall}
                      onSend={sendMessageText}
                    />
                  )}
                  {isNarratorMode && (
                    <button
                      type="button"
                      disabled={inputLocked}
                      onClick={() => handleNpcExchange(target || undefined)}
                      title="Let the next operator continue the scene"
                      className="shrink-0 border border-amber-400/50 bg-amber-500/15 px-3 sm:px-4 py-1.5 sm:py-2 font-mono text-xs font-semibold tracking-widest text-amber-200 uppercase transition hover:border-amber-300 hover:bg-amber-500/25 hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      NEXT
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={inputLocked || !input.trim()}
                    className="shrink-0 border border-white/25 bg-white/10 px-3.5 sm:px-5 py-1.5 sm:py-2 font-mono text-xs font-semibold tracking-widest text-white uppercase transition hover:border-cyan-400 hover:bg-cyan-500/20 hover:text-cyan-200 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isNarratorMode ? "DIRECT" : "SEND"}
                  </button>
                </form></>}
              </div>

              {/* Right Column: Regen Button & Beat Counter (desktop only) */}
              <div className="hidden sm:flex shrink-0 flex-col items-center gap-2 pt-0.5">
                <button
                  type="button"
                  hidden={observing}
                  disabled={sending || history.length === 0}
                  onClick={handleRegenerate}
                  title="Regenerate last response"
                  aria-label="Regenerate last response"
                  className="flex h-9 w-9 items-center justify-center border border-white/15 bg-white/[0.04] text-neutral-300 transition hover:border-cyan-400/75 hover:bg-white/10 hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                    className="h-4 w-4"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                </button>

                {beatQueue.length > 1 && (isTyping || hasMoreBeats) && (
                  <span className="font-mono text-[10px] text-neutral-500">
                    {beatIndex + 1}/{beatQueue.length}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* History Log Overlay */}
      {showLog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowLog(false);
          }}
        >
          <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden border border-white/15 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
            <div className="ak-stripes flex items-center justify-between gap-2 border-b border-white/12 bg-black/40 px-4 sm:px-5 py-3.5">
              <div className="flex items-stretch gap-3 min-w-0">
                <div className="w-1 bg-cyan-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-mono text-[10px] tracking-[0.2em] text-cyan-400 uppercase">
                    PRTS // COMMS LOG
                  </div>
                  <h2 className="truncate text-sm font-bold tracking-wide text-white uppercase">
                    {participants.map((p) => p.name).join(" & ")}
                  </h2>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 font-mono">
                {!usesGroupEndpoints && history.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteLast}
                    className="border border-rose-500/45 bg-rose-950/50 px-2.5 py-1 text-[11px] uppercase tracking-wider text-rose-200 hover:border-rose-400 hover:bg-rose-900/60 cursor-pointer"
                  >
                    DELETE LAST
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowLog(false)}
                  className="border border-white/20 bg-white/5 px-3 py-1 text-[11px] uppercase tracking-wider text-neutral-300 hover:border-white/50 hover:text-white cursor-pointer"
                >
                  CLOSE
                </button>
              </div>
            </div>
            <div className="ak-scroll flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3 text-sm">
              {history.length === 0 ? (
                <p className="font-mono text-xs text-neutral-500 text-center py-8 uppercase tracking-widest">
                  NO COMMS RECORDED YET.
                </p>
              ) : (
                history.map((entry) => {
                  const spId = entry.speakerCharacterId ?? entry.characterId;
                  const spName =
                    participants.find((p) => p.characterId === spId)?.name ??
                    presentNpcs.find((p) => p.characterId === spId)?.name ??
                    spId;
                  return (
                    <div
                      key={entry.id}
                      className={`border p-3 sm:p-3.5 ${
                        entry.role === "user"
                          ? "border-cyan-400/35 border-r-2 border-r-cyan-400 bg-cyan-950/20 ml-3 sm:ml-8"
                          : "border-white/10 border-l-2 border-l-white/40 bg-[#151921] mr-3 sm:mr-8"
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[10px] text-neutral-400 mb-1.5 uppercase tracking-wider">
                        <span className="font-semibold text-neutral-200">
                          {entry.role === "user" ? "DOCTOR" : spName}
                        </span>
                        <span>
                          DAY {String(entry.day).padStart(2, "0")} // {entry.formattedTime}
                        </span>
                      </div>
                      {entry.role === "user" ? (
                        <>
                          {entry.delivery && <p className="text-xs text-cyan-200">{deliveryLabel(entry.delivery, language === "th")}</p>}
                          <p className="text-neutral-100">{entry.rawText}</p>
                        </>
                      ) : entry.beats && entry.beats.length > 0 ? (
                        <div className="space-y-1.5">
                          {entry.beats.map((b, i) => (
                            <div key={i} className="space-y-0.5">
                              {b.action && (
                                <p className="italic text-neutral-400 text-[13px]">
                                  {b.action}
                                </p>
                              )}
                              {b.dialogue && (
                                <p className="text-neutral-100">{b.dialogue}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-neutral-200">
                          {entry.rawText.replace(/<mind\b[^>]*>[\s\S]*?<\/mind>/gi, "").trim()}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Timeline Memory, Auto-Summary & FTS5 Recall Modal */}
      {showMemory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMemory(false);
          }}
        >
          <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden border border-white/15 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
            <div className="ak-stripes flex items-center justify-between gap-2 border-b border-white/12 bg-black/40 px-4 sm:px-5 py-3.5">
              <div className="flex items-stretch gap-3 min-w-0">
                <div className="w-1 bg-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-mono text-[10px] tracking-[0.2em] text-amber-400 uppercase">
                    PRTS // TIMELINE MEMORY
                  </div>
                  <h2 className="truncate text-sm font-bold tracking-wide text-white uppercase">
                    {activeSpeaker.name}
                  </h2>
                  <p className="font-mono text-[10px] text-neutral-400">
                    UNSUMMARIZED: <span className="text-cyan-300">{unsummarizedCount}/{summarizeThreshold}</span> // FTS5 RECALL ACTIVE
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMemory(false)}
                className="border border-white/20 bg-white/5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-neutral-300 hover:border-white/50 hover:text-white cursor-pointer"
              >
                CLOSE
              </button>
            </div>
            <div className="ak-scroll flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {memoryNotice && (
                <div className="border border-cyan-400/40 border-l-2 border-l-cyan-400 bg-cyan-950/30 px-3 py-2 font-mono text-xs text-cyan-200">
                  {memoryNotice}
                </div>
              )}

              <div className="space-y-2">
                <label className="block font-mono text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                  Rolling Summary ({"{{memorySummary}}"})
                </label>
                <textarea
                  rows={5}
                  value={memoryDraft}
                  onChange={(e) => setMemoryDraft(e.target.value)}
                  placeholder="Write or auto-generate key timeline facts..."
                  className="w-full border border-white/15 bg-black/50 p-3 text-xs text-neutral-200 font-mono focus:border-cyan-400 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                  <button
                    type="button"
                    disabled={memoryBusy}
                    onClick={handleSummarizeNow}
                    className="border border-amber-400/50 bg-amber-500/10 px-3.5 py-2 text-[11px] uppercase tracking-wider text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    {memoryBusy ? "PROCESSING..." : "SUMMARIZE OLDER CHAT"}
                  </button>
                  <button
                    type="button"
                    disabled={memoryBusy}
                    onClick={handleSaveMemory}
                    className="border border-cyan-400/70 bg-cyan-500/20 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-cyan-200 hover:bg-cyan-500/35 disabled:opacity-50 cursor-pointer"
                  >
                    SAVE SUMMARY
                  </button>
                </div>
              </div>

              <div className="h-px bg-white/10" />

              <MemoryReports thai={language === "th"} disabled={inputLocked} onInsert={(text) => {
                setInput((draft) => draft ? draft + " " + text : text);
                setShowMemory(false);
                inputRef.current?.focus();
              }} />
              {/* Indexed FTS5 Memory Entries */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                    Indexed Memories ({memoryEntries.length})
                  </span>
                  <input
                    type="text"
                    value={memorySearch}
                    onChange={(e) => {
                      setMemorySearch(e.target.value);
                      loadMemoryDetails(activeSpeaker.characterId, e.target.value);
                    }}
                    placeholder="Filter FTS5 recall..."
                    className="w-56 border border-white/15 bg-black/50 px-2.5 py-1 text-xs text-white placeholder-neutral-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                {memoryEntries.length === 0 ? (
                  <p className="border border-white/10 bg-black/30 py-5 text-center font-mono text-xs text-neutral-500">
                    {memorySearch.trim()
                      ? "NO INDEXED MEMORIES MATCH THOSE KEYWORDS."
                      : "NO INDEXED MEMORY ENTRIES YET."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memoryEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-start justify-between gap-3 border border-white/10 bg-[#151921] p-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="font-mono text-[10px] text-cyan-300 uppercase">
                            DAY {String(entry.day).padStart(2, "0")} // {entry.locationId}
                            {entry.participants ? ` // WITH ${entry.participants}` : ""}
                          </div>
                          <p className="text-neutral-200 leading-relaxed">
                            {entry.content}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteMemoryEntry(entry.id)}
                          title="Delete memory entry"
                          className="border border-rose-500/40 bg-rose-950/50 px-2 py-0.5 text-[10px] text-rose-200 hover:bg-rose-900 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <PromptInspector
        open={showInspector}
        debug={lastDebug}
        onClose={() => setShowInspector(false)}
      />
    </div>
  );
}
