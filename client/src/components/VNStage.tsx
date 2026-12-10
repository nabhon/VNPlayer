import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BaseKey,
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  FaceKey,
  GroupTurnResult,
  LoadedLocation,
  LocationMoveSuggestion,
  MemoryEntry,
  OpenConversationResult,
  PresentNpc,
  TurnDebugInfo,
  VNBeat,
  WorldClock,
} from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";
import { PromptInspector } from "./drawers/PromptInspector.tsx";

export interface VNStageProps {
  npc: PresentNpc;
  presentNpcs: readonly PresentNpc[];
  location: LoadedLocation;
  onClockUpdate: (clock: WorldClock) => void;
  onAcceptMove: (
    targetLocationId: string,
    companionCharacterIds: string[]
  ) => Promise<void>;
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

export function VNStage({
  npc,
  presentNpcs,
  location,
  onClockUpdate,
  onAcceptMove,
  onLeave,
}: VNStageProps) {
  // Active participants on stage (1 = solo, 2-3 = group conversation)
  const [participants, setParticipants] = useState<PresentNpc[]>([npc]);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string>(npc.characterId);

  const [charStates, setCharStates] = useState<
    Record<string, CharacterRuntimeState>
  >({});
  const [spriteStates, setSpriteStates] = useState<
    Record<string, { base: BaseKey; face: FaceKey }>
  >({
    [npc.characterId]: { base: npc.base, face: npc.face },
  });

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
  const [typedChars, setTypedChars] = useState(0);

  // Input & move state
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [moving, setMoving] = useState(false);
  const [pendingMove, setPendingMove] = useState<LocationMoveSuggestion | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isGroup = participants.length > 1;
  const activeSpeaker =
    participants.find((p) => p.characterId === activeSpeakerId) ??
    participants[0]!;
  const participantIdsKey = participants
    .map((p) => p.characterId)
    .sort()
    .join(",");

  // Nearby NPCs in the same location who aren't in the chat yet (cap group at 3)
  const invitableNpcs =
    participants.length < 3
      ? presentNpcs.filter(
          (n) => !participants.some((p) => p.characterId === n.characterId)
        )
      : [];

  const refreshHistory = useCallback(async () => {
    try {
      if (participants.length > 1) {
        const idsParam = participants.map((p) => p.characterId).join(",");
        const res = await fetch(
          `/api/chat/group/history?participants=${encodeURIComponent(idsParam)}`
        );
        if (!res.ok) return;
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
            };
          }
          return next;
        });
      } else {
        const res = await fetch(
          `/api/chat/history/${encodeURIComponent(activeSpeaker.characterId)}`
        );
        if (!res.ok) return;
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
      }
    } catch {
      // Non-fatal
    }
  }, [participants, activeSpeaker.characterId, activeSpeaker.base]);

  // Initial solo opening / resume when first entering VNStage
  useEffect(() => {
    let cancelled = false;
    async function initConversation() {
      setSending(true);
      try {
        await refreshHistory();
        const openRes = await fetch("/api/chat/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ characterId: npc.characterId }),
        });
        if (!openRes.ok || cancelled) return;
        const data = (await openRes.json()) as OpenConversationResult;
        if (cancelled) return;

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
            beat: b,
            characterState: data.characterState,
          }));
          setBeatQueue(queued);
          if (data.mode === "resume") {
            const lastIdx = queued.length - 1;
            const lastBeat = queued[lastIdx]!.beat;
            const fullLen = [lastBeat.action, lastBeat.dialogue]
              .filter(Boolean)
              .join("\n").length;
            setBeatIndex(lastIdx);
            setSpriteStates((prev) => ({
              ...prev,
              [npc.characterId]: {
                base: prev[npc.characterId]?.base ?? npc.base,
                face: lastBeat.face,
              },
            }));
            setTypedChars(fullLen);
          } else {
            setBeatIndex(0);
            setTypedChars(0);
            await refreshHistory();
          }
        }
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

  // Reload history whenever group roster changes
  useEffect(() => {
    refreshHistory();
  }, [participantIdsKey, refreshHistory]);

  const activeQueued = beatQueue[beatIndex] ?? null;
  const activeBeat = activeQueued?.beat ?? null;
  const fullBeatText = activeBeat
    ? [activeBeat.action, activeBeat.dialogue].filter(Boolean).join("\n")
    : "";
  const isTyping = activeBeat !== null && typedChars < fullBeatText.length;
  const hasMoreBeats = activeBeat !== null && beatIndex < beatQueue.length - 1;
  const inputLocked = sending || isTyping || hasMoreBeats;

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
      };
      return {
        ...prev,
        [spId]: {
          base: activeQueued.beat.base ?? current.base,
          face: activeQueued.beat.face,
        },
      };
    });
  }, [activeQueued, participants]);

  // Typewriter timer
  useEffect(() => {
    if (!activeBeat || !isTyping) return;
    const timer = window.setTimeout(() => {
      setTypedChars((prev) => Math.min(fullBeatText.length, prev + 2));
    }, 18);
    return () => window.clearTimeout(timer);
  }, [activeBeat, isTyping, typedChars, fullBeatText.length]);

  useEffect(() => {
    if (!inputLocked && !showLog && !showMemory && !showInspector) {
      inputRef.current?.focus();
    }
  }, [inputLocked, showLog, showMemory, showInspector]);

  const handleAdvanceBeat = useCallback(() => {
    if (!activeBeat) return;
    if (isTyping) {
      setTypedChars(fullBeatText.length);
      return;
    }
    if (hasMoreBeats) {
      setBeatIndex((idx) => idx + 1);
      setTypedChars(0);
    }
  }, [activeBeat, isTyping, fullBeatText.length, hasMoreBeats]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (showLog || showMemory || showInspector) return;
      if (e.key !== " " && e.key !== "Enter") return;
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea") return;
      if (isTyping || hasMoreBeats) {
        e.preventDefault();
        handleAdvanceBeat();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLog, showMemory, showInspector, isTyping, hasMoreBeats, handleAdvanceBeat]);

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
    setTypedChars(0);
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || inputLocked) return;

    setSending(true);
    setError(null);
    setPendingMove(null);
    setInput("");

    try {
      if (isGroup) {
        const res = await fetch("/api/chat/group/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            participantIds: participants.map((p) => p.characterId),
            message: trimmed,
            lastSpeakerId: activeSpeakerId,
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Group turn failed (${res.status})`);
        }
        const result = (await res.json()) as GroupTurnResult;
        enqueueGroupResult(result);
        await refreshHistory();
      } else {
        const res = await fetch("/api/chat/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: activeSpeaker.characterId,
            message: trimmed,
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
        onClockUpdate(result.clock);
        setBeatQueue(
          result.beats.map((b) => ({
            speakerCharacterId: activeSpeaker.characterId,
            beat: b,
            characterState: result.characterState,
          }))
        );
        setBeatIndex(0);
        setTypedChars(0);
        await refreshHistory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  }

  async function handleNpcExchange(targetSpeakerId?: string) {
    if (!isGroup || inputLocked) return;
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
    try {
      if (isGroup) {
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
          body: JSON.stringify({ characterId: activeSpeaker.characterId }),
        });
        if (!res.ok) throw new Error(`Regenerate failed (${res.status})`);
        const result = (await res.json()) as ChatTurnResult;
        setCharStates((prev) => ({
          ...prev,
          [activeSpeaker.characterId]: result.characterState,
        }));
        if (result.debug) setLastDebug(result.debug);
        setPendingMove(result.moveSuggestion ?? null);
        onClockUpdate(result.clock);
        setBeatQueue(
          result.beats.map((b) => ({
            speakerCharacterId: activeSpeaker.characterId,
            beat: b,
            characterState: result.characterState,
          }))
        );
        setBeatIndex(0);
        setTypedChars(0);
        await refreshHistory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Regenerate failed");
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteLast() {
    if (sending || history.length === 0 || isGroup) return;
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

  // Split typedChars cleanly across action and dialogue
  const actionLen = activeBeat?.action?.length ?? 0;
  const visibleAction = activeBeat?.action
    ? activeBeat.action.slice(0, Math.min(actionLen, typedChars))
    : "";
  const dialogueOffset = activeBeat?.action ? actionLen + 1 : 0;
  const visibleDialogue = activeBeat?.dialogue
    ? activeBeat.dialogue.slice(0, Math.max(0, typedChars - dialogueOffset))
    : "";

  const activeState = charStates[activeSpeaker.characterId];
  const moodLabel = activeState?.mood ?? activeSpeaker.mood;
  const affectionVal = activeState?.affection;
  const positions = GROUP_POSITIONS[participants.length] ?? [50];

  const otherParticipants = participants.filter(
    (p) => p.characterId !== activeSpeakerId
  );

  return (
    <div className="relative h-[100dvh] w-screen flex flex-col overflow-hidden bg-slate-950">
      {/* Dimmed Location Background */}
      <img
        src={location.backgroundUrl}
        alt={location.name}
        className="absolute inset-0 h-full w-full object-cover scale-105 blur-[1.5px] brightness-80"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#03071a]/85 via-transparent to-[#03071a]/30" />

      {/* Top-Center Group Roster / Nearby Invite Bar (only when 2+ NPCs are here or in group) */}
      {(invitableNpcs.length > 0 || isGroup) && (
        <div className="fixed top-[4.75rem] sm:top-4 left-1/2 z-40 -translate-x-1/2 max-w-[94vw] flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar rounded-full border border-slate-400/40 bg-[#050a24]/85 px-3 py-1.5 text-[11px] shadow-xl backdrop-blur-md">
          {participants.map((p) => {
            const isSpeaking = p.characterId === activeSpeakerId;
            return (
              <span
                key={p.characterId}
                className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                  isSpeaking
                    ? "bg-sky-600 text-white"
                    : "bg-slate-800 text-slate-200"
                }`}
              >
                {p.name}
                {participants.length > 1 && (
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
              className="shrink-0 rounded-full border border-emerald-400/40 bg-emerald-950/70 px-2.5 py-0.5 font-medium text-emerald-200 hover:bg-emerald-900/80 transition cursor-pointer"
            >
              + Add {nearby.name}
            </button>
          ))}
        </div>
      )}

      {/* Close-Up Half-Body / 2/3 Multi-Sprite Stage (1-3 NPCs side-by-side with Speaker Spotlight) */}
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        {participants.map((p, idx) => {
          const leftPct = positions[idx] ?? 50;
          const isSpeaking = p.characterId === activeSpeakerId;
          const sp = spriteStates[p.characterId] ?? {
            base: p.base,
            face: p.face,
          };
          const sizeClass =
            participants.length === 1
              ? "h-[min(100dvh,128vw)] w-[min(100dvh,128vw)] sm:h-[112dvh] sm:w-[112dvh]"
              : participants.length === 2
                ? "h-[min(90dvh,112vw)] w-[min(90dvh,112vw)] sm:h-[104dvh] sm:w-[104dvh]"
                : "h-[min(82dvh,98vw)] w-[min(82dvh,98vw)] sm:h-[94dvh] sm:w-[94dvh]";
          const focusScale = isGroup ? (isSpeaking ? 1.03 : 0.94) : 1;

          return (
            <div
              key={p.characterId}
              style={{
                left: `${leftPct}%`,
                top: "50%",
                zIndex: isSpeaking ? 25 : 15 + idx,
                transform: `translate(-50%, calc(-34% + ${p.spriteOffsetY || 0}%)) scale(${(p.spriteScale || 1) * focusScale})`,
                transformOrigin: "center center",
              }}
              className={`absolute transition-all duration-300 ${
                isGroup && !isSpeaking
                  ? "brightness-[0.68] saturate-75"
                  : "brightness-100"
              }`}
            >
              <SpriteRenderer
                characterId={p.characterId}
                availableBases={p.availableBases}
                availableFaces={p.availableFaces}
                base={sp.base}
                face={sp.face}
                alt={p.name}
                className={`${sizeClass} max-w-none drop-shadow-[0_18px_36px_rgba(0,0,0,0.7)]`}
              />
            </div>
          );
        })}
      </div>

      {/* Spacer pushes Dialogue Box cleanly to bottom */}
      <div className="flex-1" />

      {/* Bottom Classic VN Dialogue Box + Floating Input Box */}
      <div className="relative z-30 mx-auto w-full max-w-5xl px-2.5 sm:px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-5 space-y-2 sm:space-y-2.5">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/90 px-4 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* AI Location Move Suggestion Prompt */}
        {pendingMove && !isTyping && !hasMoreBeats && !sending && (
          <div className="mx-auto max-w-xl rounded-2xl border-2 border-sky-400/80 bg-[#050a24]/95 px-4 sm:px-5 py-3.5 sm:py-4 shadow-[0_12px_36px_rgba(0,0,0,0.8)] backdrop-blur-md">
            <div className="text-sm font-semibold text-white">
              <span className="text-sky-300">{activeSpeaker.name}</span> wants
              to move to{" "}
              <span className="text-amber-300">{pendingMove.locationName}</span>
            </div>
            {pendingMove.reason && (
              <p className="mt-1 text-xs italic text-slate-300">
                “{pendingMove.reason}”
              </p>
            )}
            <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5">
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
                className="flex-1 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
              >
                {moving
                  ? "Moving..."
                  : `Yes — Move Together to ${pendingMove.locationName} (+10m)`}
              </button>
              <button
                type="button"
                disabled={moving}
                onClick={() => setPendingMove(null)}
                className="rounded-xl border border-slate-600 bg-slate-800/90 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition cursor-pointer"
              >
                No, stay here
              </button>
            </div>
          </div>
        )}

        {/* NPC <-> NPC Exchange Controls (Group Mode) */}
        {isGroup && !isTyping && !hasMoreBeats && !sending && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {otherParticipants.map((other) => (
              <button
                key={other.characterId}
                type="button"
                onClick={() => handleNpcExchange(other.characterId)}
                className="rounded-full border border-sky-400/50 bg-[#050a24]/90 px-3.5 py-1 text-xs font-medium text-sky-200 shadow-lg hover:border-sky-300 hover:bg-sky-950/80 transition cursor-pointer"
              >
                💬 Let {other.name} Reply
              </button>
            ))}
          </div>
        )}

        {/* Dialogue Box Wrapper */}
        <div className="relative sm:pt-4">
          {/* Subtle Utility Pills (above nameplate on mobile, floating top-right on desktop) */}
          <div className="mb-1.5 sm:mb-0 flex items-center justify-end gap-1.5 overflow-x-auto no-scrollbar sm:absolute sm:top-0.5 sm:right-6 z-40 text-[11px]">
            <button
              type="button"
              disabled={sending || history.length === 0}
              onClick={handleRegenerate}
              title="Regenerate last response"
              className="shrink-0 rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-1 sm:py-0.5 text-slate-200 hover:border-sky-400 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              ↻ Regen
            </button>
            <button
              type="button"
              onClick={() => {
                setMemoryNotice(null);
                setMemorySearch("");
                setShowMemory(true);
                loadMemoryDetails(activeSpeaker.characterId);
              }}
              className="shrink-0 rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-1 sm:py-0.5 text-amber-200 hover:border-amber-400 cursor-pointer"
            >
              Memory
            </button>
            <button
              type="button"
              onClick={() => setShowLog(true)}
              className="shrink-0 rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-1 sm:py-0.5 text-slate-200 hover:border-sky-400 cursor-pointer"
            >
              Log ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setShowInspector(true)}
              className="shrink-0 rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-1 sm:py-0.5 text-indigo-200 hover:border-indigo-400 cursor-pointer"
            >
              Inspect
            </button>
            <button
              type="button"
              onClick={onLeave}
              className="shrink-0 rounded-md border border-rose-400/50 bg-rose-950/90 px-2.5 py-1 sm:py-0.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
            >
              Leave
            </button>
          </div>

          <div className="relative pt-4 sm:pt-0">
            {/* Overlapping Top-Left Character Nameplate */}
            <div className="absolute top-0 sm:-top-4 left-3 sm:left-6 z-40 flex items-center gap-1.5 sm:gap-2 rounded-xl border-2 border-slate-400/75 bg-[#050a24] px-3 sm:px-4 py-0.5 sm:py-1 shadow-lg">
              <span className="text-xs sm:text-sm font-semibold tracking-wide text-white">
                {activeSpeaker.name}
              </span>
              <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-medium text-sky-200 capitalize">
                {moodLabel}
              </span>
              {typeof affectionVal === "number" && (
                <span className="text-[11px] text-pink-300">♥ {affectionVal}</span>
              )}
            </div>

            {/* Main Deep-Navy Dialogue Box */}
            <div
              onClick={handleAdvanceBeat}
              className={`relative rounded-2xl border-2 bg-[#050a24]/92 px-4 sm:px-7 pt-6 sm:pt-7 pb-4 sm:pb-5 shadow-[0_12px_40px_rgba(0,0,0,0.75)] backdrop-blur-md transition ${
                isTyping || hasMoreBeats
                  ? "border-sky-400/80 cursor-pointer"
                  : "border-slate-400/70"
              }`}
            >
              {(isTyping || hasMoreBeats) && (
                <div className="absolute top-3.5 sm:top-4 right-3.5 sm:right-5 flex items-center gap-1.5 sm:gap-2">
                  {beatQueue.length > 1 && (
                    <span className="font-mono text-[11px] text-slate-400">
                      {beatIndex + 1}/{beatQueue.length}
                    </span>
                  )}
                  <span className="text-lg sm:text-xl font-bold text-white animate-pulse">
                    ➜
                  </span>
                </div>
              )}

              <div className="min-h-[72px] sm:min-h-[84px] pr-9 sm:pr-12 space-y-1.5 text-[14px] sm:text-[15px] leading-relaxed">
                {sending ? (
                  <p className="italic text-slate-400 animate-pulse">
                    {activeSpeaker.name} is thinking...
                  </p>
                ) : activeBeat ? (
                  <>
                    {visibleAction && (
                      <p className="italic text-sky-300/90">*{visibleAction}*</p>
                    )}
                    {visibleDialogue && (
                      <p className="text-white font-normal">“{visibleDialogue}”</p>
                    )}
                  </>
                ) : (
                  <p className="italic text-slate-400">
                    *{activeSpeaker.name} looks toward you, waiting to hear what you say.*
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Floating Input Box directly underneath (16px on mobile to avoid iOS zoom) */}
        <form onSubmit={handleSend} className="flex gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            disabled={inputLocked}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              inputLocked
                ? hasMoreBeats
                  ? "Tap the dialogue box to continue..."
                  : "Waiting..."
                : isGroup
                  ? `Say something to ${participants.map((p) => p.name).join(" & ")}...`
                  : `Say something to ${activeSpeaker.name}...`
            }
            className="flex-1 min-w-0 rounded-xl border-2 border-slate-400/70 bg-[#050a24]/92 px-3.5 sm:px-5 py-2.5 sm:py-3 text-base sm:text-sm text-white placeholder-slate-400 shadow-xl backdrop-blur-md focus:border-sky-400 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={inputLocked || !input.trim()}
            className="shrink-0 rounded-xl border-2 border-sky-400/60 bg-sky-600/90 px-4 sm:px-6 py-2.5 sm:py-3 text-sm font-semibold text-white shadow-xl hover:bg-sky-500 disabled:opacity-40 transition cursor-pointer disabled:cursor-not-allowed"
          >
            Send
          </button>
        </form>
      </div>

      {/* History Log Overlay */}
      {showLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-6 backdrop-blur-sm">
          <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 sm:px-5 py-3.5">
              <h2 className="truncate text-sm font-semibold text-white">
                Conversation Log — {participants.map((p) => p.name).join(" & ")}
              </h2>
              <div className="flex shrink-0 items-center gap-2">
                {!isGroup && history.length > 0 && (
                  <button
                    onClick={handleDeleteLast}
                    className="rounded-lg bg-rose-950/70 px-2.5 sm:px-3 py-1 text-xs text-rose-200 hover:bg-rose-900 cursor-pointer"
                  >
                    Delete Last
                  </button>
                )}
                <button
                  onClick={() => setShowLog(false)}
                  className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3 sm:space-y-4 text-sm">
              {history.length === 0 ? (
                <p className="text-slate-400 text-center py-8">
                  No messages yet.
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
                      className={`rounded-xl p-3 sm:p-3.5 ${
                        entry.role === "user"
                          ? "bg-sky-950/60 border border-sky-500/25 ml-3 sm:ml-8"
                          : "bg-slate-800/70 border border-slate-700/60 mr-3 sm:mr-8"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                        <span className="font-semibold text-slate-200">
                          {entry.role === "user" ? "You" : spName}
                        </span>
                        <span>
                          Day {entry.day} · {entry.formattedTime}
                        </span>
                      </div>
                      {entry.role === "user" ? (
                        <p className="text-slate-100">{entry.rawText}</p>
                      ) : entry.beats && entry.beats.length > 0 ? (
                        <div className="space-y-1.5">
                          {entry.beats.map((b, i) => (
                            <div key={i} className="space-y-0.5">
                              {b.action && (
                                <p className="italic text-sky-300/90 text-xs">
                                  *{b.action}*
                                </p>
                              )}
                              {b.dialogue && (
                                <p className="text-slate-100">“{b.dialogue}”</p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-slate-200">{entry.rawText}</p>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Timeline Memory — {activeSpeaker.name}
                </h2>
                <p className="text-[11px] text-slate-400">
                  Unsummarized: <span className="font-mono text-sky-300">{unsummarizedCount} / {summarizeThreshold}</span> msgs · Indexed FTS5 memories auto-recall when keywords match.
                </p>
              </div>
              <button
                onClick={() => setShowMemory(false)}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {memoryNotice && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-950/50 px-3 py-2 text-xs text-sky-200">
                  {memoryNotice}
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Rolling Summary ({"{{memorySummary}}"})
                </label>
                <textarea
                  rows={5}
                  value={memoryDraft}
                  onChange={(e) => setMemoryDraft(e.target.value)}
                  placeholder="Write or auto-generate key timeline facts..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200 font-mono focus:border-sky-400 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    disabled={memoryBusy}
                    onClick={handleSummarizeNow}
                    className="rounded-lg border border-amber-500/40 bg-amber-600/20 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-600/30 disabled:opacity-50 cursor-pointer"
                  >
                    {memoryBusy ? "Working..." : "Summarize Older Chat Now"}
                  </button>
                  <button
                    disabled={memoryBusy}
                    onClick={handleSaveMemory}
                    className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                  >
                    Save Summary
                  </button>
                </div>
              </div>

              <hr className="border-slate-800" />

              {/* Indexed FTS5 Memory Entries */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Indexed Memories ({memoryEntries.length})
                  </span>
                  <input
                    type="text"
                    value={memorySearch}
                    onChange={(e) => {
                      setMemorySearch(e.target.value);
                      loadMemoryDetails(activeSpeaker.characterId, e.target.value);
                    }}
                    placeholder="Test FTS5 keyword recall..."
                    className="w-56 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>

                {memoryEntries.length === 0 ? (
                  <p className="rounded-xl border border-slate-800 bg-slate-950/40 py-5 text-center text-xs text-slate-500">
                    {memorySearch.trim()
                      ? "No indexed memories match those keywords."
                      : "No indexed memory entries yet. Summaries are indexed automatically after enough turns."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memoryEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="text-[10px] font-mono text-sky-300">
                            Day {entry.day} · {entry.locationId}
                            {entry.participants ? ` · with ${entry.participants}` : ""}
                          </div>
                          <p className="text-slate-200 leading-relaxed">
                            {entry.content}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteMemoryEntry(entry.id)}
                          title="Delete memory entry"
                          className="rounded bg-rose-950/70 px-2 py-0.5 text-[10px] text-rose-200 hover:bg-rose-900 cursor-pointer"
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
