import type { WorldClock } from "@vnplayer/shared";

export interface FloatingHudProps {
  clock: WorldClock | null;
  locationName?: string;
  showTimeControls?: boolean;
  showUtilityButtons?: boolean;
  busy?: boolean;
  onWait: (minutes: number) => void;
  onSleep: () => void;
  onOpenCharacters: () => void;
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
  showTimeControls = true,
  showUtilityButtons = true,
  busy = false,
  onWait,
  onSleep,
  onOpenCharacters,
  onOpenSettings,
}: FloatingHudProps) {
  const period = clock?.period ?? "morning";
  const accent = PERIOD_ACCENT[period];

  return (
    <>
      {/* Top-Left Rhodes Island Tactical Status HUD */}
      <div className="pointer-events-none fixed top-3 left-3 sm:top-4 sm:left-4 z-40 flex flex-col gap-2 origin-top-left scale-[0.86] sm:scale-100">
        <div className="pointer-events-auto relative flex items-stretch bg-black/75 border border-white/15 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.65)] ak-chamfer-tr">
          {/* Left Vertical Shift Accent Bar */}
          <div className={`w-1 shrink-0 ${accent.bar}`} />

          <div className="px-3.5 py-2 min-w-[205px] sm:min-w-[235px]">
            {/* Top Technical Tag + Location */}
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[9px] tracking-[0.22em] text-neutral-400 uppercase">
                RHODES ISLAND // SECTOR
              </span>
              <span className={`inline-flex items-center gap-1 font-mono text-[10px] tracking-wider uppercase ${accent.text}`}>
                <PeriodGlyph period={period} />
              </span>
            </div>

            <div className="mt-0.5 text-sm sm:text-[15px] font-bold tracking-wide text-white uppercase truncate">
              {locationName ?? "INITIALIZING..."}
            </div>

            {/* Hairline Divider */}
            <div className="my-1.5 h-px w-full bg-white/10" />

            {/* Bottom Row: Time + Day + Shift */}
            <div className="flex items-baseline justify-between gap-3 font-mono">
              <span className="text-sm font-bold tracking-widest text-white">
                {clock?.formattedTime ?? "--:--"}
              </span>
              <span className="text-[10px] tracking-wider text-neutral-300 uppercase">
                {clock ? `DAY ${String(clock.day).padStart(2, "0")} · ${clock.weekday}` : "DAY --"}
              </span>
              <span className={`text-[9px] font-semibold tracking-widest uppercase ${accent.text}`}>
                {accent.label.split(" ")[0]}
              </span>
            </div>
          </div>
        </div>

        {/* Tactical Time Controls (Roam Mode only — upgraded further in Phase 7) */}
        {showTimeControls && (
          <div className="pointer-events-auto flex items-center gap-1 font-mono text-[11px]">
            <button
              type="button"
              disabled={busy}
              onClick={() => onWait(30)}
              className="border border-white/15 bg-black/70 px-2.5 py-1 text-neutral-200 backdrop-blur-md transition hover:border-cyan-400/70 hover:bg-black/90 hover:text-cyan-200 disabled:opacity-45 cursor-pointer"
            >
              +30M
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onWait(60)}
              className="border border-white/15 bg-black/70 px-2.5 py-1 text-neutral-200 backdrop-blur-md transition hover:border-cyan-400/70 hover:bg-black/90 hover:text-cyan-200 disabled:opacity-45 cursor-pointer"
            >
              +1H
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onSleep}
              className="border border-amber-400/40 bg-black/70 px-2.5 py-1 text-amber-300 backdrop-blur-md transition hover:border-amber-400 hover:bg-amber-950/50 hover:text-amber-200 disabled:opacity-45 cursor-pointer"
            >
              REST
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Tactical Icon Buttons (Roam Mode) */}
      {showUtilityButtons && (
        <div className="fixed top-3 right-3 sm:top-4 sm:right-4 z-40 flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenCharacters}
            title="Operators (Locations, Mood & Trust)"
            aria-label="Open Operator Roster"
            className="group relative flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center border border-white/20 bg-black/70 text-neutral-200 shadow-[0_6px_20px_rgba(0,0,0,0.55)] backdrop-blur-md transition hover:border-cyan-400/80 hover:bg-black/90 hover:text-white cursor-pointer"
          >
            <span className="pointer-events-none absolute top-0 left-0 h-1.5 w-1.5 border-t border-l border-cyan-400/0 transition group-hover:border-cyan-400" />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="square"
              strokeLinejoin="miter"
              className="h-5 w-5"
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
            className="group relative flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center border border-white/20 bg-black/70 text-neutral-200 shadow-[0_6px_20px_rgba(0,0,0,0.55)] backdrop-blur-md transition hover:border-cyan-400/80 hover:bg-black/90 hover:text-white cursor-pointer"
          >
            <span className="pointer-events-none absolute top-0 left-0 h-1.5 w-1.5 border-t border-l border-cyan-400/0 transition group-hover:border-cyan-400" />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="square"
              strokeLinejoin="miter"
              className="h-5 w-5 transition-transform duration-300 group-hover:rotate-45"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
      )}
    </>
  );
}
