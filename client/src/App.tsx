import { useCallback, useEffect, useState } from "react";
import type { RoamSceneState } from "@vnplayer/shared";
import { TopHud, type AppViewMode } from "./components/TopHud.tsx";
import { RoamView } from "./components/RoamView.tsx";
import { SpriteLab } from "./components/SpriteLab.tsx";

export function App() {
  const [viewMode, setViewMode] = useState<AppViewMode>("roam");
  const [scene, setScene] = useState<RoamSceneState | null>(null);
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
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <TopHud
        clock={scene?.clock ?? null}
        locationName={scene?.location.name}
        viewMode={viewMode}
        busy={busy}
        onChangeViewMode={setViewMode}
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
          <RoamView
            scene={scene}
            busy={busy}
            onMove={(targetLocationId) =>
              postWorldAction("/api/world/move", { targetLocationId })
            }
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
            Loading world scene...
          </div>
        )
      ) : (
        <SpriteLab />
      )}
    </div>
  );
}
