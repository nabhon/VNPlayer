import { useEffect, useState } from "react";
import type {
  ActiveScenario,
  IncomingCallEvent,
  TimePeriod,
  WorldClock,
} from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";

export interface FloatingHudProps {
  clock: WorldClock | null;
  locationName?: string;
  activeScenario?: ActiveScenario | null;
  incomingCall?: IncomingCallEvent | null;
  dndEnabled?: boolean;
  showTimeControls?: boolean;
  showUtilityButtons?: boolean;
  showMoveButton?: boolean;
  moveDisabled?: boolean;
  busy?: boolean;
  onWait: (minutes: number) => void;
  onSkipPeriod: (period: TimePeriod) => void;
  onSleep: () => void;
  onOpenMove?: () => void;
  onToggleDnd?: () => void;
  onAnswerIncomingCall?: (call: IncomingCallEvent) => void;
  onDeclineIncomingCall?: () => void;
  onOpenCharacters: () => void;
  onOpenScenario: () => void;
  onResumeScenario?: () => void;
  onRequestEndScenario?: () => void;
  onOpenSettings: () => void;
}

const PERIOD_ACCENT: Record<
  WorldClock["period"],
  { bar: string; text: string; label: string }
> = {
  morning: {
    bar: "bg-cyan-400",
    text: "text-cyan-300",
    label: "MORNING SHIFT",
  },
  afternoon: {
    bar: "bg-sky-400",
    text: "text-sky-300",
    label: "DAY SHIFT",
  },
  evening: {
    bar: "bg-amber-400",
    text: "text-amber-300",
    label: "EVENING SHIFT",
  },
  night: {
    bar: "bg-indigo-400",
    text: "text-indigo-300",
    label: "NIGHT SHIFT",
  },
};

const SHIFT_OPTIONS: Array<{ period: TimePeriod; label: string; time: string }> = [
  { period: "morning", label: "MORNING", time: "08:00" },
  { period: "afternoon", label: "AFTERNOON", time: "12:00" },
  { period: "evening", label: "EVENING", time: "17:00" },
  { period: "night", label: "NIGHT", time: "21:00" },
];

function PeriodGlyph({ period }: { period: WorldClock["period"] }) {
  if (period === "night") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="h-3.5 w-3.5"
      >
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  if (period === "evening") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="h-3.5 w-3.5"
      >
        <path d="M12 10V4" />
        <path d="M5 17h14" />
        <path d="M7 17a5 5 0 0 1 10 0" />
        <path d="M3 20h18" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="h-3.5 w-3.5"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" />
    </svg>
  );
}

export function FloatingHud({
  clock,
  locationName,
  activeScenario = null,
  incomingCall = null,
  dndEnabled = false,
  showTimeControls = true,
  showUtilityButtons = true,
  showMoveButton = false,
  moveDisabled = false,
  busy = false,
  onWait,
  onSkipPeriod,
  onSleep,
  onOpenMove,
  onToggleDnd,
  onAnswerIncomingCall,
  onDeclineIncomingCall,
  onOpenCharacters,
  onOpenScenario,
  onResumeScenario,
  onRequestEndScenario,
  onOpenSettings,
}: FloatingHudProps) {
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const period = clock?.period ?? "morning";
  const accent = PERIOD_ACCENT[period];

  // Close time menu when leaving Roam mode or pressing Escape
  useEffect(() => {
    if (!showTimeControls && timeMenuOpen) {
      setTimeMenuOpen(false);
    }
  }, [showTimeControls, timeMenuOpen]);

  useEffect(() => {
    if (!timeMenuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setTimeMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [timeMenuOpen]);

  return (
    <>
      {/* Click-outside Backdrop for Time Control Popover */}
      {timeMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/25"
          onClick={() => setTimeMenuOpen(false)}
        />
      )}

      {/* Top-Left Rhodes Island Tactical Status HUD */}
      <div className="pointer-events-none fixed top-3 left-3 sm:top-4 sm:left-4 z-40 flex flex-col gap-1.5 origin-top-left scale-[0.86] sm:scale-100">
        <div className="pointer-events-auto relative flex items-stretch bg-black/75 border border-white/15 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.65)] ak-chamfer-tr">
          {/* Left Vertical Shift Accent Bar */}
          <div className={`w-1 shrink-0 ${accent.bar}`} />

          <div className="px-3.5 py-2 min-w-[215px] sm:min-w-[245px]">
            {/* Top Technical Tag + Location */}
            <div className="flex items-center justify-between gap-3">
              <span
                className={`font-mono text-[9px] tracking-[0.22em] uppercase ${
                  activeScenario ? "text-amber-300 font-semibold" : "text-neutral-400"
                }`}
              >
                {activeScenario
                  ? "SCENARIO MODE // ROUTINE LOCK"
                  : "RHODES ISLAND // SECTOR"}
              </span>
              <span
                className={`inline-flex items-center gap-1 font-mono text-[10px] tracking-wider uppercase ${accent.text}`}
              >
                <PeriodGlyph period={period} />
              </span>
            </div>

            <div className="mt-0.5 text-sm sm:text-[15px] font-bold tracking-wide text-white uppercase truncate">
              {locationName ?? "INITIALIZING..."}
            </div>

            {/* Hairline Divider */}
            <div className="my-1.5 h-px w-full bg-white/10" />

            {/* Bottom Row: Time + Day + Shift + Time Control Trigger */}
            <div className="flex items-center justify-between gap-2 font-mono">
              <span className="text-sm font-bold tracking-widest text-white">
                {clock?.formattedTime ?? "--:--"}
              </span>
              <span className="text-[10px] tracking-wider text-neutral-300 uppercase">
                {clock
                  ? `DAY ${String(clock.day).padStart(2, "0")} · ${clock.weekday}`
                  : "DAY --"}
              </span>

              {showTimeControls ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setTimeMenuOpen((v) => !v)}
                  title="Open PRTS Time & Shift Control"
                  aria-label="Open Time Control"
                  className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[9px] font-semibold tracking-widest uppercase transition cursor-pointer disabled:opacity-45 ${
                    timeMenuOpen
                      ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                      : "border-white/20 bg-white/[0.06] text-neutral-200 hover:border-cyan-400/70 hover:text-cyan-200"
                  }`}
                >
                  <span>SKIP</span>
                  <span className="text-[8px]">{timeMenuOpen ? "▲" : "▼"}</span>
                </button>
              ) : showMoveButton && onOpenMove ? (
                <button
                  type="button"
                  disabled={busy || moveDisabled}
                  onClick={onOpenMove}
                  title="Suggest moving to another location"
                  aria-label="Suggest Move Location"
                  className="inline-flex items-center gap-1 border border-cyan-400/50 bg-cyan-500/15 px-2 py-0.5 text-[9px] font-semibold tracking-widest text-cyan-200 uppercase transition hover:border-cyan-300 hover:bg-cyan-500/25 hover:text-white cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <span>MOVE</span>
                </button>
              ) : (
                <span
                  className={`text-[9px] font-semibold tracking-widest uppercase ${accent.text}`}
                >
                  {accent.label.split(" ")[0]}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* PRTS // Time & Shift Control Popover (Roam Mode only) */}
        {showTimeControls && timeMenuOpen && (
          <div className="pointer-events-auto w-[250px] sm:w-[270px] border border-white/15 border-l-2 border-l-cyan-400 bg-[#0d1015]/95 p-3 shadow-[0_18px_48px_rgba(0,0,0,0.85)] backdrop-blur-md space-y-3 font-mono">
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
              <span className="text-[10px] font-bold tracking-[0.2em] text-cyan-400 uppercase">
                PRTS // TIME CONTROL
              </span>
              <span className={`text-[9px] uppercase ${accent.text}`}>
                {accent.label}
              </span>
            </div>

            {/* Pass Time Increments */}
            <div className="space-y-1.5">
              <div className="text-[9px] tracking-[0.18em] text-neutral-400 uppercase">
                PASS TIME
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { mins: 15, label: "+15M" },
                  { mins: 30, label: "+30M" },
                  { mins: 60, label: "+1H" },
                  { mins: 120, label: "+2H" },
                ].map((opt) => (
                  <button
                    key={opt.mins}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTimeMenuOpen(false);
                      onWait(opt.mins);
                    }}
                    className="border border-white/15 bg-white/[0.04] py-1.5 text-[10px] font-semibold text-neutral-200 transition hover:border-cyan-400/75 hover:bg-cyan-500/15 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Skip to Next Shift */}
            <div className="space-y-1.5">
              <div className="text-[9px] tracking-[0.18em] text-neutral-400 uppercase">
                SKIP TO SHIFT
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SHIFT_OPTIONS.map((opt) => {
                  const isCurrentPeriod = opt.period === period;
                  return (
                    <button
                      key={opt.period}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setTimeMenuOpen(false);
                        onSkipPeriod(opt.period);
                      }}
                      className={`flex items-center justify-between border px-2 py-1.5 text-[10px] transition cursor-pointer disabled:opacity-40 ${
                        isCurrentPeriod
                          ? "border-cyan-400/50 bg-cyan-500/10 text-cyan-200"
                          : "border-white/12 bg-white/[0.03] text-neutral-300 hover:border-white/40 hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      <span className="font-semibold">{opt.label}</span>
                      <span className="text-[9px] text-neutral-400">
                        {opt.time}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rest Until Next Day */}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setTimeMenuOpen(false);
                onSleep();
              }}
              className="w-full border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-[10px] font-bold tracking-[0.16em] text-amber-300 uppercase transition hover:border-amber-400 hover:bg-amber-500/20 hover:text-amber-200 disabled:opacity-40 cursor-pointer"
            >
              REST UNTIL NEXT DAY (08:00)
            </button>
          </div>
        )}
      </div>

      {/* Top-Center Incoming PRTS Call Banner (Roam Mode only) */}
      {showUtilityButtons && incomingCall && onAnswerIncomingCall && onDeclineIncomingCall && (
        <div className="fixed top-[5.25rem] sm:top-4 left-1/2 z-40 -translate-x-1/2 w-[min(92vw,420px)] border border-cyan-400/75 bg-[#0b1018]/92 shadow-[0_0_32px_rgba(34,211,238,0.28)] backdrop-blur-md">
          <div className="flex items-center gap-3 p-2.5 sm:p-3">
            <div className="relative h-12 w-12 shrink-0 overflow-hidden border border-cyan-400/60 bg-black">
              <SpriteRenderer
                characterId={incomingCall.characterId}
                availableBases={incomingCall.availableBases}
                availableFaces={incomingCall.availableFaces}
                base={incomingCall.base}
                face={incomingCall.face}
                animateOnChange={false}
                className="h-28 w-28 -translate-x-8 -translate-y-2 max-w-none"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-mono text-[9px] font-bold tracking-[0.2em] text-cyan-300 uppercase">
                <span className="h-2 w-2 rounded-full bg-cyan-400 animate-ping" />
                INCOMING PRTS CALL
              </div>
              <div className="truncate text-sm font-bold text-white">
                {incomingCall.characterName}
              </div>
              <div className="truncate font-mono text-[10px] text-neutral-400 uppercase">
                {incomingCall.callerLocationName || "RHODES ISLAND COMMS"}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onAnswerIncomingCall(incomingCall)}
                className="border border-emerald-400/80 bg-emerald-500/20 px-2.5 py-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-200 uppercase transition hover:bg-emerald-500/35 cursor-pointer disabled:opacity-45"
              >
                ANSWER
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onDeclineIncomingCall}
                className="border border-white/20 bg-white/5 px-2 py-1.5 font-mono text-[10px] font-semibold tracking-wider text-neutral-300 uppercase transition hover:border-rose-400/70 hover:text-rose-200 cursor-pointer disabled:opacity-45"
              >
                IGNORE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top-Right Tactical Icon Buttons (Roam Mode) */}
      {showUtilityButtons && (
        <div className="fixed top-3 right-3 sm:top-4 sm:right-5 z-40 flex flex-col sm:flex-row items-end sm:items-center gap-2.5 sm:gap-4 text-white/85">
          {onToggleDnd && (
            <button
              type="button"
              onClick={onToggleDnd}
              title={
                dndEnabled
                  ? "Do Not Disturb: ON (Incoming PRTS calls muted — click to enable)"
                  : "Do Not Disturb: OFF (Incoming PRTS calls active — click to mute)"
              }
              aria-label="Toggle Do Not Disturb"
              className={`group relative flex h-9 w-9 items-center justify-center transition cursor-pointer ${
                dndEnabled
                  ? "text-rose-400 hover:text-rose-300"
                  : "text-white/80 hover:text-white"
              }`}
            >
              {dndEnabled ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="square"
                  className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
                >
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
                  <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
                  <path d="M18 8a6 6 0 0 0-9.33-5" />
                  <line x1="2" y1="2" x2="22" y2="22" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="square"
                  className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
                >
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              )}
            </button>
          )}
          {activeScenario && onResumeScenario && (
            <button
              type="button"
              disabled={busy}
              onClick={onResumeScenario}
              title={
                activeScenario.mode === "narrator"
                  ? "Return to active Narrator Mode scene"
                  : "Return to active Scenario Mode conversation"
              }
              className="flex h-8 items-center gap-1.5 border border-cyan-400/75 bg-cyan-950/80 px-2.5 font-mono text-[10px] font-bold tracking-[0.16em] text-cyan-200 uppercase shadow-[0_6px_20px_rgba(0,0,0,0.55)] backdrop-blur-md transition hover:border-cyan-300 hover:bg-cyan-900/85 hover:text-white cursor-pointer disabled:opacity-45"
            >
              {activeScenario.mode === "narrator" ? "RESUME NARRATOR" : "RESUME SCENARIO"}
            </button>
          )}
          {activeScenario && onRequestEndScenario && (
            <button
              type="button"
              onClick={onRequestEndScenario}
              title="End Active Scenario Mode"
              className="flex h-8 items-center gap-1.5 border border-amber-400/60 bg-amber-950/75 px-2.5 font-mono text-[10px] font-bold tracking-[0.16em] text-amber-200 uppercase shadow-[0_6px_20px_rgba(0,0,0,0.55)] backdrop-blur-md transition hover:border-rose-400 hover:bg-rose-950/80 hover:text-rose-200 cursor-pointer"
            >
              END SCENARIO
            </button>
          )}

          <button
            type="button"
            onClick={onOpenScenario}
            title="Stage Custom Scenario (Pick Time, Room, Operators & Premise)"
            aria-label="Open Scenario Mode"
            className="group relative flex h-9 w-9 items-center justify-center text-white/80 transition hover:text-amber-300 cursor-pointer"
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
              <rect x="3" y="4" width="18" height="16" />
              <line x1="3" y1="9" x2="21" y2="9" />
              <line x1="8" y1="4" x2="6" y2="9" />
              <line x1="14" y1="4" x2="12" y2="9" />
              <polygon points="10 12 15 14.5 10 17 10 12" fill="currentColor" stroke="none" />
            </svg>
          </button>

          <button
            type="button"
            onClick={onOpenCharacters}
            title="Operators (Locations, Mood & Trust)"
            aria-label="Open Operator Roster"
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
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="PRTS Terminal (Doctor Profile, AI, Operators, Locations, Saves)"
            aria-label="Open System Terminal"
            className="group relative flex h-9 w-9 items-center justify-center text-white/80 transition hover:text-white cursor-pointer"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="square"
              strokeLinejoin="miter"
              className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)] transition-transform duration-300 group-hover:rotate-45"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
      )}
    </>
  );
}
