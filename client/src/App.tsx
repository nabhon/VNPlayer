import { useCallback, useEffect, useState } from "react";
import type { PresentNpc, RoamSceneState, WorldClock } from "@vnplayer/shared";
import { TopHud, type AppViewMode } from "./components/TopHud.tsx";
import { RoamView } from "./components/RoamView.tsx";
import { VNStage } from "./components/VNStage.tsx";
import { SpriteLab } from "./components/SpriteLab.tsx";
import { PresetEditor } from "./components/drawers/PresetEditor.tsx";
import { SaveDrawer } from "./components/drawers/SaveDrawer.tsx";
import { ContentEditor } from "./components/drawers/ContentEditor.tsx";

export function App() {
  const [viewMode, setViewMode] = useState<AppViewMode>("roam");
  const [scene, setScene] = useState<RoamSceneState | null>(null);
  const [activeNpc, setActiveNpc] = useState<PresentNpc | null>(null);
  const [presetOpen, setPresetOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  const [editorsOpen, setEditorsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchScene = useCallback(async () => {
    try {
      const res = await fetch("/api/world/scene");
      if (!res.ok) throw new Error("Failed to load world scene");
      const data = (await res.json()) as RoamSceneState;
      setScene(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect to server");
    }
  }, []);

  useEffect(() => {
    fetchScene();
  }, [fetchScene]);

  async function postWorldAction(url: string, body?: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error ?? `Request failed (${res.status})`);
      }
      const nextScene = (await res.json()) as RoamSceneState;
      setScene(nextScene);
      setActiveNpc(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const handleClockUpdate = useCallback((clock: WorldClock) => {
    setScene((prev) => (prev ? { ...prev, clock } : prev));
  }, []);

  const handleLeaveVN = useCallback(() => {
    setActiveNpc(null);
    fetchScene();
  }, [fetchScene]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <TopHud
        clock={scene?.clock ?? null}
        locationName={scene?.location.name}
        viewMode={viewMode}
        busy={busy || activeNpc !== null}
        onChangeViewMode={(mode) => {
          setViewMode(mode);
          if (mode !== "roam") setActiveNpc(null);
        }}
        onOpenPresets={() => setPresetOpen(true)}
        onOpenSaves={() => setSavesOpen(true)}
        onOpenEditors={() => setEditorsOpen(true)}
        onWait={(minutes) => postWorldAction("/api/world/wait", { minutes })}
        onSleep={() => postWorldAction("/api/world/sleep")}
      />

      {error && (
        <div className="mx-5 mt-4 rounded-lg border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {viewMode === "roam" ? (
        scene ? (
          activeNpc ? (
            <VNStage
              npc={activeNpc}
              location={scene.location}
              onClockUpdate={handleClockUpdate}
              onLeave={handleLeaveVN}
            />
          ) : (
            <RoamView
              scene={scene}
              busy={busy}
              onMove={(targetLocationId) =>
                postWorldAction("/api/world/move", { targetLocationId })
              }
              onSelectNpc={(npc) => setActiveNpc(npc)}
            />
          )
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
            Loading world scene...
          </div>
        )
      ) : (
        <SpriteLab />
      )}

      <PresetEditor open={presetOpen} onClose={() => setPresetOpen(false)} />
      <SaveDrawer
        open={savesOpen}
        locations={scene?.allLocations ?? []}
        onClose={() => setSavesOpen(false)}
        onSceneLoaded={(nextScene) => {
          setScene(nextScene);
          setActiveNpc(null);
        }}
      />
      <ContentEditor
        open={editorsOpen}
        onClose={() => setEditorsOpen(false)}
        onDataChanged={fetchScene}
      />
    </div>
  );
}
