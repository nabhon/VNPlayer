import type { WorldClock } from "@vnplayer/shared";

export interface FloatingHudProps {
  clock: WorldClock | null;
  locationName?: string;
  showTimeControls?: boolean;
  busy?: boolean;
  onWait: (minutes: number) => void;
  onSleep: () => void;
  onOpenCharacters: () => void;
  onOpenSettings: () => void;
}

const PERIOD_THEME: Record<
  WorldClock["period"],
  { ring: string; bar: string; icon: "sun" | "sunset" | "moon" }
> = {
  morning: {
    ring: "from-sky-400 to-cyan-500 border-sky-200/70",
    bar: "bg-sky-500/90 border-sky-300/40",
    icon: "sun",
  },
  afternoon: {
    ring: "from-blue-400 to-sky-500 border-sky-200/70",
    bar: "bg-sky-600/90 border-sky-300/40",
    icon: "sun",
  },
  evening: {
    ring: "from-orange-500 to-rose-500 border-amber-200/70",
    bar: "bg-orange-500/90 border-amber-300/40",
    icon: "sunset",
  },
  night: {
    ring: "from-indigo-700 to-slate-900 border-indigo-300/60",
    bar: "bg-indigo-700/90 border-indigo-300/40",
    icon: "moon",
  },
};

function PeriodEmblem({ period }: { period: WorldClock["period"] }) {
  const theme = PERIOD_THEME[period];
  return (
    <div
      className={`relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 bg-gradient-to-br shadow-[0_6px_20px_rgba(0,0,0,0.45)] ${theme.ring}`}
    >
      {theme.icon === "sun" && (
        <svg viewBox="0 0 48 48" className="h-11 w-11">
          <circle cx="24" cy="24" r="10" fill="#fb923c" stroke="#fef08a" strokeWidth="2.5" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={deg}
              x1="24"
              y1="5"
              x2="24"
              y2="10"
              stroke="#fef08a"
              strokeWidth="2.5"
              strokeLinecap="round"
              transform={`rotate(${deg} 24 24)`}
            />
          ))}
        </svg>
      )}
      {theme.icon === "sunset" && (
        <svg viewBox="0 0 48 48" className="h-11 w-11">
          <path d="M12 30 A12 12 0 0 1 36 30 Z" fill="#fde047" stroke="#fff7ed" strokeWidth="2" />
          <line x1="8" y1="31" x2="40" y2="31" stroke="#fff7ed" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="14" y1="36" x2="34" y2="36" stroke="#fed7aa" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )}
      {theme.icon === "moon" && (
        <svg viewBox="0 0 48 48" className="h-10 w-10">
          <path
            d="M30 10a14 14 0 1 0 8 24 11 11 0 1 1-8-24Z"
            fill="#fde68a"
            stroke="#fef9c3"
            strokeWidth="1.5"
          />
          <circle cx="34" cy="14" r="1.8" fill="#fef9c3" />
          <circle cx="38" cy="21" r="1.2" fill="#fef9c3" />
        </svg>
      )}
    </div>
  );
}

export function FloatingHud({
  clock,
  locationName,
  showTimeControls = true,
  busy = false,
  onWait,
  onSleep,
  onOpenCharacters,
  onOpenSettings,
}: FloatingHudProps) {
  const period = clock?.period ?? "morning";
  const theme = PERIOD_THEME[period];

  return (
    <>
      {/* Top-Left Floating Location / Period / Time Widget */}
      <div className="pointer-events-none fixed top-3 left-3 sm:top-4 sm:left-4 z-40 flex flex-col gap-2 origin-top-left scale-[0.78] sm:scale-100">
        <div className="pointer-events-auto flex items-center gap-2.5">
          <PeriodEmblem period={period} />

          <div className="flex flex-col gap-1">
            {/* Ribbon 1: Location */}
            <div
              className={`-skew-x-12 rounded-sm border px-4 py-1 shadow-lg backdrop-blur-md ${theme.bar}`}
            >
              <div className="skew-x-12 text-sm font-bold tracking-wide text-white uppercase drop-shadow-sm">
                {locationName ?? "LOADING..."}
              </div>
            </div>

            {/* Ribbon 2: Period + Day */}
            <div
              className={`-skew-x-12 w-fit rounded-sm border px-3.5 py-0.5 shadow-md backdrop-blur-md ${theme.bar}`}
            >
              <div className="skew-x-12 text-[11px] font-semibold tracking-wider text-white/95 uppercase">
                {period}
                {clock ? ` · DAY ${clock.day} (${clock.weekday})` : ""}
              </div>
            </div>

            {/* Ribbon 3: Time */}
            <div
              className={`-skew-x-12 w-fit rounded-sm border px-3.5 py-0.5 shadow-md backdrop-blur-md ${theme.bar}`}
            >
              <div className="skew-x-12 font-mono text-xs font-bold tracking-widest text-white">
                {clock?.formattedTime ?? "--:--"}
              </div>
            </div>
          </div>
        </div>

        {/* Subtle Floating Time Controls (Roam Mode only) */}
        {showTimeControls && (
          <div className="pointer-events-auto ml-1 flex items-center gap-1.5 text-[11px]">
            <button
              disabled={busy}
              onClick={() => onWait(30)}
              className="rounded-md border border-white/15 bg-slate-950/75 px-2.5 py-1 font-medium text-slate-200 hover:bg-slate-800/90 backdrop-blur disabled:opacity-50 cursor-pointer"
            >
              +30m
            </button>
            <button
              disabled={busy}
              onClick={() => onWait(60)}
              className="rounded-md border border-white/15 bg-slate-950/75 px-2.5 py-1 font-medium text-slate-200 hover:bg-slate-800/90 backdrop-blur disabled:opacity-50 cursor-pointer"
            >
              +1h
            </button>
            <button
              disabled={busy}
              onClick={onSleep}
              className="rounded-md border border-sky-400/35 bg-slate-950/75 px-2.5 py-1 font-medium text-sky-200 hover:bg-sky-900/60 backdrop-blur disabled:opacity-50 cursor-pointer"
            >
              Sleep
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Floating Buttons: Character Tracker & Settings */}
      <div className="fixed top-3 right-3 sm:top-4 sm:right-4 z-40 flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onOpenCharacters}
          title="Characters (Where everyone is, mood & affection)"
          aria-label="Open Character Tracker"
          className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-white/20 bg-slate-950/75 text-slate-200 shadow-[0_6px_20px_rgba(0,0,0,0.45)] backdrop-blur-md transition hover:scale-105 hover:border-sky-400/70 hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-5 w-5 sm:h-6 sm:w-6"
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
          title="Settings (Persona, AI & Presets, Characters, Locations, Saves)"
          aria-label="Open Settings"
          className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-white/20 bg-slate-950/75 text-slate-200 shadow-[0_6px_20px_rgba(0,0,0,0.45)] backdrop-blur-md transition hover:scale-105 hover:border-sky-400/70 hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-5 w-5 sm:h-6 sm:w-6 transition-transform duration-300 hover:rotate-45"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
          </svg>
        </button>
      </div>
    </>
  );
}
