import { useEffect, useMemo, useState } from "react";
import type {
  CharacterDirectoryEntry,
  LoadedLocation,
  RoamSceneState,
  WorldClock,
} from "@vnplayer/shared";
import { SpriteRenderer } from "../SpriteRenderer.tsx";

export interface ScenarioModalProps {
  open: boolean;
  clock: WorldClock;
  currentLocationId: string;
  locations: readonly LoadedLocation[];
  onClose: () => void;
  onScenarioStarted: (
    nextScene: RoamSceneState,
    characterIds: string[],
    prompt: string
  ) => void;
}

function parseHhMm(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function ScenarioModal({
  open,
  clock,
  currentLocationId,
  locations,
  onClose,
  onScenarioStarted,
}: ScenarioModalProps) {
  const [characters, setCharacters] = useState<CharacterDirectoryEntry[]>([]);
  const [loadingChars, setLoadingChars] = useState(false);
  const [search, setSearch] = useState("");

  const [mode, setMode] = useState<"participant" | "narrator">("participant");
  const [targetTime, setTargetTime] = useState(clock.formattedTime);
  const [locationId, setLocationId] = useState(currentLocationId);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTargetTime(clock.formattedTime);
    setLocationId(currentLocationId || locations[0]?.id || "");
    setError(null);
    setSearch("");

    let cancelled = false;
    setLoadingChars(true);
    fetch("/api/world/characters")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { characters?: CharacterDirectoryEntry[] } | null) => {
        if (!cancelled && data?.characters) {
          setCharacters(data.characters);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingChars(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, clock.formattedTime, currentLocationId, locations]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !starting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, starting, onClose]);

  const groupedLocations = useMemo(() => {
    const groups = new Map<string, LoadedLocation[]>();
    for (const loc of locations) {
      if (loc.isPrivateRoom) continue;
      const sector = loc.sector?.trim() || "RHODES ISLAND SECTORS";
      const list = groups.get(sector) ?? [];
      list.push(loc);
      groups.set(sector, list);
    }
    return Array.from(groups.entries());
  }, [locations]);

  const filteredCharacters = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.characterId.toLowerCase().includes(q) ||
        (c.faction ?? "").toLowerCase().includes(q)
    );
  }, [characters, search]);

  const targetMinute = parseHhMm(targetTime);
  const isNextDay =
    targetMinute !== null && targetMinute < clock.minuteOfDay;

  if (!open) return null;

  function toggleOperator(charId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(charId)) {
        return prev.filter((id) => id !== charId);
      }
      if (prev.length >= 3) return prev;
      return [...prev, charId];
    });
  }

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (starting) return;
    if (!locationId) {
      setError("Please select a sector.");
      return;
    }
    if (mode === "narrator" && selectedIds.length < 2) {
      setError("Narrator Mode requires 2 to 3 operators.");
      return;
    }
    if (selectedIds.length === 0) {
      setError("Please select 1 to 3 operators.");
      return;
    }
    if (!prompt.trim()) {
      setError("Please describe the scenario.");
      return;
    }

    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetTime,
          locationId,
          characterIds: selectedIds,
          prompt: prompt.trim(),
          mode,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(errBody?.error ?? `Failed to start scenario (${res.status})`);
      }
      const nextScene = (await res.json()) as RoamSceneState;
      const chosenIds = [...selectedIds];
      const chosenPrompt = prompt.trim();
      setSelectedIds([]);
      setPrompt("");
      onClose();
      onScenarioStarted(nextScene, chosenIds, chosenPrompt);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start scenario");
    } finally {
      setStarting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !starting) onClose();
      }}
    >
      <form
        onSubmit={handleStart}
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden border border-cyan-400/35 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="ak-stripes flex items-center justify-between gap-2 border-b border-white/12 bg-black/45 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex items-stretch gap-3">
            <div className="w-1 bg-cyan-400" />
            <div>
              <div className="font-mono text-[10px] tracking-[0.22em] text-cyan-400 uppercase">
                PRTS // SCENARIO SIMULATOR
              </div>
              <h2 className="text-base font-bold tracking-wide text-white uppercase">
                Stage Custom Scenario
              </h2>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="border border-white/20 bg-white/5 px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-neutral-300 transition hover:border-white/50 hover:bg-white/10 hover:text-white cursor-pointer disabled:opacity-45"
          >
            CLOSE
          </button>
        </div>

        {/* Body */}
        <div className="ak-scroll flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 text-xs">
          {error && (
            <div className="border border-rose-500/60 border-l-4 border-l-rose-500 bg-rose-950/30 px-3.5 py-2 font-mono text-xs text-rose-200">
              ALERT // {error}
            </div>
          )}

          {/* Mode Selector */}
          <div className="space-y-1.5">
            <label className="font-mono text-[10px] font-bold tracking-[0.18em] text-neutral-300 uppercase">
              00 // Scenario Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode("participant");
                  setError(null);
                }}
                className={`border px-3 py-2 text-left transition cursor-pointer ${
                  mode === "participant"
                    ? "border-cyan-400/80 bg-cyan-500/15 text-white"
                    : "border-white/15 bg-black/40 text-neutral-400 hover:border-white/35 hover:text-neutral-200"
                }`}
              >
                <div className="font-mono text-[11px] font-bold uppercase tracking-wider">
                  Play in Scene
                </div>
                <div className="mt-0.5 text-[10px] text-neutral-400">
                  1–3 operators · You participate in the conversation
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("narrator");
                  setError(null);
                }}
                className={`border px-3 py-2 text-left transition cursor-pointer ${
                  mode === "narrator"
                    ? "border-amber-400/80 bg-amber-500/15 text-white"
                    : "border-white/15 bg-black/40 text-neutral-400 hover:border-white/35 hover:text-neutral-200"
                }`}
              >
                <div className="font-mono text-[11px] font-bold uppercase tracking-wider">
                  Narrator Mode
                </div>
                <div className="mt-0.5 text-[10px] text-neutral-400">
                  2–3 operators only · You direct from outside the scene
                </div>
              </button>
            </div>
          </div>

          {/* Row 1: Time & Room */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-mono text-[10px] font-bold tracking-[0.18em] text-neutral-300 uppercase">
                  01 // Time (HH:MM)
                </label>
                <span
                  className={`border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${
                    isNextDay
                      ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                      : "border-cyan-400/50 bg-cyan-500/10 text-cyan-200"
                  }`}
                >
                  {isNextDay
                    ? `NEXT DAY · DAY ${clock.day + 1}`
                    : `TODAY · DAY ${clock.day}`}
                </span>
              </div>
              <input
                type="time"
                value={targetTime}
                onChange={(e) => setTargetTime(e.target.value)}
                required
                className="w-full border border-white/15 bg-[#151921] px-3 py-2 font-mono text-sm text-white focus:border-cyan-400 focus:outline-none"
              />
              <p className="text-[11px] text-neutral-500">
                Current time: {clock.formattedTime} (Day {clock.day}). Earlier times automatically advance to tomorrow.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] font-bold tracking-[0.18em] text-neutral-300 uppercase">
                02 // Location Sector
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                required
                className="w-full border border-white/15 bg-[#151921] px-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
              >
                {groupedLocations.map(([sector, locs]) => (
                  <optgroup key={sector} label={sector}>
                    {locs.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <p className="text-[11px] text-neutral-500">
                You and all selected operators will be moved here and locked from routines until you end the scenario.
              </p>
            </div>
          </div>

          {/* Row 2: Operator Selection (1-3) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[10px] font-bold tracking-[0.18em] text-neutral-300 uppercase">
                03 // Select Operators ({selectedIds.length}/3)
              </div>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter operators..."
                className="w-44 border border-white/15 bg-[#151921] px-2.5 py-1 text-xs text-white placeholder-neutral-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {loadingChars ? (
              <div className="border border-white/10 bg-[#151921] p-4 text-center font-mono text-neutral-400">
                LOADING OPERATOR ROSTER...
              </div>
            ) : (
              <div className="ak-scroll max-h-52 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 pr-1">
                {filteredCharacters.map((ch) => {
                  const selIdx = selectedIds.indexOf(ch.characterId);
                  const isSelected = selIdx !== -1;
                  const atMax = !isSelected && selectedIds.length >= 3;
                  return (
                    <button
                      key={ch.characterId}
                      type="button"
                      disabled={atMax}
                      onClick={() => toggleOperator(ch.characterId)}
                      className={`group flex items-center gap-2.5 border p-2 text-left transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        isSelected
                          ? "border-cyan-400 bg-cyan-500/15 text-white"
                          : "border-white/10 bg-[#151921] text-neutral-300 hover:border-white/30"
                      }`}
                    >
                      <div className="relative h-10 w-10 shrink-0 overflow-hidden border border-white/15 bg-black">
                        <SpriteRenderer
                          characterId={ch.characterId}
                          availableBases={ch.availableBases}
                          availableFaces={ch.availableFaces}
                          base={ch.base}
                          face={ch.face}
                          animateOnChange={false}
                          className="h-24 w-24 -translate-x-7 -translate-y-2 max-w-none"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">
                          {ch.name}
                        </div>
                        <div className="truncate font-mono text-[9px] text-neutral-400 uppercase">
                          {isSelected
                            ? selIdx === 0
                              ? "#1 LEAD"
                              : `#${selIdx + 1} CAST`
                            : ch.operatorClass || ch.faction || "OPERATOR"}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Row 3: Scenario Prompt */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] font-bold tracking-[0.18em] text-neutral-300 uppercase">
              04 // Scenario Premise
            </label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              required
              placeholder="e.g. Late-night rainstorm hits the landship. You accidentally find Texas and Lappland in the Canteen arguing over an old Siracusan package..."
              className="w-full resize-none border border-white/15 bg-[#151921] px-3 py-2 text-sm text-white placeholder-neutral-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-white/12 bg-black/50 px-4 sm:px-6 py-3">
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="border border-white/15 bg-white/5 px-4 py-2 font-mono text-xs uppercase tracking-wider text-neutral-300 transition hover:border-white/40 hover:text-white cursor-pointer disabled:opacity-45"
          >
            CANCEL
          </button>
          <button
            type="submit"
            disabled={starting || selectedIds.length === 0 || !prompt.trim()}
            className="border border-cyan-400 bg-cyan-500/20 px-5 py-2 font-mono text-xs font-semibold uppercase tracking-widest text-cyan-100 transition hover:bg-cyan-500/35 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {starting ? "INITIALIZING..." : "START SCENARIO"}
          </button>
        </div>
      </form>
    </div>
  );
}
