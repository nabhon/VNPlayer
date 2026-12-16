import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LoadedCharacter,
  LoadedLocation,
  Location3DProp,
  Location3DScene,
  Location3DWaypoint,
} from "@vnplayer/shared";
import {
  FurnitureEditorViewport,
  type TestSdConfig,
} from "../components/editor3d/FurnitureEditorViewport.tsx";
import { FurnitureCatalogModal } from "../components/editor3d/FurnitureCatalogModal.tsx";
import {
  applyPropPatch,
  createWaypointForProp,
  deletePropInScene,
  duplicatePropInScene,
  getLinkedWaypoints,
} from "../components/editor3d/sceneLinks.ts";

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function defaultScene3d(): Location3DScene {
  return {
    style: "indoor",
    props: [],
    waypoints: [],
  };
}

function cloneScene(scene: Location3DScene): Location3DScene {
  return JSON.parse(JSON.stringify(scene)) as Location3DScene;
}

function normalizeDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return Number(d.toFixed(1));
}

function shortMeshName(url: string): string {
  const file = decodeURIComponent(url.split("/").pop() ?? url);
  return file.replace(/\.obj$/i, "").replace(/^_?furni_/i, "");
}

function readInitialLocationId(): string | null {
  const match = /^\/roomedit\/([^/?#]+)/i.exec(window.location.pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function RoomEditorPage() {
  const [locations, setLocations] = useState<LoadedLocation[]>([]);
  const [sdCharacters, setSdCharacters] = useState<LoadedCharacter[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedLocId, setSelectedLocId] = useState<string>(() => readInitialLocationId() ?? "");

  const [sceneDraft, setSceneDraft] = useState<Location3DScene>(defaultScene3d());
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [history, setHistory] = useState<Location3DScene[]>([]);
  const [future, setFuture] = useState<Location3DScene[]>([]);

  const [leftTab, setLeftTab] = useState<"props" | "waypoints">("props");
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [selectedWaypointId, setSelectedWaypointId] = useState<string | null>(null);
  const [itemSearch, setItemSearch] = useState("");

  const [linkNodes, setLinkNodes] = useState(true);
  const [gridSnap, setGridSnap] = useState<number>(0.1);
  const [showGrid, setShowGrid] = useState(true);
  const [showWaypoints, setShowWaypoints] = useState(true);
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [catalogOpen, setCatalogOpen] = useState(false);

  // Test SD preview state
  const [testSdEnabled, setTestSdEnabled] = useState(false);
  const [testSdCharId, setTestSdCharId] = useState<string>("");
  const [testSdAnimOverride, setTestSdAnimOverride] = useState<"auto" | "Sit" | "Sleep" | "Relax">(
    "auto"
  );

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const dragBaselineRef = useRef<Location3DScene | null>(null);

  const activeLocation = useMemo(
    () => locations.find((l) => l.id === selectedLocId) ?? null,
    [locations, selectedLocId]
  );

  const isDirty = useMemo(
    () => Boolean(activeLocation) && JSON.stringify(sceneDraft) !== savedSnapshot,
    [activeLocation, sceneDraft, savedSnapshot]
  );

  const selectProp = useCallback((id: string | null) => {
    setSelectedPropId(id);
    if (id) setSelectedWaypointId(null);
  }, []);

  const selectWaypoint = useCallback((id: string | null) => {
    setSelectedWaypointId(id);
    if (id) {
      setSelectedPropId(null);
      setShowWaypoints(true);
    }
  }, []);

  const loadLocationIntoDraft = useCallback((loc: LoadedLocation) => {
    const initial = cloneScene(loc.scene3d ?? defaultScene3d());
    if (!Array.isArray(initial.props)) initial.props = [];
    if (!Array.isArray(initial.waypoints)) initial.waypoints = [];
    setSceneDraft(initial);
    setSavedSnapshot(JSON.stringify(initial));
    setHistory([]);
    setFuture([]);
    setSelectedPropId(null);
    setSelectedWaypointId(null);
    setNotice(null);
    const targetUrl = `/roomedit/${encodeURIComponent(loc.id)}`;
    if (window.location.pathname !== targetUrl) {
      window.history.replaceState(null, "", targetUrl);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetch("/api/locations").then((r) => r.json()),
      fetch("/api/characters").then((r) => r.json()),
    ])
      .then(([locData, charData]) => {
        if (cancelled) return;
        const list = (locData.locations ?? []) as LoadedLocation[];
        setLocations(list);
        const requested = readInitialLocationId();
        const initial =
          list.find((l) => l.id === requested) ??
          list.find((l) => (l.scene3d?.props?.length ?? 0) > 0) ??
          list[0];
        if (initial) {
          setSelectedLocId(initial.id);
          loadLocationIntoDraft(initial);
        }

        const chars = ((charData.characters ?? []) as LoadedCharacter[]).filter((c) =>
          Boolean(c.sdSpine?.skelUrl && c.sdSpine?.atlasUrl)
        );
        setSdCharacters(chars);
        const defaultOp =
          chars.find((c) => c.id === "amiya") ??
          chars.find((c) => c.id === "texas") ??
          chars[0];
        if (defaultOp) setTestSdCharId(defaultOp.id);
      })
      .catch(() => {
        if (!cancelled) setNotice({ ok: false, text: "Failed to load locations from server." });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadLocationIntoDraft]);

  const commitScene = useCallback((updater: (prev: Location3DScene) => Location3DScene) => {
    setSceneDraft((prev) => {
      const next = updater(prev);
      setHistory((h) => [...h.slice(-49), cloneScene(prev)]);
      setFuture([]);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1]!;
      setSceneDraft((cur) => {
        setFuture((f) => [cloneScene(cur), ...f.slice(0, 49)]);
        return previous;
      });
      return h.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0]!;
      setSceneDraft((cur) => {
        setHistory((h) => [...h.slice(-49), cloneScene(cur)]);
        return next;
      });
      return f.slice(1);
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (!activeLocation) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/locations/${encodeURIComponent(activeLocation.id)}/scene3d`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene3d: sceneDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ ok: false, text: data.error || "Failed to save 3D scene" });
        return;
      }
      const updated = data.location as LoadedLocation | undefined;
      if (updated) {
        setLocations((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
        const clean = cloneScene(updated.scene3d ?? sceneDraft);
        setSceneDraft(clean);
        setSavedSnapshot(JSON.stringify(clean));
      } else {
        setSavedSnapshot(JSON.stringify(sceneDraft));
      }
      setNotice({ ok: true, text: `Saved ${activeLocation.name} 3D scene.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  }, [activeLocation, sceneDraft]);

  const handleRevert = useCallback(() => {
    if (!savedSnapshot) return;
    const restored = JSON.parse(savedSnapshot) as Location3DScene;
    setSceneDraft(restored);
    setHistory([]);
    setFuture([]);
    setSelectedPropId(null);
    setSelectedWaypointId(null);
    setNotice({ ok: true, text: "Reverted unsaved changes." });
  }, [savedSnapshot]);

  const updateProp = useCallback(
    (id: string, patch: Partial<Location3DProp>, recordHistory = true) => {
      const apply = (prev: Location3DScene): Location3DScene =>
        applyPropPatch(prev, id, patch, linkNodes);
      if (recordHistory) commitScene(apply);
      else setSceneDraft(apply);
    },
    [commitScene, linkNodes]
  );

  const updateWaypoint = useCallback(
    (id: string, patch: Partial<Location3DWaypoint>, recordHistory = true) => {
      const apply = (prev: Location3DScene): Location3DScene => ({
        ...prev,
        waypoints: (prev.waypoints ?? []).map((w) => (w.id === id ? { ...w, ...patch } : w)),
      });
      if (recordHistory) commitScene(apply);
      else setSceneDraft(apply);
      if (patch.id && patch.id !== id && selectedWaypointId === id) {
        setSelectedWaypointId(patch.id);
      }
    },
    [commitScene, selectedWaypointId]
  );

  const handleMovePropFromViewport = useCallback(
    (id: string, x: number, z: number, commit: boolean) => {
      if (!commit) {
        setSceneDraft((prev) => {
          if (!dragBaselineRef.current) dragBaselineRef.current = cloneScene(prev);
          return applyPropPatch(prev, id, { x, z }, linkNodes);
        });
      } else {
        const baseline = dragBaselineRef.current;
        dragBaselineRef.current = null;
        if (baseline) {
          setHistory((h) => [...h.slice(-49), baseline]);
          setFuture([]);
        }
        setSceneDraft((prev) => applyPropPatch(prev, id, { x, z }, linkNodes));
      }
    },
    [linkNodes]
  );

  const handleMoveWaypointFromViewport = useCallback(
    (id: string, x: number, z: number, commit: boolean) => {
      if (!commit) {
        setSceneDraft((prev) => {
          if (!dragBaselineRef.current) dragBaselineRef.current = cloneScene(prev);
          return {
            ...prev,
            waypoints: (prev.waypoints ?? []).map((w) => (w.id === id ? { ...w, x, z } : w)),
          };
        });
      } else {
        const baseline = dragBaselineRef.current;
        dragBaselineRef.current = null;
        if (baseline) {
          setHistory((h) => [...h.slice(-49), baseline]);
          setFuture([]);
        }
        setSceneDraft((prev) => ({
          ...prev,
          waypoints: (prev.waypoints ?? []).map((w) => (w.id === id ? { ...w, x, z } : w)),
        }));
      }
    },
    []
  );

  const handleDuplicateProp = useCallback(
    (prop: Location3DProp) => {
      const res = duplicatePropInScene(sceneDraft, prop.id, linkNodes);
      if (!res) return;
      commitScene(() => res.scene);
      selectProp(res.newPropId);
    },
    [sceneDraft, linkNodes, commitScene, selectProp]
  );

  const handleDeleteProp = useCallback(
    (id: string) => {
      commitScene((prev) => deletePropInScene(prev, id, linkNodes));
      if (selectedPropId === id) setSelectedPropId(null);
    },
    [commitScene, linkNodes, selectedPropId]
  );

  const handleDeleteWaypoint = useCallback(
    (id: string) => {
      commitScene((prev) => ({
        ...prev,
        waypoints: (prev.waypoints ?? []).filter((w) => w.id !== id),
      }));
      if (selectedWaypointId === id) setSelectedWaypointId(null);
    },
    [commitScene, selectedWaypointId]
  );

  const handleAddWaypoint = useCallback(
    (prop: Location3DProp | null, anim: "Sit" | "Sleep" | "Relax") => {
      const { scene: nextScene, waypoint } = createWaypointForProp(sceneDraft, prop, anim);
      commitScene(() => nextScene);
      setShowWaypoints(true);
      selectWaypoint(waypoint.id);
      if (sdCharacters.length > 0 && !testSdEnabled) {
        setTestSdEnabled(true);
      }
      setNotice({ ok: true, text: `Added ${anim} node "${waypoint.id}".` });
    },
    [sceneDraft, commitScene, selectWaypoint, sdCharacters.length, testSdEnabled]
  );

  const handleAddImportedProp = useCallback(
    (prop: Location3DProp) => {
      commitScene((prev) => ({
        ...prev,
        props: [...(prev.props ?? []), prop],
      }));
      selectProp(prop.id);
      setNotice({ ok: true, text: `Added "${prop.id}" to room.` });
    },
    [commitScene, selectProp]
  );

  // Keyboard shortcuts: Ctrl+Z, Ctrl+Y, Ctrl+S, Delete
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT");

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        void handleSave();
        return;
      }
      if (inInput) return;

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
        ev.preventDefault();
        handleUndo();
      } else if (
        (ev.ctrlKey || ev.metaKey) &&
        (ev.key.toLowerCase() === "y" || (ev.key.toLowerCase() === "z" && ev.shiftKey))
      ) {
        ev.preventDefault();
        handleRedo();
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        if (selectedWaypointId) {
          ev.preventDefault();
          handleDeleteWaypoint(selectedWaypointId);
        } else if (selectedPropId) {
          ev.preventDefault();
          handleDeleteProp(selectedPropId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleSave,
    handleUndo,
    handleRedo,
    handleDeleteProp,
    handleDeleteWaypoint,
    selectedPropId,
    selectedWaypointId,
  ]);

  const propsList = sceneDraft.props ?? [];
  const waypointsList = sceneDraft.waypoints ?? [];

  const filteredProps = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return propsList;
    return propsList.filter(
      (p) => p.id.toLowerCase().includes(q) || shortMeshName(p.objUrl).toLowerCase().includes(q)
    );
  }, [propsList, itemSearch]);

  const filteredWaypoints = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return waypointsList;
    return waypointsList.filter(
      (w) =>
        w.id.toLowerCase().includes(q) || (w.anim ?? "Relax").toLowerCase().includes(q)
    );
  }, [waypointsList, itemSearch]);

  const selectedProp = useMemo(
    () => propsList.find((p) => p.id === selectedPropId) ?? null,
    [propsList, selectedPropId]
  );

  const selectedWaypoint = useMemo(
    () => waypointsList.find((w) => w.id === selectedWaypointId) ?? null,
    [waypointsList, selectedWaypointId]
  );

  const linkedWaypointsForSelectedProp = useMemo(
    () => (selectedProp ? getLinkedWaypoints(sceneDraft, selectedProp.id) : []),
    [sceneDraft, selectedProp]
  );

  // Compute live Test SD config
  const testSdConfig = useMemo<TestSdConfig | null>(() => {
    if (!testSdEnabled) return null;
    const op = sdCharacters.find((c) => c.id === testSdCharId);
    if (!op?.sdSpine) return null;

    const targetWp =
      selectedWaypoint ??
      (linkedWaypointsForSelectedProp.length > 0 ? linkedWaypointsForSelectedProp[0]! : null);

    if (targetWp) {
      const anim =
        testSdAnimOverride === "auto" ? (targetWp.anim ?? "Relax") : testSdAnimOverride;
      return {
        skelUrl: op.sdSpine.skelUrl,
        atlasUrl: op.sdSpine.atlasUrl,
        x: targetWp.x,
        y: targetWp.y ?? 0,
        z: targetWp.z,
        facing: targetWp.facing ?? 1,
        anim,
      };
    }

    return {
      skelUrl: op.sdSpine.skelUrl,
      atlasUrl: op.sdSpine.atlasUrl,
      x: 0,
      y: 0,
      z: 0,
      facing: 1,
      anim: testSdAnimOverride === "auto" ? "Relax" : testSdAnimOverride,
    };
  }, [
    testSdEnabled,
    sdCharacters,
    testSdCharId,
    selectedWaypoint,
    linkedWaypointsForSelectedProp,
    testSdAnimOverride,
  ]);

  const selectedDeg = selectedProp ? normalizeDeg((selectedProp.rotY ?? 0) * RAD_TO_DEG) : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-4 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/"
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            ← Back to Game
          </a>
          <div className="h-5 w-px bg-slate-800" />
          <span className="text-sm font-semibold tracking-tight text-white">
            3D Room Editor
          </span>
          <select
            value={selectedLocId}
            disabled={loading}
            onChange={(e) => {
              const next = locations.find((l) => l.id === e.target.value);
              if (next) {
                setSelectedLocId(next.id);
                loadLocationIntoDraft(next);
              }
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name} ({loc.id}) — {loc.scene3d?.props?.length ?? 0} items
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {/* Test SD controls */}
          <button
            disabled={sdCharacters.length === 0}
            onClick={() => setTestSdEnabled((v) => !v)}
            title="Show animated SD chibi to test sit/sleep alignment"
            className={`rounded-lg px-2.5 py-1.5 font-medium cursor-pointer disabled:opacity-40 ${
              testSdEnabled
                ? "border border-emerald-500/50 bg-emerald-900/60 text-emerald-200"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            Test SD
          </button>
          {testSdEnabled && sdCharacters.length > 0 && (
            <>
              <select
                value={testSdCharId}
                onChange={(e) => setTestSdCharId(e.target.value)}
                className="max-w-[130px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              >
                {sdCharacters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={testSdAnimOverride}
                onChange={(e) =>
                  setTestSdAnimOverride(e.target.value as "auto" | "Sit" | "Sleep" | "Relax")
                }
                title="Test SD animation"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              >
                <option value="auto">Auto Anim</option>
                <option value="Sit">Sit</option>
                <option value="Sleep">Sleep</option>
                <option value="Relax">Relax</option>
              </select>
            </>
          )}

          <div className="h-5 w-px bg-slate-800" />

          <button
            onClick={() => setLinkNodes((v) => !v)}
            title="Move/rotate linked sit/sleep waypoints together with furniture"
            className={`rounded-lg px-2.5 py-1.5 cursor-pointer ${
              linkNodes
                ? "border border-indigo-500/50 bg-indigo-900/50 text-indigo-200"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            Link Nodes
          </button>
          <button
            onClick={() => setShowWaypoints((v) => !v)}
            className={`rounded-lg px-2.5 py-1.5 cursor-pointer ${
              showWaypoints
                ? "border border-amber-500/40 bg-amber-900/60 text-amber-200"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            Waypoints
          </button>
          <button
            onClick={() => setShowGrid((v) => !v)}
            className={`rounded-lg px-2.5 py-1.5 cursor-pointer ${
              showGrid
                ? "border border-cyan-500/40 bg-cyan-900/60 text-cyan-200"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            Grid
          </button>
          <button
            onClick={() => setResetCameraSignal((n) => n + 1)}
            className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            Reset View
          </button>
          <label className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-300">
            <span className="text-[11px] text-slate-400">Snap</span>
            <select
              value={gridSnap}
              onChange={(e) => setGridSnap(Number(e.target.value))}
              className="bg-transparent text-xs text-white outline-none"
            >
              <option value={0} className="bg-slate-900">Off</option>
              <option value={0.1} className="bg-slate-900">0.1</option>
              <option value={0.25} className="bg-slate-900">0.25</option>
              <option value={0.5} className="bg-slate-900">0.5</option>
            </select>
          </label>

          <div className="h-5 w-px bg-slate-800" />

          <button
            disabled={history.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            Undo
          </button>
          <button
            disabled={future.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            Redo
          </button>
          <button
            disabled={!isDirty}
            onClick={handleRevert}
            className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            Revert
          </button>
          <button
            disabled={saving || !activeLocation || !isDirty}
            onClick={() => void handleSave()}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
          >
            {saving ? "Saving…" : isDirty ? "Save 3D Scene *" : "Saved"}
          </button>
        </div>
      </header>

      {notice && (
        <div
          className={`border-b px-4 py-1.5 text-xs ${
            notice.ok
              ? "border-emerald-800/60 bg-emerald-950/60 text-emerald-300"
              : "border-rose-800/60 bg-rose-950/60 text-rose-300"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Main 3-column workspace */}
      <div className="flex min-h-0 flex-1">
        {/* Left: Item & Waypoint List */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">
          <div className="space-y-2 border-b border-slate-800 p-3">
            <div className="flex rounded-lg bg-slate-950 p-0.5 text-xs">
              <button
                onClick={() => setLeftTab("props")}
                className={`flex-1 rounded-md py-1 font-medium transition cursor-pointer ${
                  leftTab === "props"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Props ({propsList.length})
              </button>
              <button
                onClick={() => {
                  setLeftTab("waypoints");
                  setShowWaypoints(true);
                }}
                className={`flex-1 rounded-md py-1 font-medium transition cursor-pointer ${
                  leftTab === "waypoints"
                    ? "bg-amber-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Waypoints ({waypointsList.length})
              </button>
            </div>

            {leftTab === "props" ? (
              <button
                disabled={!activeLocation}
                onClick={() => setCatalogOpen(true)}
                className="w-full rounded-lg bg-cyan-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40 cursor-pointer"
              >
                + Add Furniture
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-1">
                <button
                  disabled={!activeLocation}
                  onClick={() => handleAddWaypoint(null, "Sit")}
                  className="rounded-lg bg-sky-700 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-600 cursor-pointer"
                >
                  + Sit
                </button>
                <button
                  disabled={!activeLocation}
                  onClick={() => handleAddWaypoint(null, "Sleep")}
                  className="rounded-lg bg-violet-700 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-600 cursor-pointer"
                >
                  + Sleep
                </button>
                <button
                  disabled={!activeLocation}
                  onClick={() => handleAddWaypoint(null, "Relax")}
                  className="rounded-lg bg-amber-700 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-600 cursor-pointer"
                >
                  + Floor
                </button>
              </div>
            )}

            <input
              type="text"
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder={leftTab === "props" ? "Filter furniture…" : "Filter waypoints…"}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
            />
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {leftTab === "props" ? (
              filteredProps.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-slate-500">
                  {propsList.length === 0
                    ? "No furniture in this room yet."
                    : "No items match your filter."}
                </div>
              ) : (
                filteredProps.map((prop) => {
                  const isSelected = prop.id === selectedPropId;
                  const linkedCount = getLinkedWaypoints(sceneDraft, prop.id).length;
                  return (
                    <div
                      key={prop.id}
                      onClick={() => selectProp(prop.id)}
                      className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition cursor-pointer ${
                        isSelected
                          ? "border-cyan-400 bg-cyan-950/40 text-white"
                          : "border-transparent bg-slate-950/50 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono font-medium">{prop.id}</div>
                        <div className="truncate text-[10px] text-slate-400">
                          {shortMeshName(prop.objUrl)}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1 text-[10px]">
                          {linkedCount > 0 && (
                            <span className="rounded bg-sky-900/60 px-1 text-sky-300">
                              {linkedCount} seat{linkedCount > 1 ? "s" : ""}
                            </span>
                          )}
                          {prop.surface && (
                            <span className="rounded bg-amber-900/50 px-1 text-amber-300">
                              on {prop.surface.parentId}
                            </span>
                          )}
                          {prop.parts && prop.parts.length > 0 && (
                            <span className="rounded bg-slate-800 px-1 text-cyan-300">
                              +{prop.parts.length} parts
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 opacity-70 group-hover:opacity-100">
                        <button
                          title="Duplicate"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicateProp(prop);
                          }}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                        >
                          Dup
                        </button>
                        <button
                          title="Delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProp(prop.id);
                          }}
                          className="rounded bg-rose-950/80 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-900 cursor-pointer"
                        >
                          Del
                        </button>
                      </div>
                    </div>
                  );
                })
              )
            ) : filteredWaypoints.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500">
                No waypoints yet.
              </div>
            ) : (
              filteredWaypoints.map((wp) => {
                const isSelected = wp.id === selectedWaypointId;
                const badgeClass =
                  wp.anim === "Sit"
                    ? "bg-sky-900/60 text-sky-300"
                    : wp.anim === "Sleep"
                      ? "bg-violet-900/60 text-violet-300"
                      : "bg-amber-900/60 text-amber-300";
                return (
                  <div
                    key={wp.id}
                    onClick={() => selectWaypoint(wp.id)}
                    className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition cursor-pointer ${
                      isSelected
                        ? "border-amber-400 bg-amber-950/40 text-white"
                        : "border-transparent bg-slate-950/50 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono font-medium">{wp.id}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px]">
                        <span className={`rounded px-1.5 py-0.5 ${badgeClass}`}>
                          {wp.anim ?? "Relax"}
                        </span>
                        <span className="text-slate-400">
                          y={(wp.y ?? 0).toFixed(2)} • {wp.facing === -1 ? "← L" : "R →"}
                        </span>
                      </div>
                    </div>
                    <button
                      title="Delete waypoint"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteWaypoint(wp.id);
                      }}
                      className="rounded bg-rose-950/80 px-1.5 py-0.5 text-[10px] text-rose-300 opacity-70 hover:bg-rose-900 group-hover:opacity-100 cursor-pointer"
                    >
                      Del
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Center: 3D Viewport */}
        <main className="min-w-0 flex-1">
          {activeLocation ? (
            <FurnitureEditorViewport
              location={activeLocation}
              scene3d={sceneDraft}
              selectedPropId={selectedPropId}
              selectedWaypointId={selectedWaypointId}
              onSelectProp={selectProp}
              onSelectWaypoint={selectWaypoint}
              onMoveProp={handleMovePropFromViewport}
              onMoveWaypoint={handleMoveWaypointFromViewport}
              gridSnap={gridSnap}
              showGrid={showGrid}
              showWaypoints={showWaypoints}
              testSd={testSdConfig}
              resetCameraSignal={resetCameraSignal}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              {loading ? "Loading locations…" : "No locations available."}
            </div>
          )}
        </main>

        {/* Right: Transform & Waypoint Inspector */}
        <aside className="w-80 shrink-0 overflow-y-auto border-l border-slate-800 bg-slate-900/70 p-4 text-xs">
          {selectedWaypoint ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-amber-400">
                    Selected Waypoint
                  </div>
                  <div className="font-mono text-sm font-semibold text-white">
                    {selectedWaypoint.id}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedWaypointId(null)}
                  className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  Deselect
                </button>
              </div>

              {/* Animation & Facing */}
              <div className="space-y-3">
                <div>
                  <label className="mb-1.5 block font-semibold uppercase tracking-wider text-slate-400">
                    Animation
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["Sit", "Sleep", "Relax"] as const).map((anim) => (
                      <button
                        key={anim}
                        onClick={() => updateWaypoint(selectedWaypoint.id, { anim })}
                        className={`rounded-lg py-1.5 font-medium cursor-pointer ${
                          (selectedWaypoint.anim ?? "Relax") === anim
                            ? "bg-cyan-600 text-white"
                            : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        {anim}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block font-semibold uppercase tracking-wider text-slate-400">
                    Facing Direction
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => updateWaypoint(selectedWaypoint.id, { facing: -1 })}
                      className={`rounded-lg py-1.5 font-medium cursor-pointer ${
                        selectedWaypoint.facing === -1
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      ← Left (-1)
                    </button>
                    <button
                      onClick={() => updateWaypoint(selectedWaypoint.id, { facing: 1 })}
                      className={`rounded-lg py-1.5 font-medium cursor-pointer ${
                        (selectedWaypoint.facing ?? 1) === 1
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      Right (1) →
                    </button>
                  </div>
                </div>
              </div>

              {/* Waypoint Position (fine 0.05 nudges for seat height) */}
              <div className="space-y-3 border-t border-slate-800 pt-4">
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  Node Position
                </h3>
                {(
                  [
                    ["X", "x", -5.4, 5.4, selectedWaypoint.x],
                    ["Y (Seat Height)", "y", 0, 2.5, selectedWaypoint.y ?? 0],
                    ["Z", "z", -5.4, 5.4, selectedWaypoint.z],
                  ] as const
                ).map(([label, axis, min, max, val]) => (
                  <div key={axis} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-300">{label}</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() =>
                            updateWaypoint(selectedWaypoint.id, {
                              [axis]: Number(Math.max(min, val - 0.05).toFixed(3)),
                            })
                          }
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                        >
                          -0.05
                        </button>
                        <input
                          type="number"
                          step={0.02}
                          min={min}
                          max={max}
                          value={val}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              updateWaypoint(selectedWaypoint.id, {
                                [axis]: Number(n.toFixed(3)),
                              });
                            }
                          }}
                          className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-white"
                        />
                        <button
                          onClick={() =>
                            updateWaypoint(selectedWaypoint.id, {
                              [axis]: Number(Math.min(max, val + 0.05).toFixed(3)),
                            })
                          }
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                        >
                          +0.05
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={0.02}
                      value={val}
                      onChange={(e) =>
                        updateWaypoint(
                          selectedWaypoint.id,
                          { [axis]: Number(e.target.value) },
                          false
                        )
                      }
                      onMouseUp={() =>
                        updateWaypoint(selectedWaypoint.id, { [axis]: val }, true)
                      }
                      className="w-full accent-amber-400"
                    />
                  </div>
                ))}
              </div>

              {!testSdEnabled && sdCharacters.length > 0 && (
                <button
                  onClick={() => setTestSdEnabled(true)}
                  className="w-full rounded-lg bg-emerald-700 py-2 font-semibold text-white hover:bg-emerald-600 cursor-pointer"
                >
                  Show Test SD Here
                </button>
              )}

              <button
                onClick={() => handleDeleteWaypoint(selectedWaypoint.id)}
                className="w-full rounded-lg bg-rose-900/70 py-2 font-medium text-rose-200 hover:bg-rose-800 cursor-pointer"
              >
                Delete Waypoint
              </button>
            </div>
          ) : selectedProp ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-cyan-400">
                    Selected Object
                  </div>
                  <div className="font-mono text-sm font-semibold text-white">
                    {selectedProp.id}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedPropId(null)}
                  className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  Deselect
                </button>
              </div>

              {/* Position */}
              <div className="space-y-3">
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  Location (Position)
                </h3>
                {(
                  [
                    ["X", "x", -5.4, 5.4, selectedProp.x],
                    ["Y (Height)", "y", 0, 4.0, selectedProp.y ?? 0],
                    ["Z", "z", -5.4, 5.4, selectedProp.z],
                  ] as const
                ).map(([label, axis, min, max, val]) => (
                  <div key={axis} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-300">{label}</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() =>
                            updateProp(selectedProp.id, {
                              [axis]: Number(Math.max(min, val - 0.1).toFixed(3)),
                            })
                          }
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                        >
                          -0.1
                        </button>
                        <input
                          type="number"
                          step={0.05}
                          min={min}
                          max={max}
                          value={val}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              updateProp(selectedProp.id, { [axis]: Number(n.toFixed(3)) });
                            }
                          }}
                          className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-white"
                        />
                        <button
                          onClick={() =>
                            updateProp(selectedProp.id, {
                              [axis]: Number(Math.min(max, val + 0.1).toFixed(3)),
                            })
                          }
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                        >
                          +0.1
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={0.05}
                      value={val}
                      onChange={(e) =>
                        updateProp(selectedProp.id, { [axis]: Number(e.target.value) }, false)
                      }
                      onMouseUp={() => updateProp(selectedProp.id, { [axis]: val }, true)}
                      className="w-full accent-cyan-400"
                    />
                  </div>
                ))}
              </div>

              {/* Rotation */}
              <div className="space-y-2.5 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                    Rotation (Y)
                  </h3>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step={5}
                      min={-180}
                      max={180}
                      value={selectedDeg}
                      onChange={(e) => {
                        const deg = Number(e.target.value);
                        if (Number.isFinite(deg)) {
                          updateProp(selectedProp.id, {
                            rotY: Number((deg * DEG_TO_RAD).toFixed(4)),
                          });
                        }
                      }}
                      className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-white"
                    />
                    <span className="text-slate-400">°</span>
                  </div>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={selectedDeg}
                  onChange={(e) =>
                    updateProp(
                      selectedProp.id,
                      { rotY: Number((Number(e.target.value) * DEG_TO_RAD).toFixed(4)) },
                      false
                    )
                  }
                  onMouseUp={() =>
                    updateProp(
                      selectedProp.id,
                      { rotY: Number((selectedDeg * DEG_TO_RAD).toFixed(4)) },
                      true
                    )
                  }
                  className="w-full accent-cyan-400"
                />
                <div className="grid grid-cols-6 gap-1">
                  {[-90, -45, 0, 45, 90, 180].map((deg) => (
                    <button
                      key={deg}
                      onClick={() =>
                        updateProp(selectedProp.id, {
                          rotY: Number((deg * DEG_TO_RAD).toFixed(4)),
                        })
                      }
                      className="rounded bg-slate-800 py-1 text-[10px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>

              {/* Scale */}
              <div className="space-y-2.5 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                    Size (Scale)
                  </h3>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step={0.02}
                      min={0.05}
                      max={3.0}
                      value={selectedProp.scale}
                      onChange={(e) => {
                        const s = Number(e.target.value);
                        if (Number.isFinite(s) && s > 0) {
                          updateProp(selectedProp.id, { scale: Number(s.toFixed(4)) });
                        }
                      }}
                      className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-white"
                    />
                    <button
                      onClick={() => updateProp(selectedProp.id, { scale: 0.34 })}
                      className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                    >
                      0.34
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1.5}
                  step={0.01}
                  value={Math.min(1.5, selectedProp.scale)}
                  onChange={(e) =>
                    updateProp(selectedProp.id, { scale: Number(e.target.value) }, false)
                  }
                  onMouseUp={() =>
                    updateProp(selectedProp.id, { scale: selectedProp.scale }, true)
                  }
                  className="w-full accent-cyan-400"
                />
              </div>

              {/* Linked Sit / Sleep Nodes */}
              <div className="space-y-2 border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                    Linked Sit / Sleep Nodes ({linkedWaypointsForSelectedProp.length})
                  </h3>
                </div>
                {linkedWaypointsForSelectedProp.length > 0 ? (
                  <div className="space-y-1">
                    {linkedWaypointsForSelectedProp.map((wp) => (
                      <button
                        key={wp.id}
                        onClick={() => selectWaypoint(wp.id)}
                        className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left hover:border-amber-500/60 cursor-pointer"
                      >
                        <span className="font-mono text-[11px] text-white">{wp.id}</span>
                        <span className="text-[10px] text-sky-300">
                          {wp.anim ?? "Relax"} • y={(wp.y ?? 0).toFixed(2)} • Edit →
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    No linked sit/sleep nodes yet.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => handleAddWaypoint(selectedProp, "Sit")}
                    className="rounded-lg bg-sky-800/80 py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-700 cursor-pointer"
                  >
                    + Add Sit Node
                  </button>
                  <button
                    onClick={() => handleAddWaypoint(selectedProp, "Sleep")}
                    className="rounded-lg bg-violet-800/80 py-1.5 text-[11px] font-medium text-violet-100 hover:bg-violet-700 cursor-pointer"
                  >
                    + Add Sleep Node
                  </button>
                </div>
              </div>

              {/* Metadata & Options */}
              <div className="space-y-2.5 border-t border-slate-800 pt-4">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedProp.cutout)}
                    onChange={(e) =>
                      updateProp(selectedProp.id, { cutout: e.target.checked || undefined })
                    }
                    className="accent-cyan-400"
                  />
                  Alpha Cutout (transparent edges)
                </label>

                {selectedProp.surface && (
                  <div className="flex items-center justify-between rounded-lg border border-amber-800/50 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
                    <span>Mounted on: {selectedProp.surface.parentId}</span>
                    <button
                      onClick={() => updateProp(selectedProp.id, { surface: undefined })}
                      className="rounded bg-amber-900/60 px-2 py-0.5 text-[10px] hover:bg-amber-800 cursor-pointer"
                    >
                      Detach
                    </button>
                  </div>
                )}

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 font-mono text-[10px] text-slate-400 break-all space-y-1">
                  <div>OBJ: {selectedProp.objUrl.split("/").pop()}</div>
                  <div>TEX: {selectedProp.textureUrl.split("/").pop()}</div>
                  {selectedProp.parts && selectedProp.parts.length > 0 && (
                    <div className="text-cyan-400">
                      +{selectedProp.parts.length} child mesh parts
                    </div>
                  )}
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => handleDuplicateProp(selectedProp)}
                    className="flex-1 rounded-lg bg-slate-800 py-2 font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    Duplicate
                  </button>
                  <button
                    onClick={() => handleDeleteProp(selectedProp.id)}
                    className="flex-1 rounded-lg bg-rose-900/70 py-2 font-medium text-rose-200 hover:bg-rose-800 cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  Inspector
                </h3>
                <p className="mt-1 text-slate-400">
                  Click any furniture item or waypoint marker in 3D (or select from the left panel) to edit it. Turn on <strong className="text-emerald-300">Test SD</strong> to preview an animated operator sitting or sleeping on the selected node.
                </p>
              </div>
              {activeLocation && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-1.5 text-[11px] text-slate-300">
                  <div className="font-semibold text-white">{activeLocation.name}</div>
                  <div>Style: {sceneDraft.style}</div>
                  <div>Props: {propsList.length}</div>
                  <div>Waypoints: {waypointsList.length}</div>
                </div>
              )}
              <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 space-y-1 text-[11px] text-slate-400">
                <div className="font-semibold text-slate-300">Shortcuts</div>
                <div>• <kbd className="rounded bg-slate-800 px-1 text-slate-200">Ctrl+S</kbd> Save 3D scene</div>
                <div>• <kbd className="rounded bg-slate-800 px-1 text-slate-200">Ctrl+Z</kbd> / <kbd className="rounded bg-slate-800 px-1 text-slate-200">Ctrl+Y</kbd> Undo / Redo</div>
                <div>• <kbd className="rounded bg-slate-800 px-1 text-slate-200">Delete</kbd> Remove selected item/waypoint</div>
                <div>• Hold <kbd className="rounded bg-slate-800 px-1 text-slate-200">Shift</kbd> while dragging to bypass grid snap</div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {activeLocation && (
        <FurnitureCatalogModal
          open={catalogOpen}
          locationId={activeLocation.id}
          existingPropIds={propsList.map((p) => p.id)}
          onClose={() => setCatalogOpen(false)}
          onAddProp={handleAddImportedProp}
        />
      )}
    </div>
  );
}
