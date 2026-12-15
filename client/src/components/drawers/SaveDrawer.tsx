import { useEffect, useState } from "react";
import {
  WEEKDAYS,
  type LoadedLocation,
  type RoamSceneState,
  type SaveSlotSummary,
} from "@vnplayer/shared";

export interface SaveDrawerProps {
  open: boolean;
  locations: readonly LoadedLocation[];
  onClose: () => void;
  onSceneLoaded: (scene: RoamSceneState) => void;
}

function formatMinute(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function SaveDrawer({
  open,
  locations,
  onClose,
  onSceneLoaded,
}: SaveDrawerProps) {
  const [saves, setSaves] = useState<SaveSlotSummary[]>([]);
  const [activeSaveId, setActiveSaveId] = useState("");
  const [checkpointName, setCheckpointName] = useState("");
  const [newName, setNewName] = useState("");
  const [playerName, setPlayerName] = useState("Player");
  const [startLocId, setStartLocId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStartLocId((prev) => prev || locations[0]?.id || "classroom");
    async function load() {
      const res = await fetch("/api/saves");
      if (!res.ok) return;
      const data = (await res.json()) as {
        saves: SaveSlotSummary[];
        activeSaveId: string;
      };
      setSaves(data.saves);
      setActiveSaveId(data.activeSaveId);
    }
    load();
  }, [open, locations]);

  if (!open) return null;

  async function handleCreateCheckpoint(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/saves/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: checkpointName.trim() || undefined,
        }),
      });
      if (!res.ok) throw new Error("Failed to save checkpoint");
      const data = (await res.json()) as {
        save: SaveSlotSummary;
        activeSaveId: string;
      };
      setSaves((prev) => [data.save, ...prev]);
      setActiveSaveId(data.activeSaveId);
      setCheckpointName("");
      setNotice(
        `Saved checkpoint "${data.save.name}". You are still on your current slot—load it anytime to return here.`
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Failed to save checkpoint"
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/saves", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim() || `Save ${saves.length + 1}`,
          playerName: playerName.trim() || "Player",
          startingLocationId: startLocId || locations[0]?.id || "classroom",
        }),
      });
      if (!res.ok) throw new Error("Failed to create save");
      const data = (await res.json()) as {
        save: SaveSlotSummary;
        scene: RoamSceneState;
      };
      setSaves((prev) => [data.save, ...prev]);
      setActiveSaveId(data.save.id);
      setNewName("");
      onSceneLoaded(data.scene);
      setNotice(`Created and loaded "${data.save.name}".`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to create save");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoad(saveId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/saves/${encodeURIComponent(saveId)}/load`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to load save");
      const data = (await res.json()) as {
        save: SaveSlotSummary;
        scene: RoamSceneState;
      };
      setActiveSaveId(data.save.id);
      onSceneLoaded(data.scene);
      setNotice(`Loaded "${data.save.name}".`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Load failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(saveId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/saves/${encodeURIComponent(saveId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete save");
      const data = (await res.json()) as {
        activeSaveId: string;
        scene: RoamSceneState;
      };
      setActiveSaveId(data.activeSaveId);
      onSceneLoaded(data.scene);
      const listRes = await fetch("/api/saves");
      if (listRes.ok) {
        const listData = (await listRes.json()) as { saves: SaveSlotSummary[] };
        setSaves(listData.saves);
      }
      setNotice("Save deleted.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Save Slots (SQLite)
            </h2>
            <p className="text-xs text-slate-400">
              All progress auto-saves to your active slot across restarts.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {notice && (
            <div className="rounded-lg border border-indigo-500/35 bg-indigo-950/50 px-3.5 py-2 text-xs text-indigo-200">
              {notice}
            </div>
          )}

          {/* Save Current State as Checkpoint */}
          <form
            onSubmit={handleCreateCheckpoint}
            className="rounded-xl border border-cyan-500/35 bg-cyan-950/20 p-4 space-y-2.5"
          >
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                Save Checkpoint
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Snapshot your current state (time, chats, trust, memories, relationships) into a separate slot so you can return to it later.
              </p>
            </div>
            <div className="flex gap-2 text-xs">
              <input
                type="text"
                value={checkpointName}
                onChange={(e) => setCheckpointName(e.target.value)}
                placeholder="Checkpoint name (optional)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white placeholder:text-slate-500"
              />
              <button
                disabled={busy}
                type="submit"
                className="shrink-0 rounded-lg bg-cyan-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
              >
                Save Checkpoint
              </button>
            </div>
          </form>

          {/* Create New Save */}
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              New Playthrough
            </h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Save Name</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Cafe Route"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Player Name</label>
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                />
              </div>
            </div>
            <div className="text-xs">
              <label className="block text-slate-400 mb-1">
                Starting Location
              </label>
              <select
                value={startLocId}
                onChange={(e) => setStartLocId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
            >
              + Create & Start New Save
            </button>
          </form>

          {/* Existing Saves */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Saved Timelines ({saves.length})
            </h3>
            {saves.map((s) => {
              const isActive = s.id === activeSaveId;
              const locName =
                locations.find((l) => l.id === s.currentLocationId)?.name ??
                s.currentLocationId;
              return (
                <div
                  key={s.id}
                  className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                    isActive
                      ? "border-indigo-400/60 bg-indigo-950/35"
                      : "border-slate-800 bg-slate-950/60"
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">
                        {s.name}
                      </span>
                      {isActive && (
                        <span className="rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-300">
                      Day {s.day} ({WEEKDAYS[s.weekdayIndex] ?? "Mon"}) ·{" "}
                      <span className="font-mono">
                        {formatMinute(s.minuteOfDay)}
                      </span>{" "}
                      · {locName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Player: {s.playerName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    {!isActive && (
                      <button
                        disabled={busy}
                        onClick={() => handleLoad(s.id)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500 cursor-pointer"
                      >
                        Load
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() => handleDelete(s.id)}
                      className="rounded-lg bg-rose-950/70 px-2.5 py-1.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
