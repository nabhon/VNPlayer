import { useEffect, useRef, useState } from "react";
import type { VNBeat } from "@vnplayer/shared";

const GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("th", { granularity: "grapheme" })
    : null;

function tickDelay(text: string, offset: number, beat: VNBeat | null) {
  const interval = beat?.speed === "slow" ? 34 : beat?.speed === "fast" ? 10 : 18;
  if (!offset) return (beat?.pauseBeforeMs ?? 0) + (beat?.speed === "instant" ? 0 : interval);
  if (localStorage.getItem("vn.punctuation") === "off") return interval;
  const end = text.slice(Math.max(0, offset - 3), offset);
  if (/\d[.,]$/.test(end) && /\d/.test(text[offset] ?? "")) return interval;
  if (text[offset] === ".") return interval;
  if (/(?:\.\.\.|…)$/.test(end)) return 300;
  if (/[.?!。！？]$/.test(end)) return 120;
  return end.endsWith(",") ? 60 : interval;
}

function nextGraphemeStep(text: string, currentOffset: number, stepCount = 2): number {
  if (currentOffset >= text.length) return text.length;
  if (!GRAPHEME_SEGMENTER) {
    return Math.min(text.length, currentOffset + stepCount);
  }
  const segments = GRAPHEME_SEGMENTER.segment(text.slice(currentOffset));
  let consumed = 0;
  let count = 0;
  for (const seg of segments) {
    consumed += seg.segment.length;
    count += 1;
    if (count >= stepCount || /[.,?!…。！？]/.test(seg.segment)) break;
  }
  return Math.min(text.length, currentOffset + Math.max(1, consumed));
}

export function DialogueText({
  activeBeat, speaker, sending, isTyping, hasMoreBeats, onComplete, handleAdvanceBeat, suspended,
}: {
  suspended?: boolean;
  activeBeat: VNBeat | null;
  speaker: string;
  sending: boolean;
  isTyping: boolean;
  hasMoreBeats: boolean;
  onComplete: () => void;
  handleAdvanceBeat: () => void;
}) {
  const dialogueScrollRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState(0);
  const fullBeatText = [activeBeat?.action, activeBeat?.dialogue].filter(Boolean).join("\n");
  const typedChars = isTyping ? offset : fullBeatText.length;

  useEffect(() => {
    setOffset(0);
  }, [activeBeat]);

  useEffect(() => {
    if (!isTyping || sending || suspended) return;
    const timer = window.setTimeout(() => {
      const next = activeBeat?.speed === "instant" ? fullBeatText.length : nextGraphemeStep(fullBeatText, offset);
      if (next >= fullBeatText.length) onComplete();
      else setOffset(next);
    }, tickDelay(fullBeatText, offset, activeBeat));
    return () => window.clearTimeout(timer);
  }, [isTyping, sending, fullBeatText, offset, onComplete, activeBeat, suspended]);

  useEffect(() => {
    const el = dialogueScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [typedChars, sending]);

  // Split typedChars cleanly across action and dialogue
  const actionLen = activeBeat?.action?.length ?? 0;
  const visibleAction = activeBeat?.action
    ? activeBeat.action.slice(0, Math.min(actionLen, typedChars))
    : "";
  const dialogueOffset = activeBeat?.action ? actionLen + 1 : 0;
  const visibleDialogue = activeBeat?.dialogue
    ? activeBeat.dialogue.slice(0, Math.max(0, typedChars - dialogueOffset))
    : "";

  return (
    <div
      ref={dialogueScrollRef}
      onClick={handleAdvanceBeat}
      className={`min-h-[48px] max-h-[22dvh] sm:min-h-[90px] sm:max-h-none overflow-y-auto ak-scroll space-y-1 sm:space-y-1.5 leading-snug sm:leading-relaxed pr-1 sm:pr-0 ${
        isTyping || hasMoreBeats ? "cursor-pointer" : ""
      }`}
    >
      {sending ? (
        <p className="italic text-neutral-400 text-[13.5px] sm:text-[15px] animate-pulse">
          {speaker} is thinking...
        </p>
      ) : activeBeat ? (
        <>
          {visibleAction && (
            <p className="italic text-neutral-400 text-[13.5px] sm:text-[15px] leading-snug sm:leading-relaxed">
              {visibleAction}
            </p>
          )}
          {visibleDialogue && (
            <p className="text-white font-normal text-[14.5px] sm:text-[17px] leading-snug sm:leading-relaxed">
              {visibleDialogue}
              {(isTyping || hasMoreBeats) && (
                <span className="ml-2 inline-block text-xs text-cyan-300 animate-pulse">
                  ▼
                </span>
              )}
            </p>
          )}
          {!visibleDialogue && (isTyping || hasMoreBeats) && (
            <span className="inline-block text-xs text-cyan-300 animate-pulse">
              ▼
            </span>
          )}
        </>
      ) : (
        <p className="italic text-neutral-500 text-[13.5px] sm:text-[15px]">
          {speaker} looks toward you, waiting to hear what you say.
        </p>
      )}
    </div>
  );
}
