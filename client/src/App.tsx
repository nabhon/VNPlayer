import { useCallback, useEffect, useState } from "react";
import type {
  CharacterDirectoryEntry,
  OpenConversationResult,
  PresentNpc,
  RoamSceneState,
  WorldClock,
} from "@vnplayer/shared";
import { FloatingHud } from "./components/FloatingHud.tsx";
import { RoamView } from "./components/RoamView.tsx";
import { VNStage } from "./components/VNStage.tsx";
import { SettingsModal } from "./components/drawers/SettingsModal.tsx";
import { PresetEditor } from "./components/drawers/PresetEditor.tsx";
import { SaveDrawer } from "./components/drawers/SaveDrawer.tsx";
import { ContentEditor } from "./components/drawers/ContentEditor.tsx";
import { WorldPackDrawer } from "./components/drawers/WorldPackDrawer.tsx";
import { LorebookDrawer } from "./components/drawers/LorebookDrawer.tsx";
import { CharacterTrackerModal } from "./components/drawers/CharacterTrackerModal.tsx";

export function App() {
  const [scene, setScene] = useState<RoamSceneState | null>(null);
  const [activeNpc, setActiveNpc] = useState<PresentNpc | null>(null);
  const [activeCall, setActiveCall] = useState<{
    isRemoteCall: boolean;
    remoteLocationName: string | null;
    initialOpenResult: OpenConversationResult | null;
  } | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  const [editorsOpen, setEditorsOpen] = useState(false);
  const [packsOpen, setPacksOpen] = useState(false);
  const [lorebooksOpen, setLorebooksOpen] = useState(false);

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
      setActiveCall(null);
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

  const handleAcceptMoveInVN = useCallback(
    async (targetLocationId: string, companionCharacterIds: string[]) => {
      setBusy(true);
      try {
        const res = await fetch("/api/world/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetLocationId,
            companionCharacterIds,
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Move failed (${res.status})`);
        }
        const nextScene = (await res.json()) as RoamSceneState;
        setScene(nextScene);
        const primaryId = companionCharacterIds[0];
        const updatedNpc = nextScene.presentNpcs.find(
          (n) => n.characterId === primaryId
        );
        if (updatedNpc) {
          setActiveNpc(updatedNpc);
        }
        setActiveCall(null);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to move");
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleCallCharacter = useCallback(
    async (
      ch: CharacterDirectoryEntry
    ): Promise<{ answered: boolean; missedCallsTonight?: number; message?: string }> => {
      setBusy(true);
      try {
        const openRes = await fetch("/api/chat/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: ch.characterId,
            isRemoteCall: true,
          }),
        });
        if (!openRes.ok) {
          const errBody = (await openRes.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Call failed (${openRes.status})`);
        }
        const data = (await openRes.json()) as OpenConversationResult;
        handleClockUpdate(data.clock);

        if (data.mode === "missed" || data.answered === false) {
          const missed = data.missedCallsTonight ?? 1;
          return {
            answered: false,
            missedCallsTonight: missed,
            message: `${ch.name} did not pick up (${missed} missed ${missed === 1 ? "call" : "calls"} tonight).`,
          };
        }

        const remoteNpc: PresentNpc = {
          characterId: ch.characterId,
          name: ch.name,
          base: data.characterState.currentBase ?? ch.base,
          face: data.characterState.currentFace ?? ch.face,
          availableBases: ch.availableBases,
          availableFaces: ch.availableFaces,
          spriteScale: ch.spriteScale ?? 1,
          spriteOffsetX: ch.spriteOffsetX ?? 0,
          spriteOffsetY: ch.spriteOffsetY ?? 0,
          mood: data.characterState.mood ?? ch.mood,
          slot: {
            id: "comms_holo",
            xPercent: 50,
            yPercent: 50,
            scale: 1,
            zIndex: 20,
          },
        };

        setActiveNpc(remoteNpc);
        setActiveCall({
          isRemoteCall: true,
          remoteLocationName: ch.currentLocationName,
          initialOpenResult: data,
        });
        setError(null);
        return { answered: true };
      } finally {
        setBusy(false);
      }
    },
    [handleClockUpdate]
  );

  const handleAcceptComeOver = useCallback(async (characterId: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/world/summon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(errBody?.error ?? `Summon failed (${res.status})`);
      }
      const nextScene = (await res.json()) as RoamSceneState;
      setScene(nextScene);
      const arrivedNpc = nextScene.presentNpcs.find(
        (n) => n.characterId === characterId
      );
      if (arrivedNpc) {
        setActiveNpc(arrivedNpc);
      }
      setActiveCall(null);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to bring operator over"
      );
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const handleLeaveVN = useCallback(() => {
    setActiveNpc(null);
    setActiveCall(null);
    fetchScene();
  }, [fetchScene]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#0a0c10] text-neutral-100">
      <FloatingHud
        clock={scene?.clock ?? null}
        locationName={scene?.location.name}
        showTimeControls={activeNpc === null}
        showUtilityButtons={activeNpc === null}
        busy={busy}
        onWait={(minutes) => postWorldAction("/api/world/wait", { minutes })}
        onSkipPeriod={(period) => postWorldAction("/api/world/skip-period", { period })}
        onSleep={() => postWorldAction("/api/world/sleep")}
        onOpenCharacters={() => setTrackerOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {error && (
        <div className="fixed top-20 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2.5 border border-rose-500/60 border-l-4 border-l-rose-500 bg-black/90 px-4 py-2.5 font-mono text-xs text-rose-200 shadow-2xl backdrop-blur-md">
          <span className="text-rose-400 font-bold tracking-wider">ALERT //</span>
          <span>{error}</span>
        </div>
      )}

      {scene ? (
        activeNpc ? (
          <VNStage
            npc={activeNpc}
            presentNpcs={scene.presentNpcs}
            location={scene.location}
            isRemoteCall={Boolean(activeCall?.isRemoteCall)}
            remoteLocationName={activeCall?.remoteLocationName ?? null}
            initialOpenResult={activeCall?.initialOpenResult ?? null}
            onClockUpdate={handleClockUpdate}
            onAcceptMove={handleAcceptMoveInVN}
            onAcceptComeOver={handleAcceptComeOver}
            onLeave={handleLeaveVN}
          />
        ) : (
          <RoamView
            scene={scene}
            busy={busy}
            onMove={(targetLocationId) =>
              postWorldAction("/api/world/move", { targetLocationId })
            }
            onSelectNpc={(npc) => {
              setActiveCall(null);
              setActiveNpc(npc);
            }}
          />
        )
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#0a0c10] font-mono">
          <div className="h-0.5 w-32 overflow-hidden bg-white/10">
            <div className="h-full w-1/2 bg-cyan-400 animate-pulse" />
          </div>
          <div className="text-xs tracking-[0.25em] text-neutral-400 uppercase">
            PRTS // INITIALIZING RHODES ISLAND TERMINAL...
          </div>
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onOpenPresets={() => setPresetOpen(true)}
        onOpenEditors={() => setEditorsOpen(true)}
        onOpenSaves={() => setSavesOpen(true)}
        onOpenPacks={() => setPacksOpen(true)}
        onOpenLorebooks={() => setLorebooksOpen(true)}
        onRoamingModeChanged={fetchScene}
      />

      <CharacterTrackerModal
        open={trackerOpen}
        currentLocationId={scene?.location.id ?? null}
        onClose={() => setTrackerOpen(false)}
        onTalkCharacter={(ch) => {
          const present = scene?.presentNpcs.find(
            (n) => n.characterId === ch.characterId
          );
          const targetNpc: PresentNpc = present ?? {
            characterId: ch.characterId,
            name: ch.name,
            base: ch.base,
            face: ch.face,
            availableBases: ch.availableBases,
            availableFaces: ch.availableFaces,
            spriteScale: ch.spriteScale ?? 1,
            spriteOffsetX: ch.spriteOffsetX ?? 0,
            spriteOffsetY: ch.spriteOffsetY ?? 0,
            mood: ch.mood,
            slot: {
              id: "tracker_talk",
              xPercent: 50,
              yPercent: 64,
              scale: 1,
              zIndex: 1,
            },
          };
          setActiveCall(null);
          setActiveNpc(targetNpc);
        }}
        onCallCharacter={handleCallCharacter}
        onSceneChanged={fetchScene}
      />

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
      <WorldPackDrawer
        open={packsOpen}
        onClose={() => setPacksOpen(false)}
        onImported={fetchScene}
      />
      <LorebookDrawer
        open={lorebooksOpen}
        onClose={() => setLorebooksOpen(false)}
      />
    </div>
  );
}
