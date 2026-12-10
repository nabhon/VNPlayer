import { useCallback, useEffect, useState } from "react";
import type {
  CharacterDirectoryEntry,
  WorldClock,
  WorldRoamingMode,
} from "@vnplayer/shared";
import { SpriteRenderer } from "../SpriteRenderer.tsx";

export interface CharacterTrackerModalProps {
  open: boolean;
  currentLocationId: string | null;
  onClose: () => void;
  onTravelTo: (locationId: string) => void;
  onSceneChanged: () => void;
}

interface DirectoryResponse {
  clock: WorldClock;
  roamingMode: WorldRoamingMode;
  characters: CharacterDirectoryEntry[];
}

export function CharacterTrackerModal({
  open,
  currentLocationId,
  onClose,
  onTravelTo,
  onSceneChanged,
}: CharacterTrackerModalProps) {
  const [characters, setCharacters] = useState<CharacterDirectoryEntry[]>([]);
  const [roamingMode, setRoamingMode] = useState<WorldRoamingMode>("routine");
  const [clock, setClock] = useState<WorldClock | null>(null);
  const [loading, setLoading] = useState(false);
  const [shuffling, setShuffling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/world/characters");
      if (!res.ok) throw new Error("Failed to load character directory");
      const data = (await res.json()) as DirectoryResponse;
      setCharacters(data.characters);
      setRoamingMode(data.roamingMode);
      setClock(data.clock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load characters");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadDirectory();
  }, [open, loadDirectory]);

  if (!open) return null;

  async function handleToggleRoamingMode() {
    const nextMode: WorldRoamingMode =
      roamingMode === "random" ? "routine" : "random";
    setShuffling(true);
    try {
      const res = await fetch("/api/roaming-mode", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roamingMode: nextMode }),
      });
      if (!res.ok) throw new Error("Failed to update roaming mode");
      setRoamingMode(nextMode);
      await loadDirectory();
      onSceneChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch mode");
    } finally {
      setShuffling(false);
    }
  }

  async function handleShuffleLocations() {
    setShuffling(true);
    setError(null);
    try {
      const res = await fetch("/api/world/shuffle", { method: "POST" });
      if (!res.ok) throw new Error("Failed to shuffle locations");
      await loadDirectory();
      onSceneChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Shuffle failed");
    } finally {
      setShuffling(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2.5 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-b border-slate-800 px-4 sm:px-6 py-3.5 sm:py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Character Tracker
            </h2>
            <p className="text-xs text-slate-400">
              Live locations, mood, affection, and energy for all characters
              {clock ? ` · Day ${clock.day} (${clock.weekday}) ${clock.formattedTime}` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={shuffling}
              onClick={handleToggleRoamingMode}
              title="Switch between Routine schedule and Full Random Roaming"
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                roamingMode === "random"
                  ? "border-amber-400/60 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60"
                  : "border-slate-700 bg-slate-800/80 text-slate-300 hover:border-slate-600 hover:text-white"
              }`}
            >
              {roamingMode === "random" ? "Mode: Random Roam" : "Mode: Routine"}
            </button>

            <button
              type="button"
              disabled={shuffling}
              onClick={handleShuffleLocations}
              title="Re-roll locations for randomly roaming characters"
              className="rounded-lg border border-sky-500/40 bg-sky-950/50 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-900/60 transition cursor-pointer disabled:opacity-50"
            >
              {shuffling ? "Shuffling..." : "Shuffle"}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {loading && characters.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Loading characters...
            </div>
          ) : characters.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              No characters found. Add characters in Settings → Characters & Locations.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {characters.map((ch) => {
                const isHere =
                  ch.currentLocationId !== null &&
                  ch.currentLocationId === currentLocationId;
                const affectionPct = Math.max(0, Math.min(100, ch.affection));
                const energyPct = Math.max(0, Math.min(100, ch.energy));

                return (
                  <div
                    key={ch.characterId}
                    className={`flex gap-4 rounded-xl border p-4 transition ${
                      isHere
                        ? "border-sky-500/50 bg-sky-950/20"
                        : "border-slate-800 bg-slate-950/60"
                    }`}
                  >
                    {/* 2-layer Sprite Portrait Thumbnail */}
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-700/70 bg-gradient-to-b from-slate-800/80 to-slate-950">
                      <SpriteRenderer
                        characterId={ch.characterId}
                        availableBases={ch.availableBases}
                        availableFaces={ch.availableFaces}
                        base={ch.base}
                        face={ch.face}
                        alt={ch.name}
                        animateOnChange={false}
                        className="h-36 w-36 -translate-x-6 -translate-y-2"
                      />
                    </div>

                    {/* Character Info */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-sm font-semibold text-white">
                            {ch.name}
                          </h3>
                          <span className="shrink-0 rounded-full border border-violet-400/35 bg-violet-950/60 px-2 py-0.5 text-[11px] font-medium text-violet-200 capitalize">
                            {ch.mood}
                          </span>
                        </div>

                        {ch.shortDescription && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                            {ch.shortDescription}
                          </p>
                        )}

                        {/* Location Row */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                          {ch.currentLocationName ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                                isHere
                                  ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                                  : "border-emerald-500/35 bg-emerald-950/50 text-emerald-200"
                              }`}
                            >
                              <span>{ch.currentLocationName}</span>
                              {isHere && (
                                <span className="text-[10px] text-sky-300">
                                  (Here)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-400">
                              Away / Off-schedule
                            </span>
                          )}

                          {ch.isRandomRoaming && (
                            <span className="rounded-md border border-amber-400/35 bg-amber-950/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                              Random
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Stats: Affection & Energy */}
                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="w-16 text-rose-300 font-medium">
                            Affection
                          </span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-rose-500 to-pink-400"
                              style={{ width: `${affectionPct}%` }}
                            />
                          </div>
                          <span className="w-8 text-right font-mono text-slate-300">
                            {ch.affection}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="w-16 text-amber-300 font-medium">
                            Energy
                          </span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300"
                              style={{ width: `${energyPct}%` }}
                            />
                          </div>
                          <span className="w-8 text-right font-mono text-slate-300">
                            {ch.energy}
                          </span>
                        </div>
                      </div>

                      {/* Status Note + Go Here button */}
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="truncate text-[11px] italic text-slate-400">
                          {ch.statusNote || "—"}
                        </span>

                        {ch.currentLocationId && !isHere && (
                          <button
                            type="button"
                            onClick={() => {
                              onTravelTo(ch.currentLocationId!);
                              onClose();
                            }}
                            className="shrink-0 rounded-lg border border-sky-400/45 bg-sky-600/25 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-600/45 transition cursor-pointer"
                          >
                            Go Here (+10m)
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
