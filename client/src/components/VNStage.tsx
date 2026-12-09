import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BaseKey,
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  FaceKey,
  LoadedLocation,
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
  onLeave: () => void;
}

export function VNStage({
  npc,
  location,
  onClockUpdate,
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
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Load initial history & runtime state for this character
  useEffect(() => {
    let cancelled = false;
    async function loadHistory() {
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
        if (cancelled) return;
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
        // Non-fatal; stage still works with PresentNpc defaults
      }
    }
    loadHistory();
    return () => {
      cancelled = true;
    };
  }, [npc.characterId]);

  const activeBeat = beats[beatIndex] ?? null;
  const fullBeatText = activeBeat
    ? [activeBeat.action, activeBeat.dialogue].filter(Boolean).join("\n")
    : "";
  const isTyping = activeBeat !== null && typedChars < fullBeatText.length;
  const hasMoreBeats = activeBeat !== null && beatIndex < beats.length - 1;
  const inputLocked = sending || isTyping || hasMoreBeats;

  // Apply sprite updates whenever activeBeat changes
  useEffect(() => {
    if (!activeBeat) return;
    setCurrentFace(activeBeat.face);
    if (activeBeat.base) {
      setCurrentBase(activeBeat.base);
    }
    setTypedChars(0);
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
    if (!inputLocked && !showLog) {
      inputRef.current?.focus();
    }
  }, [inputLocked, showLog]);

  const handleAdvanceBeat = useCallback(() => {
    if (!activeBeat) return;
    if (isTyping) {
      setTypedChars(fullBeatText.length);
      return;
    }
    if (hasMoreBeats) {
      setBeatIndex((idx) => idx + 1);
    }
  }, [activeBeat, isTyping, fullBeatText.length, hasMoreBeats]);

  // Keyboard shortcut: Space / Enter advances beats when input is locked or unfocused
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (showLog) return;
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
  }, [showLog, isTyping, hasMoreBeats, handleAdvanceBeat]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || inputLocked) return;

    setSending(true);
    setError(null);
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
      onClockUpdate(result.clock);

      setBeats(result.beats);
      setBeatIndex(0);
      setTypedChars(0);

      // Update local log immediately
      setHistory((prev) => [
        ...prev,
        {
          id: Date.now(),
          characterId: npc.characterId,
          role: "user",
          rawText: trimmed,
          locationId: location.id,
          day: result.clock.day,
          formattedTime: result.clock.formattedTime,
        },
        {
          id: Date.now() + 1,
          characterId: npc.characterId,
          role: "assistant",
          rawText: result.rawOutput,
          beats: result.beats,
          locationId: location.id,
          day: result.clock.day,
          formattedTime: result.clock.formattedTime,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
      setInput(trimmed);
    } finally {
      setSending(false);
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
    <div className="relative flex-1 flex flex-col overflow-hidden bg-slate-950 min-h-[600px]">
      {/* Dimmed Location Background */}
      <img
        src={location.backgroundUrl}
        alt={location.name}
        className="absolute inset-0 h-full w-full object-cover scale-105 blur-[2px] brightness-75"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-slate-950/45" />

      {/* Top Controls */}
      <div className="relative z-30 flex items-center justify-between px-5 pt-4">
        <div className="rounded-lg border border-white/10 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300 backdrop-blur">
          Talking with <span className="font-semibold text-white">{npc.name}</span>{" "}
          at <span className="text-indigo-300">{location.name}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMemoryDraft(memory.summary);
              setMemoryNotice(null);
              setShowMemory(true);
            }}
            className="rounded-lg border border-amber-400/30 bg-slate-950/75 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-slate-800 backdrop-blur cursor-pointer"
          >
            Memory
          </button>
          <button
            type="button"
            onClick={() => setShowInspector(true)}
            className="rounded-lg border border-indigo-400/30 bg-slate-950/75 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-slate-800 backdrop-blur cursor-pointer"
          >
            Inspector
          </button>
          <button
            type="button"
            onClick={() => setShowLog((v) => !v)}
            className="rounded-lg border border-white/15 bg-slate-950/75 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 backdrop-blur cursor-pointer"
          >
            {showLog ? "Close Log" : `Log (${history.length})`}
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="rounded-lg border border-rose-400/30 bg-rose-950/70 px-3.5 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-900/80 backdrop-blur cursor-pointer"
          >
            Leave (Back to Roam)
          </button>
        </div>
      </div>

      {/* Centered Character Sprite */}
      <div className="relative z-20 flex-1 flex items-end justify-center pointer-events-none">
        <SpriteRenderer
          characterId={npc.characterId}
          availableBases={npc.availableBases}
          availableFaces={npc.availableFaces}
          base={currentBase}
          face={currentFace}
          alt={npc.name}
          className="h-[520px] w-[360px] translate-y-12 drop-shadow-[0_16px_32px_rgba(0,0,0,0.65)]"
        />
      </div>

      {/* VN Dialogue Box + Input Bar */}
      <div className="relative z-30 mx-auto w-full max-w-4xl px-4 pb-5 space-y-2.5">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/85 px-4 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Dialogue Box (clickable to advance beats) */}
        <div
          onClick={handleAdvanceBeat}
          className={`relative rounded-2xl border bg-slate-950/88 px-6 py-5 shadow-2xl backdrop-blur-md transition ${
            isTyping || hasMoreBeats
              ? "border-indigo-400/60 cursor-pointer"
              : "border-white/15"
          }`}
        >
          {/* Nameplate & Beat Counter */}
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-indigo-600/90 px-3 py-0.5 text-sm font-semibold text-white shadow">
                {npc.name}
              </span>
              <span className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] text-indigo-200 capitalize">
                {moodLabel}
              </span>
              {typeof affectionVal === "number" && (
                <span className="rounded-full border border-pink-400/30 bg-pink-500/15 px-2.5 py-0.5 text-[11px] text-pink-200">
                  ♥ {affectionVal}
                </span>
              )}
            </div>

            {beats.length > 0 && (
              <span className="font-mono text-xs text-slate-400">
                Beat {beatIndex + 1} / {beats.length}
              </span>
            )}
          </div>

          {/* Dialogue Content */}
          <div className="min-h-[82px] space-y-1.5 text-[15px] leading-relaxed">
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
                  <p className="text-slate-100 font-normal">
                    “{visibleDialogue}”
                  </p>
                )}
              </>
            ) : (
              <p className="italic text-slate-400">
                *{npc.name} notices you approaching and turns to greet you.*
              </p>
            )}
          </div>

          {/* Advance Hint */}
          {(isTyping || hasMoreBeats) && (
            <div className="mt-2 flex justify-end">
              <span className="text-xs font-medium text-indigo-300 animate-pulse">
                {isTyping ? "Click to finish ▶" : "Click or press Space for next beat ▶"}
              </span>
            </div>
          )}
        </div>

        {/* Player Chat Input */}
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
                  ? "Click the dialogue box to continue..."
                  : "Waiting..."
                : `Say something to ${npc.name}... (try "outfit" or "mad" to test Mock AI)`
            }
            className="flex-1 rounded-xl border border-slate-700/80 bg-slate-900/90 px-4 py-3 text-sm text-white placeholder-slate-400 focus:border-indigo-400 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={inputLocked || !input.trim()}
            className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40 transition cursor-pointer disabled:cursor-not-allowed"
          >
            Send
          </button>
        </form>
      </div>

      {/* History Log Overlay */}
      {showLog && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                Conversation Log — {npc.name}
              </h2>
              <button
                onClick={() => setShowLog(false)}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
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
                        ? "bg-indigo-950/60 border border-indigo-500/25 ml-8"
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
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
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
                <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/50 px-3 py-2 text-xs text-indigo-200">
                  {memoryNotice}
                </div>
              )}
              <textarea
                rows={7}
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                placeholder="Write or auto-generate key timeline facts (e.g. 'Day 1 Morning: Met at Classroom 2-B, promised to visit Cafe together.')"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200 font-mono focus:border-indigo-400 focus:outline-none"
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
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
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
