import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BaseKey,
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  FaceKey,
  LoadedLocation,
  LocationMoveSuggestion,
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
  location: LoadedLocation;
  onClockUpdate: (clock: WorldClock) => void;
  onAcceptMove: (targetLocationId: string, companionCharacterId: string) => Promise<void>;
  onLeave: () => void;
}

export function VNStage({
  npc,
  location,
  onClockUpdate,
  onAcceptMove,
  onLeave,
}: VNStageProps) {
  const [characterState, setCharacterState] =
    useState<CharacterRuntimeState | null>(null);
  const [history, setHistory] = useState<ChatHistoryEntry[]>([]);
  const [memory, setMemory] = useState<CharacterMemory>({
    characterId: npc.characterId,
    summary: "",
    lastSummarizedMsgId: 0,
  });
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [lastDebug, setLastDebug] = useState<TurnDebugInfo | null>(null);

  const [currentBase, setCurrentBase] = useState<BaseKey>(npc.base);
  const [currentFace, setCurrentFace] = useState<FaceKey>(npc.face);

  // Beat playback queue
  const [beats, setBeats] = useState<VNBeat[]>([]);
  const [beatIndex, setBeatIndex] = useState(0);
  const [typedChars, setTypedChars] = useState(0);

  // Input state
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [moving, setMoving] = useState(false);
  const [pendingMove, setPendingMove] = useState<LocationMoveSuggestion | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/chat/history/${encodeURIComponent(npc.characterId)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        characterState: CharacterRuntimeState;
        history: ChatHistoryEntry[];
        memory?: CharacterMemory;
      };
      setCharacterState(data.characterState);
      setHistory(data.history);
      if (data.memory) {
        setMemory(data.memory);
        setMemoryDraft(data.memory.summary);
      }
      if (data.characterState.currentBase) {
        setCurrentBase(data.characterState.currentBase);
      }
      setCurrentFace(data.characterState.currentFace);
    } catch {
      // Non-fatal
    }
  }, [npc.characterId]);

  // On entering VNStage: load history + trigger time-gap aware opening or resume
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

        setCharacterState(data.characterState);
        if (data.characterState.currentBase) {
          setCurrentBase(data.characterState.currentBase);
        }
        onClockUpdate(data.clock);
        if (data.debug) setLastDebug(data.debug);

        if (data.beats.length > 0) {
          setBeats(data.beats);
          if (data.mode === "resume") {
            // Resume directly showing the final beat already revealed
            const lastIdx = data.beats.length - 1;
            const lastBeat = data.beats[lastIdx]!;
            const fullLen = [lastBeat.action, lastBeat.dialogue]
              .filter(Boolean)
              .join("\n").length;
            setBeatIndex(lastIdx);
            setCurrentFace(lastBeat.face);
            setTypedChars(fullLen);
          } else {
            // Play fresh opening from Beat 1 with typewriter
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
  }, [npc.characterId, onClockUpdate, refreshHistory]);

  const activeBeat = beats[beatIndex] ?? null;
  const fullBeatText = activeBeat
    ? [activeBeat.action, activeBeat.dialogue].filter(Boolean).join("\n")
    : "";
  const isTyping = activeBeat !== null && typedChars < fullBeatText.length;
  const hasMoreBeats = activeBeat !== null && beatIndex < beats.length - 1;
  const inputLocked = sending || isTyping || hasMoreBeats;

  // Apply sprite updates when activeBeat changes
  useEffect(() => {
    if (!activeBeat) return;
    setCurrentFace(activeBeat.face);
    if (activeBeat.base) {
      setCurrentBase(activeBeat.base);
    }
  }, [activeBeat]);

  // Typewriter timer
  useEffect(() => {
    if (!activeBeat || !isTyping) return;
    const timer = window.setTimeout(() => {
      setTypedChars((prev) => Math.min(fullBeatText.length, prev + 2));
    }, 18);
    return () => window.clearTimeout(timer);
  }, [activeBeat, isTyping, typedChars, fullBeatText.length]);

  // Auto-focus input once beats finish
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

  // Keyboard shortcut: Space / Enter advances beats when input isn't focused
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

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || inputLocked) return;

    setSending(true);
    setError(null);
    setPendingMove(null);
    setInput("");

    try {
      const res = await fetch("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: npc.characterId,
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
      setCharacterState(result.characterState);
      if (result.debug) setLastDebug(result.debug);
      setPendingMove(result.moveSuggestion ?? null);
      onClockUpdate(result.clock);

      setBeats(result.beats);
      setBeatIndex(0);
      setTypedChars(0);
      await refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
      setInput(trimmed);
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
      const res = await fetch("/api/chat/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: npc.characterId }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(errBody?.error ?? `Regenerate failed (${res.status})`);
      }
      const result = (await res.json()) as ChatTurnResult;
      setCharacterState(result.characterState);
      if (result.debug) setLastDebug(result.debug);
      setPendingMove(result.moveSuggestion ?? null);
      onClockUpdate(result.clock);

      setBeats(result.beats);
      setBeatIndex(0);
      setTypedChars(0);
      await refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Regenerate failed");
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteLast() {
    if (sending || history.length === 0) return;
    const res = await fetch(
      `/api/chat/last/${encodeURIComponent(npc.characterId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      await refreshHistory();
    }
  }

  async function handleSaveMemory() {
    setMemoryBusy(true);
    setMemoryNotice(null);
    try {
      const res = await fetch(
        `/api/chat/memory/${encodeURIComponent(npc.characterId)}`,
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
        `/api/chat/summarize/${encodeURIComponent(npc.characterId)}`,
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

  const moodLabel = characterState?.mood ?? npc.mood;
  const affectionVal = characterState?.affection;

  return (
    <div className="relative h-screen w-screen flex flex-col overflow-hidden bg-slate-950">
      {/* Dimmed Location Background */}
      <img
        src={location.backgroundUrl}
        alt={location.name}
        className="absolute inset-0 h-full w-full object-cover scale-105 blur-[1.5px] brightness-80"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#03071a]/85 via-transparent to-[#03071a]/30" />

      {/* Close-Up Half-Body / 2/3 Centered Character Sprite (1:1 1024x1024 Frame) */}
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden">
        <div
          style={{
            transform: `translateY(calc(16% + ${npc.spriteOffsetY || 0}%)) scale(${npc.spriteScale || 1})`,
            transformOrigin: "center center",
          }}
        >
          <SpriteRenderer
            characterId={npc.characterId}
            availableBases={npc.availableBases}
            availableFaces={npc.availableFaces}
            base={currentBase}
            face={currentFace}
            alt={npc.name}
            className="h-[112vh] w-[112vh] max-w-none drop-shadow-[0_18px_36px_rgba(0,0,0,0.7)]"
          />
        </div>
      </div>

      {/* Spacer pushes Dialogue Box cleanly to bottom */}
      <div className="flex-1" />

      {/* Bottom Classic VN Dialogue Box + Floating Input Box */}
      <div className="relative z-30 mx-auto w-full max-w-5xl px-5 pb-5 space-y-2.5">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/90 px-4 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* AI Location Move Suggestion Prompt (shown once beats finish) */}
        {pendingMove && !isTyping && !hasMoreBeats && !sending && (
          <div className="mx-auto max-w-xl rounded-2xl border-2 border-sky-400/80 bg-[#050a24]/95 px-5 py-4 shadow-[0_12px_36px_rgba(0,0,0,0.8)] backdrop-blur-md">
            <div className="text-sm font-semibold text-white">
              <span className="text-sky-300">{npc.name}</span> wants to move to{" "}
              <span className="text-amber-300">{pendingMove.locationName}</span>
            </div>
            {pendingMove.reason && (
              <p className="mt-1 text-xs italic text-slate-300">
                “{pendingMove.reason}”
              </p>
            )}
            <div className="mt-3 flex items-center gap-2.5">
              <button
                type="button"
                disabled={moving}
                onClick={async () => {
                  setMoving(true);
                  try {
                    await onAcceptMove(pendingMove.locationId, npc.characterId);
                    setPendingMove(null);
                  } finally {
                    setMoving(false);
                  }
                }}
                className="flex-1 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
              >
                {moving
                  ? "Moving..."
                  : `Yes — Move to ${pendingMove.locationName} (+10m)`}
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

        {/* Dialogue Box Wrapper (with overlapping top-left Character Nameplate) */}
        <div className="relative pt-4">
          {/* Overlapping Top-Left Character Nameplate */}
          <div className="absolute top-0 left-6 z-40 flex items-center gap-2 rounded-xl border-2 border-slate-400/75 bg-[#050a24] px-4 py-1 shadow-lg">
            <span className="text-sm font-semibold tracking-wide text-white">
              {npc.name}
            </span>
            <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-medium text-sky-200 capitalize">
              {moodLabel}
            </span>
            {typeof affectionVal === "number" && (
              <span className="text-[11px] text-pink-300">♥ {affectionVal}</span>
            )}
          </div>

          {/* Subtle Utility Pills (top-right edge of dialogue box) */}
          <div className="absolute top-0.5 right-6 z-40 flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              disabled={sending || history.length === 0}
              onClick={handleRegenerate}
              title="Regenerate last response"
              className="rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-0.5 text-slate-200 hover:border-sky-400 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              ↻ Regen
            </button>
            <button
              type="button"
              onClick={() => {
                setMemoryDraft(memory.summary);
                setMemoryNotice(null);
                setShowMemory(true);
              }}
              className="rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-0.5 text-amber-200 hover:border-amber-400 cursor-pointer"
            >
              Memory
            </button>
            <button
              type="button"
              onClick={() => setShowLog(true)}
              className="rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-0.5 text-slate-200 hover:border-sky-400 cursor-pointer"
            >
              Log ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setShowInspector(true)}
              className="rounded-md border border-slate-500/60 bg-[#050a24]/95 px-2.5 py-0.5 text-indigo-200 hover:border-indigo-400 cursor-pointer"
            >
              Inspect
            </button>
            <button
              type="button"
              onClick={onLeave}
              className="rounded-md border border-rose-400/50 bg-rose-950/90 px-2.5 py-0.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
            >
              Leave
            </button>
          </div>

          {/* Main Deep-Navy Dialogue Box */}
          <div
            onClick={handleAdvanceBeat}
            className={`relative rounded-2xl border-2 bg-[#050a24]/92 px-7 pt-7 pb-5 shadow-[0_12px_40px_rgba(0,0,0,0.75)] backdrop-blur-md transition ${
              isTyping || hasMoreBeats
                ? "border-sky-400/80 cursor-pointer"
                : "border-slate-400/70"
            }`}
          >
            {/* Right-side Advance Arrow (matching mockup) */}
            {(isTyping || hasMoreBeats) && (
              <div className="absolute top-4 right-5 flex items-center gap-2">
                {beats.length > 1 && (
                  <span className="font-mono text-[11px] text-slate-400">
                    {beatIndex + 1}/{beats.length}
                  </span>
                )}
                <span className="text-xl font-bold text-white animate-pulse">
                  ➜
                </span>
              </div>
            )}

            {/* Dialogue Text */}
            <div className="min-h-[84px] pr-12 space-y-1.5 text-[15px] leading-relaxed">
              {sending ? (
                <p className="italic text-slate-400 animate-pulse">
                  {npc.name} is thinking...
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
                  *{npc.name} looks toward you, waiting to hear what you say.*
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Separate Floating Input Bar directly underneath */}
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
                  ? "Click the dialogue box or press Space to continue..."
                  : "Waiting..."
                : `Say something to ${npc.name}...`
            }
            className="flex-1 rounded-xl border-2 border-slate-400/70 bg-[#050a24]/92 px-5 py-3 text-sm text-white placeholder-slate-400 shadow-xl backdrop-blur-md focus:border-sky-400 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={inputLocked || !input.trim()}
            className="rounded-xl border-2 border-sky-400/60 bg-sky-600/90 px-6 py-3 text-sm font-semibold text-white shadow-xl hover:bg-sky-500 disabled:opacity-40 transition cursor-pointer disabled:cursor-not-allowed"
          >
            Send
          </button>
        </form>
      </div>

      {/* History Log Overlay */}
      {showLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                Conversation Log — {npc.name}
              </h2>
              <div className="flex items-center gap-2">
                {history.length > 0 && (
                  <button
                    onClick={handleDeleteLast}
                    className="rounded-lg bg-rose-950/70 px-3 py-1 text-xs text-rose-200 hover:bg-rose-900 cursor-pointer"
                  >
                    Delete Last Turn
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
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-sm">
              {history.length === 0 ? (
                <p className="text-slate-400 text-center py-8">
                  No messages yet.
                </p>
              ) : (
                history.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-xl p-3.5 ${
                      entry.role === "user"
                        ? "bg-sky-950/60 border border-sky-500/25 ml-8"
                        : "bg-slate-800/70 border border-slate-700/60 mr-8"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span className="font-semibold text-slate-200">
                        {entry.role === "user" ? "You" : npc.name}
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
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Timeline Memory & Summarize Modal */}
      {showMemory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
          <div className="flex w-full max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Timeline Memory — {npc.name}
                </h2>
                <p className="text-[11px] text-slate-400">
                  Injected into the {"{{memorySummary}}"} block so older events stay consistent.
                </p>
              </div>
              <button
                onClick={() => setShowMemory(false)}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-5 space-y-3">
              {memoryNotice && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-950/50 px-3 py-2 text-xs text-sky-200">
                  {memoryNotice}
                </div>
              )}
              <textarea
                rows={7}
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
                  {memoryBusy ? "Working..." : "Summarize Older Chat"}
                </button>
                <button
                  disabled={memoryBusy}
                  onClick={handleSaveMemory}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                >
                  Save Memory
                </button>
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
