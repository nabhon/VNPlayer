import type { WorldClock } from "@vnplayer/shared";

export type AppViewMode = "roam" | "sprite_lab";

export interface TopHudProps {
  clock: WorldClock | null;
  locationName?: string;
  viewMode: AppViewMode;
  busy?: boolean;
  onChangeViewMode: (mode: AppViewMode) => void;
  onOpenPresets: () => void;
  onOpenSaves: () => void;
  onOpenEditors: () => void;
  onWait: (minutes: number) => void;
  onSleep: () => void;
}

const PERIOD_STYLES: Record<WorldClock["period"], string> = {
  morning: "bg-amber-500/20 text-amber-200 border-amber-400/30",
  afternoon: "bg-sky-500/20 text-sky-200 border-sky-400/30",
  evening: "bg-orange-500/20 text-orange-200 border-orange-400/30",
  night: "bg-indigo-500/20 text-indigo-200 border-indigo-400/30",
};

export function TopHud({
  clock,
  locationName,
  viewMode,
  busy = false,
  onChangeViewMode,
  onOpenPresets,
  onOpenSaves,
  onOpenEditors,
  onWait,
  onSleep,
}: TopHudProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-5 py-3 backdrop-blur">
      {/* Left: Brand & Mode Switch */}
      <div className="flex items-center gap-3">
        <span className="text-base font-bold tracking-tight text-white">
          VNPlayer
        </span>
        <div className="flex rounded-lg border border-slate-700/80 bg-slate-950/70 p-0.5 text-xs">
          <button
            onClick={() => onChangeViewMode("roam")}
            className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
              viewMode === "roam"
                ? "bg-indigo-600 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Roam Mode
          </button>
          <button
            onClick={() => onChangeViewMode("sprite_lab")}
            className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
              viewMode === "sprite_lab"
                ? "bg-indigo-600 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Sprite Lab
          </button>
        </div>
      </div>

      {/* Center: Timeline Clock & Location */}
      {clock && (
        <div className="flex items-center gap-3 rounded-xl border border-slate-700/70 bg-slate-950/80 px-4 py-1.5 text-sm">
          <span className="font-semibold text-slate-100">
            Day {clock.day}{" "}
            <span className="text-slate-400 font-normal">({clock.weekday})</span>
          </span>
          <span className="text-slate-600">·</span>
          <span className="font-mono font-semibold text-indigo-300">
            {clock.formattedTime}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${PERIOD_STYLES[clock.period]}`}
          >
            {clock.period}
          </span>
          {locationName && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-slate-200 font-medium">{locationName}</span>
            </>
          )}
        </div>
      )}

      {/* Right: Time & Drawer Controls */}
      <div className="flex items-center gap-1.5 text-xs">
        <button
          onClick={onOpenSaves}
          className="rounded-lg border border-sky-500/40 bg-sky-600/20 px-2.5 py-1.5 font-medium text-sky-200 hover:bg-sky-600/35 transition cursor-pointer"
        >
          Saves
        </button>
        <button
          onClick={onOpenEditors}
          className="rounded-lg border border-violet-500/40 bg-violet-600/20 px-2.5 py-1.5 font-medium text-violet-200 hover:bg-violet-600/35 transition cursor-pointer"
        >
          Editors
        </button>
        <button
          onClick={onOpenPresets}
          className="rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-2.5 py-1.5 font-medium text-emerald-200 hover:bg-emerald-600/35 transition cursor-pointer mr-1"
        >
          AI & Presets
        </button>
        <button
          disabled={busy}
          onClick={() => onWait(30)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition cursor-pointer"
        >
          +30m
        </button>
        <button
          disabled={busy}
          onClick={() => onWait(60)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition cursor-pointer"
        >
          +1h
        </button>
        <button
          disabled={busy}
          onClick={onSleep}
          className="rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-2.5 py-1.5 font-medium text-indigo-200 hover:bg-indigo-600/35 disabled:opacity-50 transition cursor-pointer"
        >
          Sleep (08:00)
        </button>
      </div>
    </header>
  );
}
