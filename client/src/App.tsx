import { flushSync } from "react-dom";
import { lazy, Suspense, useRef, useCallback, useEffect, useState } from "react";
import { initializeAssets, refreshAssets, warmScene } from "./hooks/useAssetPreloader.ts";
import { assets, measure } from "./services/assetManager.ts";
import type {
  CharacterDirectoryEntry,
  EncounterRecord,
  IncomingCallEvent,
  OpenConversationResult,
  PresentNpc,
  RoamSceneState,
  WorldClock,
} from "@vnplayer/shared";
import { FloatingHud } from "./components/FloatingHud.tsx";
import { LandshipMapModal } from "./components/LandshipMapModal.tsx";
import { RoamView } from "./components/RoamView.tsx";
import { VNStage } from "./components/VNStage.tsx";
import { SaveDrawer } from "./components/drawers/SaveDrawer.tsx";
import { CharacterTrackerModal } from "./components/drawers/CharacterTrackerModal.tsx";
import { ScenarioModal } from "./components/drawers/ScenarioModal.tsx";

const ContentEditor = lazy(() => import("./components/drawers/ContentEditor.tsx").then((m) => ({ default: m.ContentEditor })));
const PresetEditor = lazy(() => import("./components/drawers/PresetEditor.tsx").then((m) => ({ default: m.PresetEditor })));
const WorldPackDrawer = lazy(() => import("./components/drawers/WorldPackDrawer.tsx").then((m) => ({ default: m.WorldPackDrawer })));
const LorebookDrawer = lazy(() => import("./components/drawers/LorebookDrawer.tsx").then((m) => ({ default: m.LorebookDrawer })));
const SettingsModal = lazy(() => import("./components/drawers/SettingsModal.tsx").then((m) => ({ default: m.SettingsModal })));

function LoadingNotice() {
  return (
    <div role="status" className="fixed bottom-5 right-5 z-[200] bg-black/80 px-4 py-2 text-sm text-white">
      Loading?
    </div>
  );
}

const TALK_SESSION_KEY = "vn.activeTalkSession";
const PAUSED_GROUP_KEY = "vn.pausedGroupSession";

interface PausedGroupSession {
  saveId: string;
  locationId: string;
  participantIds: string[];
}

function readPausedGroupSession(): PausedGroupSession | null {
  try {
    const raw = localStorage.getItem(PAUSED_GROUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PausedGroupSession>;
    if (
      !parsed.saveId ||
      !parsed.locationId ||
      !Array.isArray(parsed.participantIds) ||
      parsed.participantIds.length < 2
    ) {
      return null;
    }
    return parsed as PausedGroupSession;
  } catch {
    return null;
  }
}

function writePausedGroupSession(session: PausedGroupSession): void {
  try {
    localStorage.setItem(PAUSED_GROUP_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

function clearPausedGroupSession(): void {
  try {
    localStorage.removeItem(PAUSED_GROUP_KEY);
  } catch {
    // ignore storage errors
  }
}

interface PersistedTalkSession {
  saveId: string;
  locationId: string;
  characterId: string;
  participantIds: string[];
  isRemoteCall?: boolean;
  remoteLocationName?: string | null;
  remoteNpc?: PresentNpc | null;
  scenarioId?: string | null;
}

function readPersistedTalkSession(): PersistedTalkSession | null {
  try {
    const raw = localStorage.getItem(TALK_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedTalkSession>;
    if (!parsed.saveId || !parsed.characterId || !Array.isArray(parsed.participantIds)) {
      return null;
    }
    return parsed as PersistedTalkSession;
  } catch {
    return null;
  }
}

function writePersistedTalkSession(session: PersistedTalkSession): void {
  try {
    localStorage.setItem(TALK_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

function clearPersistedTalkSession(): void {
  try {
    localStorage.removeItem(TALK_SESSION_KEY);
    sessionStorage.removeItem("vn.delivery");
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const revision = useRef(0);
  const [loading, setLoading] = useState(false);

  const [scene, updateScene] = useState<RoamSceneState | null>(null);
  const setScene = useCallback((next: RoamSceneState) => {
    revision.current++;
    void warmScene(next);
    updateScene(next);
  }, []);
  const [activeNpc, setActiveNpc] = useState<PresentNpc | null>(null);
  const [playback, setPlayback] = useState<{ record: EncounterRecord; roster: PresentNpc[]; replay: boolean }>();
  const [scenarioLaunch, setScenarioLaunch] = useState<{
    key: string;
    participants: PresentNpc[];
    prompt: string;
  } | null>(null);
  const [activeCall, setActiveCall] = useState<{
    isRemoteCall: boolean;
    remoteLocationName: string | null;
    initialOpenResult: OpenConversationResult | null;
  } | null>(null);
  const [restoredTalk, setRestoredTalk] = useState<{
    participants?: PresentNpc[];
    isRestored: boolean;
  } | null>(null);
  const [liveParticipantIds, setLiveParticipantIds] = useState<string[]>([]);
  const [pausedGroup, setPausedGroup] = useState<PausedGroupSession | null>(() =>
    readPausedGroupSession()
  );
  const restoredTalkRef = useRef(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [endScenarioConfirmOpen, setEndScenarioConfirmOpen] = useState(false);
  const [dndEnabled, setDndEnabled] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  const [editorsOpen, setEditorsOpen] = useState(false);
  const [packsOpen, setPacksOpen] = useState(false);
  const [lorebooksOpen, setLorebooksOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vnMovePickerOpen, setVnMovePickerOpen] = useState(false);
  const [vnInputLocked, setVnInputLocked] = useState(false);
  const [moveSuggestionRequest, setMoveSuggestionRequest] = useState<{
    nonce: number;
    locationId: string;
    locationName: string;
  } | null>(null);

  const fetchScene = useCallback(async () => {
    const ticket = ++revision.current;
    try {
      const start = performance.now();
      const ready = initializeAssets();
      const res = await fetch("/api/world/scene");
      if (!res.ok) throw new Error("Failed to load world scene");
      const data = (await res.json()) as RoamSceneState;
      measure("scene-api", start);
      await ready;
      if (ticket !== revision.current) return;
      setScene(data);
      setError(null);
    } catch (err) {
      if (ticket !== revision.current) return;
      setError(err instanceof Error ? err.message : "Failed to connect to server");
    }
  }, [setScene]);

  async function refreshContent() {
    await refreshAssets();
    await fetchScene();
  }

  useEffect(() => {
    fetchScene();
    fetch("/api/dnd")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { dndEnabled?: boolean } | null) => {
        if (typeof data?.dndEnabled === "boolean") {
          setDndEnabled(data.dndEnabled);
        }
      })
      .catch(() => {});
  }, [fetchScene]);

  const transitionScene = useCallback(async (
    next: RoamSceneState, ticket: number, after: () => void
  ) => {
    if (ticket !== revision.current) return;
    assets.cancelSpeculation();
    let timeout: number | undefined;
    try {
      await Promise.race([
        warmScene(next),
        new Promise<void>((resolve) => { timeout = window.setTimeout(resolve, 1500); }),
      ]);
    } finally {
      window.clearTimeout(timeout);
    }
    const commit = () => {
      if (ticket !== revision.current) return;
      updateScene(next);
      after();
    };
    if (ticket !== revision.current) return;
    if (document.startViewTransition && document.documentElement.dataset.motion !== "reduced" &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const transition = document.startViewTransition(() => flushSync(commit));
      await transition.updateCallbackDone;
    } else {
      commit();
    }
  }, []);

  // Restore active Talk Mode session once after a page refresh / mobile tab reload
  useEffect(() => {
    if (!scene || restoredTalkRef.current) return;
    restoredTalkRef.current = true;
    const saved = readPersistedTalkSession();
    if (!saved || saved.saveId !== scene.saveId) return;

    if (saved.isRemoteCall && saved.remoteNpc) {
      setActiveCall({
        isRemoteCall: true,
        remoteLocationName: saved.remoteLocationName ?? null,
        initialOpenResult: null,
      });
      setRestoredTalk({ isRestored: true });
      setActiveNpc(saved.remoteNpc);
      return;
    }

    if (saved.locationId !== scene.location.id) {
      clearPersistedTalkSession();
      return;
    }
    if (saved.scenarioId && scene.activeScenario?.id !== saved.scenarioId) {
      clearPersistedTalkSession();
      return;
    }

    const roster = saved.participantIds
      .map((id) => scene.presentNpcs.find((n) => n.characterId === id))
      .filter((n): n is PresentNpc => Boolean(n));
    const primary =
      roster[0] ?? scene.presentNpcs.find((n) => n.characterId === saved.characterId);
    if (!primary) {
      clearPersistedTalkSession();
      return;
    }
    setActiveCall(null);
    setRestoredTalk({
      participants: roster.length > 1 ? roster : undefined,
      isRestored: true,
    });
    setActiveNpc(primary);
  }, [scene]);

  // Persist active Talk Mode session so mobile browser tab eviction doesn't kick user to Roam
  useEffect(() => {
    if (!scene || !activeNpc || playback) return;
    const participantIds =
      liveParticipantIds.length > 0
        ? liveParticipantIds
        : (scenarioLaunch?.participants ?? restoredTalk?.participants ?? [activeNpc]).map(
            (p) => p.characterId
          );
    writePersistedTalkSession({
      saveId: scene.saveId,
      locationId: scene.location.id,
      characterId: activeNpc.characterId,
      participantIds,
      isRemoteCall: Boolean(activeCall?.isRemoteCall),
      remoteLocationName: activeCall?.remoteLocationName ?? null,
      remoteNpc: activeCall?.isRemoteCall ? activeNpc : null,
      scenarioId: scene.activeScenario?.id ?? null,
    });
  }, [scene, activeNpc, playback, liveParticipantIds, scenarioLaunch, restoredTalk, activeCall]);

  useEffect(() => {
    if (!busy) {
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setLoading(true), 250);
    return () => window.clearTimeout(timer);
  }, [busy]);

  async function postWorldAction(url: string, body?: Record<string, unknown>) {
    const ticket = ++revision.current;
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
      const finish = () => {
        setActiveNpc(null);
        setActiveCall(null);
        setError(null);
      };
      if (ticket !== revision.current) return;
      const leaving = scene?.presentNpcs.some((p) =>
        !nextScene.presentNpcs.some((next) => next.characterId === p.characterId));
      if (nextScene.location.id !== scene?.location.id || leaving) {
        await transitionScene(nextScene, ticket, finish);
      } else {
        setScene(nextScene);
        finish();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const handleClockUpdate = useCallback((clock: WorldClock) => {
    updateScene((prev) => (prev ? { ...prev, clock } : prev));
  }, []);

  const handleAcceptMoveInVN = useCallback(
    async (targetLocationId: string, companionCharacterIds: string[]) => {
      const ticket = ++revision.current;
      setBusy(true);
      try {
        const res = await fetch("/api/world/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetLocationId,
            companionCharacterIds,
            inConversation: true,
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Move failed (${res.status})`);
        }
        const nextScene = (await res.json()) as RoamSceneState;
        await transitionScene(nextScene, ticket, () => {
          const primaryId = companionCharacterIds[0];
          const updatedNpc = nextScene.presentNpcs.find(
            (n) => n.characterId === primaryId
          );
          if (updatedNpc) {
            setActiveNpc(updatedNpc);
          }
          setActiveCall(null);
          setError(null);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to move");
      } finally {
        setBusy(false);
      }
    },
    [transitionScene]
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

  const handleVisitCharacter = useCallback(
    async (
      ch: CharacterDirectoryEntry
    ): Promise<{ answered: boolean; missedCallsTonight?: number; message?: string }> => {
      setBusy(true);
      try {
        const res = await fetch("/api/world/visit-room", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ characterId: ch.characterId }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errBody?.error ?? `Visit failed (${res.status})`);
        }
        const data = (await res.json()) as {
          answered: boolean;
          missedCallsTonight?: number;
          message?: string;
          clock: WorldClock;
          scene?: RoamSceneState;
        };
        handleClockUpdate(data.clock);
        if (!data.answered || !data.scene) {
          const missed = data.missedCallsTonight ?? 1;
          return {
            answered: false,
            missedCallsTonight: missed,
            message:
              data.message ??
              `No answer — ${ch.name} did not open the door (${missed} missed tonight).`,
          };
        }

        const nextScene = data.scene;
        const present = nextScene.presentNpcs.find(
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
            id: "tracker_visit",
            xPercent: 50,
            yPercent: 64,
            scale: 1,
            zIndex: 1,
          },
        };
        setScene(nextScene);
        setActiveCall(null);
        setRestoredTalk(null);
        setLiveParticipantIds([targetNpc.characterId]);
        setActiveNpc(targetNpc);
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
    clearPersistedTalkSession();
    if (scene && !playback && !activeCall?.isRemoteCall && !scene.activeScenario) {
      const currentIds =
        liveParticipantIds.length > 0
          ? liveParticipantIds
          : (
              scenarioLaunch?.participants ??
              restoredTalk?.participants ??
              (activeNpc ? [activeNpc] : [])
            ).map((p) => p.characterId);
      if (currentIds.length >= 2) {
        const paused: PausedGroupSession = {
          saveId: scene.saveId,
          locationId: scene.location.id,
          participantIds: currentIds,
        };
        writePausedGroupSession(paused);
        setPausedGroup(paused);
      }
    }
    setPlayback(undefined);
    setActiveNpc(null);
    setActiveCall(null);
    setScenarioLaunch(null);
    setRestoredTalk(null);
    setLiveParticipantIds([]);
    setVnMovePickerOpen(false);
    setVnInputLocked(false);
    setMoveSuggestionRequest(null);
    fetchScene();
  }, [
    scene,
    playback,
    activeCall,
    liveParticipantIds,
    scenarioLaunch,
    restoredTalk,
    activeNpc,
    fetchScene,
  ]);

  const pausedGroupParticipants =
    scene &&
    !scene.activeScenario &&
    pausedGroup &&
    pausedGroup.saveId === scene.saveId &&
    pausedGroup.locationId === scene.location.id
      ? pausedGroup.participantIds
          .map((id) => scene.presentNpcs.find((n) => n.characterId === id))
          .filter((n): n is PresentNpc => Boolean(n))
      : [];

  const handleDismissPausedGroup = useCallback(() => {
    clearPausedGroupSession();
    setPausedGroup(null);
  }, []);

  const handleResumeGroup = useCallback(() => {
    if (pausedGroupParticipants.length < 2) return;
    setActiveCall(null);
    setScenarioLaunch(null);
    setRestoredTalk({
      participants: pausedGroupParticipants,
      isRestored: true,
    });
    setLiveParticipantIds(pausedGroupParticipants.map((p) => p.characterId));
    setActiveNpc(pausedGroupParticipants[0]!);
    setError(null);
  }, [pausedGroupParticipants]);

  const handleResumeScenario = useCallback(async () => {
    if (!scene?.activeScenario) return;
    const scenario = scene.activeScenario;
    let targetScene = scene;

    if (scenario.locationId && scenario.locationId !== scene.location.id) {
      setBusy(true);
      try {
        const res = await fetch("/api/world/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetLocationId: scenario.locationId }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errBody?.error ?? `Failed to return to scenario location (${res.status})`);
        }
        targetScene = (await res.json()) as RoamSceneState;
        setScene(targetScene);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to resume scenario");
        return;
      } finally {
        setBusy(false);
      }
    }

    const cast = scenario.characterIds
      .map((id) => targetScene.presentNpcs.find((n) => n.characterId === id))
      .filter((n): n is PresentNpc => Boolean(n));
    if (cast.length === 0) {
      setError("Scenario participants are not present in this sector.");
      return;
    }

    setActiveCall(null);
    setScenarioLaunch(null);
    setRestoredTalk({
      participants: cast,
      isRestored: true,
    });
    setLiveParticipantIds(cast.map((p) => p.characterId));
    setActiveNpc(cast[0]!);
    setError(null);
  }, [scene, setScene]);

  const handleToggleDnd = useCallback(async () => {
    const next = !dndEnabled;
    setDndEnabled(next);
    try {
      const res = await fetch("/api/dnd", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dndEnabled: next }),
      });
      if (res.ok) {
        const data = (await res.json()) as { dndEnabled: boolean };
        setDndEnabled(data.dndEnabled);
      }
    } catch {
      // ignore
    }
  }, [dndEnabled]);

  const handleDeclineIncomingCall = useCallback(async () => {
    await postWorldAction("/api/world/incoming/decline");
  }, [postWorldAction]);

  const handleAnswerIncomingCall = useCallback(
    async (call: IncomingCallEvent) => {
      setBusy(true);
      try {
        const ansRes = await fetch("/api/world/incoming/answer", {
          method: "POST",
        });
        if (!ansRes.ok) throw new Error("Failed to answer incoming call");
        const ansData = (await ansRes.json()) as {
          incomingCall: IncomingCallEvent;
          scene: RoamSceneState;
        };
        setScene(ansData.scene);

        const openRes = await fetch("/api/chat/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            characterId: call.characterId,
            isRemoteCall: true,
            isIncomingCall: true,
          }),
        });
        if (!openRes.ok) {
          throw new Error(`Failed to open incoming call (${openRes.status})`);
        }
        const openData = (await openRes.json()) as OpenConversationResult;
        handleClockUpdate(openData.clock);

        const remoteNpc: PresentNpc = {
          characterId: call.characterId,
          name: call.characterName,
          base: openData.characterState.currentBase ?? call.base,
          face: openData.characterState.currentFace ?? call.face,
          availableBases: call.availableBases,
          availableFaces: call.availableFaces,
          spriteScale: 1,
          spriteOffsetX: 0,
          spriteOffsetY: 0,
          mood: openData.characterState.mood,
          slot: {
            id: "comms_remote",
            xPercent: 50,
            yPercent: 64,
            scale: 1,
            zIndex: 1,
          },
        };

        setScenarioLaunch(null);
        setActiveNpc(remoteNpc);
        setActiveCall({
          isRemoteCall: true,
          remoteLocationName: call.callerLocationName,
          initialOpenResult: openData,
        });
        setError(null);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to answer incoming call"
        );
      } finally {
        setBusy(false);
      }
    },
    [handleClockUpdate]
  );

  const handleConfirmEndScenario = useCallback(async () => {
    setEndScenarioConfirmOpen(false);
    setBusy(true);
    try {
      const res = await fetch("/api/world/scenario/end", { method: "POST" });
      if (!res.ok) throw new Error("Failed to end scenario");
      const nextScene = (await res.json()) as RoamSceneState;
      clearPersistedTalkSession();
      clearPausedGroupSession();
      setPausedGroup(null);
      setScene(nextScene);
      setActiveNpc(null);
      setActiveCall(null);
      setScenarioLaunch(null);
      setRestoredTalk(null);
      setLiveParticipantIds([]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to end scenario");
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#0a0c10] text-neutral-100">
      {busy && loading && <LoadingNotice />}
      <FloatingHud
        clock={scene?.clock ?? null}
        locationName={scene?.location.name}
        activeScenario={scene?.activeScenario ?? null}
        incomingCall={scene?.incomingCall ?? null}
        dndEnabled={dndEnabled}
        showTimeControls={activeNpc === null}
        showUtilityButtons={activeNpc === null}
        showMoveButton={
          activeNpc !== null &&
          !playback &&
          scene?.activeScenario?.mode !== "narrator" &&
          !activeCall?.isRemoteCall
        }
        moveDisabled={vnInputLocked}
        busy={busy}
        onWait={(minutes) => postWorldAction("/api/world/wait", { minutes })}
        onSkipPeriod={(period) => postWorldAction("/api/world/skip-period", { period })}
        onSleep={() => postWorldAction("/api/world/sleep")}
        onOpenMove={() => setVnMovePickerOpen(true)}
        onToggleDnd={handleToggleDnd}
        onAnswerIncomingCall={handleAnswerIncomingCall}
        onDeclineIncomingCall={handleDeclineIncomingCall}
        onOpenCharacters={() => setTrackerOpen(true)}
        onOpenScenario={() => setScenarioOpen(true)}
        onResumeScenario={handleResumeScenario}
        onRequestEndScenario={() => setEndScenarioConfirmOpen(true)}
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
            key={scenarioLaunch?.key ?? activeNpc.characterId}
            saveId={scene.saveId}
            npc={activeNpc}
            initialParticipants={
              scenarioLaunch?.participants ??
              restoredTalk?.participants ??
              playback?.roster
            }
            encounter={playback?.record}
            replay={playback?.replay}
            presentNpcs={scene.presentNpcs}
            location={playback?.replay
              ? scene.allLocations.find((l) => l.id === playback.record.locationId) ?? scene.location
              : scene.location}
            period={scene.clock.period}
            language={scene.responseLanguage}
            isRemoteCall={Boolean(activeCall?.isRemoteCall)}
            remoteLocationName={activeCall?.remoteLocationName ?? null}
            initialOpenResult={activeCall?.initialOpenResult ?? null}
            activeScenario={scene.activeScenario ?? null}
            autoStartScenarioPrompt={scenarioLaunch?.prompt ?? null}
            isRestored={Boolean(restoredTalk?.isRestored)}
            moveSuggestionRequest={moveSuggestionRequest}
            onMoveRequestHandled={() => setMoveSuggestionRequest(null)}
            onInputLockedChange={setVnInputLocked}
            onParticipantsChange={setLiveParticipantIds}
            onClockUpdate={handleClockUpdate}
            onAcceptMove={handleAcceptMoveInVN}
            onAcceptComeOver={handleAcceptComeOver}
            onRequestEndScenario={() => setEndScenarioConfirmOpen(true)}
            onLeave={handleLeaveVN}
          />
        ) : (
          <RoamView
            onChange={fetchScene}
            scene={scene}
            dnd={dndEnabled}
            onListen={(record, roster, replay) => {
              setPlayback({ record, roster, replay });
              setActiveCall(null);
              setActiveNpc(roster[0]!);
            }}
            busy={busy}
            pausedGroupParticipants={pausedGroupParticipants}
            onResumeGroup={handleResumeGroup}
            onDismissPausedGroup={handleDismissPausedGroup}
            onMove={(targetLocationId) =>
              postWorldAction("/api/world/move", { targetLocationId })
            }
            onSelectNpc={(npc) => {
              if (
                scene.activeScenario &&
                scene.activeScenario.characterIds.includes(npc.characterId)
              ) {
                void handleResumeScenario();
                return;
              }
              setActiveCall(null);
              setRestoredTalk(null);
              setLiveParticipantIds([npc.characterId]);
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

      {scene && activeNpc && (
        <LandshipMapModal
          open={vnMovePickerOpen}
          scene={scene}
          busy={busy || vnInputLocked}
          mode="suggest"
          chatParticipantIds={
            liveParticipantIds.length > 0 ? liveParticipantIds : [activeNpc.characterId]
          }
          onMove={(targetLocationId) => {
            const target = scene.allLocations.find((l) => l.id === targetLocationId);
            if (!target) return;
            setVnMovePickerOpen(false);
            setMoveSuggestionRequest({
              nonce: Date.now(),
              locationId: target.id,
              locationName: target.name,
            });
          }}
          onClose={() => setVnMovePickerOpen(false)}
        />
      )}

      {settingsOpen && (
        <Suspense fallback={<LoadingNotice />}>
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
        </Suspense>
      )}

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
        onVisitCharacter={handleVisitCharacter}
        onSceneChanged={fetchScene}
      />

      {presetOpen && (
        <Suspense fallback={<LoadingNotice />}>
          <PresetEditor open={presetOpen} onClose={() => setPresetOpen(false)} />
        </Suspense>
      )}
      <SaveDrawer
        open={savesOpen}
        locations={scene?.allLocations ?? []}
        onClose={() => setSavesOpen(false)}
        onSceneLoaded={(nextScene) => {
          clearPersistedTalkSession();
          clearPausedGroupSession();
          setPausedGroup(null);
          setScene(nextScene);
          setActiveNpc(null);
          setRestoredTalk(null);
          setLiveParticipantIds([]);
        }}
      />
      {editorsOpen && (
        <Suspense fallback={<LoadingNotice />}>
          <ContentEditor
            open={editorsOpen}
            onClose={() => setEditorsOpen(false)}
            onDataChanged={refreshContent}
          />
        </Suspense>
      )}
      {packsOpen && (
        <Suspense fallback={<LoadingNotice />}>
          <WorldPackDrawer
            open={packsOpen}
            onClose={() => setPacksOpen(false)}
            onImported={refreshContent}
          />
        </Suspense>
      )}
      {lorebooksOpen && (
        <Suspense fallback={<LoadingNotice />}>
          <LorebookDrawer
            open={lorebooksOpen}
            onClose={() => setLorebooksOpen(false)}
          />
        </Suspense>
      )}

      {scene && (
        <ScenarioModal
          open={scenarioOpen}
          clock={scene.clock}
          currentLocationId={scene.location.id}
          locations={scene.allLocations}
          onClose={() => setScenarioOpen(false)}
          onScenarioStarted={(nextScene, characterIds, prompt) => {
            setScene(nextScene);
            setActiveCall(null);
            const cast = characterIds
              .map((id) =>
                nextScene.presentNpcs.find((n) => n.characterId === id)
              )
              .filter((n): n is PresentNpc => Boolean(n));
            if (cast.length > 0) {
              setScenarioLaunch({
                key: nextScene.activeScenario?.id ?? `sc_${Date.now()}`,
                participants: cast,
                prompt,
              });
              setActiveNpc(cast[0]!);
            }
          }}
        />
      )}

      {/* End Scenario Confirmation Modal (PRTS Tactical Style) */}
      {endScenarioConfirmOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEndScenarioConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-md overflow-hidden border border-amber-400/50 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.9)]">
            <div className="ak-stripes flex items-center gap-3 border-b border-white/12 bg-black/50 px-5 py-3.5">
              <div className="w-1 self-stretch bg-amber-400" />
              <div>
                <div className="font-mono text-[10px] tracking-[0.22em] text-amber-400 uppercase">
                  PRTS // SCENARIO CONFIRMATION
                </div>
                <h3 className="text-sm font-bold tracking-wide text-white uppercase">
                  End Scenario Mode?
                </h3>
              </div>
            </div>
            <div className="px-5 py-4 text-xs leading-relaxed text-neutral-300 space-y-2">
              <p>
                Ending Scenario Mode will release the routine lock and return participating operators to their normal Rhodes Island shift schedules.
              </p>
              {scene?.activeScenario?.prompt && (
                <div className="border border-white/10 bg-black/45 px-3 py-2 text-[11px] italic text-neutral-400 line-clamp-3">
                  “{scene.activeScenario.prompt}”
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2.5 border-t border-white/10 bg-black/45 px-5 py-3">
              <button
                type="button"
                onClick={() => setEndScenarioConfirmOpen(false)}
                className="border border-white/20 bg-white/5 px-4 py-1.5 font-mono text-xs uppercase tracking-wider text-neutral-300 transition hover:border-white/50 hover:text-white cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmEndScenario}
                className="border border-rose-400/80 bg-rose-500/20 px-4 py-1.5 font-mono text-xs font-bold uppercase tracking-widest text-rose-200 transition hover:bg-rose-500/35 cursor-pointer disabled:opacity-45"
              >
                END SCENARIO
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
