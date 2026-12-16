import { useEffect, useRef, useState } from "react";
import { useAssetUrl } from "../../hooks/useAssetPreloader.ts";
import { Atmosphere } from "../Atmosphere.tsx";
import { ENVIRONMENTS, type TimePeriod } from "@vnplayer/shared";
import {
  BASE_KEYS,
  ACTIVITIES,
  FACE_KEYS,
  WEEKDAYS,
  type AnchorSlot,
  type BaseKey,
  type CharacterConfig,
  type FaceKey,
  type LoadedCharacter,
  type LoadedLocation,
  type LocationConfig,
  type RoutineBlock,
  type Weekday,
} from "@vnplayer/shared";
import { SpriteRenderer } from "../SpriteRenderer.tsx";

export interface ContentEditorProps {
  open: boolean;
  onClose: () => void;
  onDataChanged: () => void;
}

type EditorTab = "characters" | "locations";

function emptyCharacter(): CharacterConfig {
  return {
    id: "",
    name: "",
    shortDescription: "",
    attributes: {
      gender: "Female",
      race: "Feline",
      species: "Feline",
      faction: "Rhodes Island",
      operatorClass: "Guard",
      branch: "",
      infectionStatus: "Non-Infected",
      combatExperience: "",
      placeOfBirth: "",
      age: "",
      height: "160 cm",
      weight: "",
      eyeColor: "",
      hairColor: "",
      hairStyle: "",
      likes: [],
      dislikes: [],
      personality: "",
      speechStyle: "",
      backstory: "",
    },
    spriteLabels: {
      default: "Default Uniform",
      alternate: "Alternate Outfit",
      off: "Off-Duty",
    },
    spriteScale: 1,
    spriteOffsetX: 0,
    spriteOffsetY: 0,
    defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
    routine: [],
  };
}

function emptyLocation(): LocationConfig {
  return {
    id: "",
    name: "",
    description: "",
    background: "",
    slots: [
      { id: "slot_1", xPercent: 25, yPercent: 90, scale: 0.72, zIndex: 2 },
      { id: "slot_2", xPercent: 50, yPercent: 92, scale: 0.78, zIndex: 3 },
      { id: "slot_3", xPercent: 75, yPercent: 90, scale: 0.72, zIndex: 2 },
    ],
  };
}

export function ContentEditor({
  open,
  onClose,
  onDataChanged,
}: ContentEditorProps) {
  const [tab, setTab] = useState<EditorTab>("characters");
  const [characters, setCharacters] = useState<LoadedCharacter[]>([]);
  const [locations, setLocations] = useState<LoadedLocation[]>([]);
  const [defaultRoomBgUrl, setDefaultRoomBgUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  // Character editor state
  const [charDraft, setCharDraft] = useState<CharacterConfig>(emptyCharacter());
  const [isNewChar, setIsNewChar] = useState(false);
  const [showHeightGuide, setShowHeightGuide] = useState(true);
  const [previewBase, setPreviewBase] = useState<BaseKey>("default");
  const [previewFace, setPreviewFace] = useState<FaceKey>("neutral");
  const assetUrl = useAssetUrl();

  // Location editor state
  const [locDraft, setLocDraft] = useState<LocationConfig>(emptyLocation());
  const [isNewLoc, setIsNewLoc] = useState(false);
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [previewCharId, setPreviewCharId] = useState<string>("");
  const [previewTime, setPreviewTime] = useState<TimePeriod>("morning");

  // Drag / corner-resize state for Location Editor canvas
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const didDragRef = useRef(false);
  const [dragOp, setDragOp] = useState<{
    mode: "move" | "resize";
    slotIdx: number;
    startClientX: number;
    startClientY: number;
    startXPercent: number;
    startYPercent: number;
    startScale: number;
    centerPxX: number;
    centerPxY: number;
    startDist: number;
  } | null>(null);

  useEffect(() => {
    if (!dragOp) return;

    function onPointerMove(e: PointerEvent) {
      if (!dragOp || !canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = e.clientX - dragOp.startClientX;
      const dy = e.clientY - dragOp.startClientY;
      if (Math.hypot(dx, dy) > 3) {
        didDragRef.current = true;
      }

      if (dragOp.mode === "move") {
        const nextX = Math.round(
          Math.max(0, Math.min(100, dragOp.startXPercent + (dx / rect.width) * 100))
        );
        const nextY = Math.round(
          Math.max(0, Math.min(100, dragOp.startYPercent + (dy / rect.height) * 100))
        );
        setLocDraft((prev) => {
          const slots = [...prev.slots];
          const cur = slots[dragOp.slotIdx];
          if (!cur) return prev;
          slots[dragOp.slotIdx] = { ...cur, xPercent: nextX, yPercent: nextY };
          return { ...prev, slots };
        });
      } else {
        const curDist = Math.max(
          10,
          Math.hypot(e.clientX - dragOp.centerPxX, e.clientY - dragOp.centerPxY)
        );
        const ratio = curDist / Math.max(10, dragOp.startDist);
        const nextScale =
          Math.round(Math.max(0.25, Math.min(2.0, dragOp.startScale * ratio)) * 20) /
          20;
        setLocDraft((prev) => {
          const slots = [...prev.slots];
          const cur = slots[dragOp.slotIdx];
          if (!cur) return prev;
          slots[dragOp.slotIdx] = { ...cur, scale: nextScale };
          return { ...prev, slots };
        });
      }
    }

    function onPointerUp() {
      setDragOp(null);
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 0);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [dragOp]);

  async function refreshAll(selectCharId?: string, selectLocId?: string) {
    const [cRes, lRes] = await Promise.all([
      fetch("/api/characters"),
      fetch("/api/locations"),
    ]);
    if (cRes.ok) {
      const cData = (await cRes.json()) as { characters: LoadedCharacter[] };
      setCharacters(cData.characters);
      const targetChar =
        cData.characters.find((c) => c.id === (selectCharId ?? charDraft.id)) ??
        cData.characters[0];
      if (targetChar && !isNewChar) {
        setCharDraft(targetChar);
      }
    }
    if (lRes.ok) {
      const lData = (await lRes.json()) as {
        locations: LoadedLocation[];
        defaultRoomBackgroundUrl?: string | null;
      };
      setLocations(lData.locations);
      if ("defaultRoomBackgroundUrl" in lData) {
        setDefaultRoomBgUrl(lData.defaultRoomBackgroundUrl ?? null);
      }
      const targetLoc =
        lData.locations.find((l) => l.id === (selectLocId ?? locDraft.id)) ??
        lData.locations[0];
      if (targetLoc && !isNewLoc) {
        setLocDraft(targetLoc);
      }
    }
  }

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const activeLoadedChar = characters.find((c) => c.id === charDraft.id);
  const activeLoadedLoc = locations.find((l) => l.id === locDraft.id);

  // ---- Character Actions ----

  async function handleSaveCharacter() {
    setBusy(true);
    setNotice(null);
    try {
      const url = isNewChar
        ? "/api/characters"
        : `/api/characters/${encodeURIComponent(charDraft.id)}`;
      const method = isNewChar ? "POST" : "PUT";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(charDraft),
      });
      const data = (await res.json()) as {
        character?: LoadedCharacter;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      setIsNewChar(false);
      await refreshAll(data.character?.id);
      onDataChanged();
      setNotice({ ok: true, text: `Saved character "${data.character?.name}".` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadCharRoomBg(file: File) {
    if (isNewChar || !charDraft.id) {
      setNotice({
        ok: false,
        text: "Save the operator first before uploading a private room background.",
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        `/api/characters/${encodeURIComponent(charDraft.id)}/room-background`,
        { method: "POST", body: fd }
      );
      if (!res.ok) throw new Error("Room background upload failed");
      await refreshAll(charDraft.id);
      onDataChanged();
      setNotice({
        ok: true,
        text: `Uploaded private room background for "${charDraft.name}".`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleResetCharRoomBg() {
    if (isNewChar || !charDraft.id) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/characters/${encodeURIComponent(charDraft.id)}/room-background`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Failed to reset room background");
      await refreshAll(charDraft.id);
      onDataChanged();
      setNotice({
        ok: true,
        text: `Reset "${charDraft.name}'s Room" back to the default room background.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Reset failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadDefaultRoomBg(file: File) {
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/defaults/room-background", {
        method: "POST",
        body: fd,
      });
      if (!res.ok) throw new Error("Default room background upload failed");
      await refreshAll();
      onDataChanged();
      setNotice({
        ok: true,
        text: "Updated global Default Private Room background.",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadSprite(
    layer: "base" | "face",
    key: string,
    file: File
  ) {
    if (!charDraft.id) {
      setNotice({ ok: false, text: "Save the character first before uploading sprites." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        `/api/characters/${encodeURIComponent(charDraft.id)}/sprites/${layer}/${key}`,
        { method: "POST", body: fd }
      );
      if (!res.ok) throw new Error("Upload failed");
      await refreshAll(charDraft.id);
      onDataChanged();
      setNotice({ ok: true, text: `Uploaded ${layer}/${key}.webp.` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setBusy(false);
    }
  }

  function addRoutineRow() {
    const row: RoutineBlock = {
      days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      from: "08:00",
      to: "12:00",
      locationId: locations[0]?.id ?? "classroom",
      base: "default",
    };
    setCharDraft({ ...charDraft, routine: [...charDraft.routine, row] });
  }

  function updateRoutine(idx: number, patch: Partial<RoutineBlock>) {
    const next = [...charDraft.routine];
    next[idx] = { ...next[idx]!, ...patch };
    setCharDraft({ ...charDraft, routine: next });
  }

  function toggleRoutineDay(idx: number, day: Weekday) {
    const row = charDraft.routine[idx]!;
    const exists = row.days.includes(day);
    const days = exists
      ? row.days.filter((d) => d !== day)
      : [...row.days, day];
    updateRoutine(idx, { days });
  }

  // ---- Location Actions ----

  async function handleSaveLocation() {
    setBusy(true);
    setNotice(null);
    try {
      const url = isNewLoc
        ? "/api/locations"
        : `/api/locations/${encodeURIComponent(locDraft.id)}`;
      const method = isNewLoc ? "POST" : "PUT";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(locDraft),
      });
      const data = (await res.json()) as {
        location?: LoadedLocation;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      setIsNewLoc(false);
      await refreshAll(undefined, data.location?.id);
      onDataChanged();
      setNotice({ ok: true, text: `Saved location "${data.location?.name}".` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadBackground(file: File) {
    if (!locDraft.id) {
      setNotice({ ok: false, text: "Save the location first before uploading background." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        `/api/locations/${encodeURIComponent(locDraft.id)}/background`,
        { method: "POST", body: fd }
      );
      if (!res.ok) throw new Error("Upload failed");
      await refreshAll(undefined, locDraft.id);
      onDataChanged();
      setNotice({ ok: true, text: `Uploaded background for "${locDraft.name}".` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Upload failed",
      });
    } finally {
      setBusy(false);
    }
  }

  function handlePlaceSlotClick(e: React.MouseEvent<HTMLDivElement>) {
    if (didDragRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xPercent = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const yPercent = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    const nextSlot: AnchorSlot = {
      id: `slot_${locDraft.slots.length + 1}`,
      xPercent: Math.max(5, Math.min(95, xPercent)),
      yPercent: Math.max(15, Math.min(98, yPercent)),
      scale: 0.75,
      zIndex: 2,
    };
    const nextSlots = [...locDraft.slots, nextSlot];
    setLocDraft({ ...locDraft, slots: nextSlots });
    setSelectedSlotIdx(nextSlots.length - 1);
  }

  function startSlotDrag(
    e: React.PointerEvent,
    idx: number,
    mode: "move" | "resize"
  ) {
    e.stopPropagation();
    e.preventDefault();
    const slot = locDraft.slots[idx];
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!slot || !rect) return;
    setSelectedSlotIdx(idx);
    const centerPxX = rect.left + (slot.xPercent / 100) * rect.width;
    const centerPxY = rect.top + (slot.yPercent / 100) * rect.height;
    const startDist = Math.max(
      10,
      Math.hypot(e.clientX - centerPxX, e.clientY - centerPxY)
    );
    setDragOp({
      mode,
      slotIdx: idx,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startXPercent: slot.xPercent,
      startYPercent: slot.yPercent,
      startScale: slot.scale,
      centerPxX,
      centerPxY,
      startDist,
    });
  }

  function updateSlot(idx: number, patch: Partial<AnchorSlot>) {
    const next = [...locDraft.slots];
    next[idx] = { ...next[idx]!, ...patch };
    setLocDraft({ ...locDraft, slots: next });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex h-[90vh] w-full max-w-5xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-semibold text-white">
              Content Editors
            </h2>
            <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
              <button
                onClick={() => setTab("characters")}
                className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                  tab === "characters"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Characters
              </button>
              <button
                onClick={() => setTab("locations")}
                className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                  tab === "locations"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Locations & Slots
              </button>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        {notice && (
          <div
            className={`mx-6 mt-3 rounded-lg border px-3.5 py-2 text-xs ${
              notice.ok
                ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-200"
                : "border-rose-500/40 bg-rose-950/50 text-rose-200"
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {tab === "characters" ? (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
              {/* Left Form */}
              <div className="space-y-5 text-xs">
                {/* Selector Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={isNewChar ? "__new__" : charDraft.id}
                    onChange={(e) => {
                      if (e.target.value === "__new__") {
                        setIsNewChar(true);
                        setCharDraft(emptyCharacter());
                      } else {
                        const found = characters.find(
                          (c) => c.id === e.target.value
                        );
                        if (found) {
                          setIsNewChar(false);
                          setCharDraft(found);
                        }
                      }
                    }}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  >
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.id})
                      </option>
                    ))}
                    <option value="__new__">+ New Character</option>
                  </select>
                  <button
                    onClick={() => {
                      setIsNewChar(true);
                      setCharDraft(emptyCharacter());
                    }}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    + New
                  </button>
                  <button
                    disabled={busy}
                    onClick={handleSaveCharacter}
                    className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-500 cursor-pointer"
                  >
                    Save Character
                  </button>
                </div>

                {/* Core Identity */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Character ID (slug)
                    </label>
                    <input
                      type="text"
                      disabled={!isNewChar}
                      value={charDraft.id}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, id: e.target.value })
                      }
                      placeholder="e.g. yuki"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-white disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Name</label>
                    <input
                      type="text"
                      value={charDraft.name}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, name: e.target.value })
                      }
                      placeholder="Yuki Tanaka"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">
                    Short Description
                  </label>
                  <input
                    type="text"
                    value={charDraft.shortDescription}
                    onChange={(e) =>
                      setCharDraft({
                        ...charDraft,
                        shortDescription: e.target.value,
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  />
                </div>

                {/* Arknights Operator File Fields */}
                <div className="space-y-2.5 border border-cyan-400/25 bg-black/40 p-3.5">
                  <div className="font-mono text-[10px] font-bold tracking-[0.2em] text-cyan-400 uppercase">
                    RHODES ISLAND // OPERATOR FILE
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        ["faction", "Faction / Affiliation", "Rhodes Island"],
                        ["operatorClass", "Operator Class", "Guard / Caster / Sniper"],
                        ["branch", "Branch / Subclass", "Lord / Core / Marksman"],
                        ["race", "Race", "Cautus / Feline / Sankta"],
                        ["infectionStatus", "Infection Status", "Non-Infected / Infected"],
                        ["combatExperience", "Combat Experience", "2 years"],
                        ["placeOfBirth", "Place of Birth", "Lungmen / Laterano"],
                      ] as const
                    ).map(([field, label, ph]) => (
                      <div key={field}>
                        <label className="block text-slate-400 mb-1">{label}</label>
                        <input
                          type="text"
                          value={charDraft.attributes[field] ?? ""}
                          placeholder={ph}
                          onChange={(e) =>
                            setCharDraft({
                              ...charDraft,
                              attributes: {
                                ...charDraft.attributes,
                                [field]: e.target.value,
                                ...(field === "race" ? { species: e.target.value } : {}),
                              },
                            })
                          }
                          className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                        />
                      </div>
                    ))}
                    <div>
                      <label className="block text-cyan-300 mb-1">
                        Initial Trust % (0–200)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={charDraft.defaultMood.trust}
                        onChange={(e) =>
                          setCharDraft({
                            ...charDraft,
                            defaultMood: {
                              ...charDraft.defaultMood,
                              trust: Math.max(0, Math.min(200, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-amber-300 mb-1">
                        Initial Morale % (0–100)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={charDraft.defaultMood.energy}
                        onChange={(e) =>
                          setCharDraft({
                            ...charDraft,
                            defaultMood: {
                              ...charDraft.defaultMood,
                              energy: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Physical & Profile Attributes */}
                <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  {(
                    [
                      ["gender", "Gender"],
                      ["age", "Age"],
                      ["height", "Height"],
                      ["weight", "Weight"],
                      ["eyeColor", "Eye Color"],
                      ["hairColor", "Hair Color"],
                      ["hairStyle", "Hair Style"],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field}>
                      <label className="block text-slate-400 mb-1">{label}</label>
                      <input
                        type="text"
                        value={charDraft.attributes[field]}
                        onChange={(e) =>
                          setCharDraft({
                            ...charDraft,
                            attributes: {
                              ...charDraft.attributes,
                              [field]: e.target.value,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                      />
                    </div>
                  ))}
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Likes (comma-sep)
                    </label>
                    <input
                      type="text"
                      value={charDraft.attributes.likes.join(", ")}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          attributes: {
                            ...charDraft.attributes,
                            likes: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-slate-400 mb-1">
                      Dislikes (comma-sep)
                    </label>
                    <input
                      type="text"
                      value={charDraft.attributes.dislikes.join(", ")}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          attributes: {
                            ...charDraft.attributes,
                            dislikes: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-slate-400 mb-1">
                      Personality
                    </label>
                    <textarea
                      rows={2}
                      value={charDraft.attributes.personality}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          attributes: {
                            ...charDraft.attributes,
                            personality: e.target.value,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                    />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-slate-400 mb-1">
                      Speech Style & Backstory
                    </label>
                    <textarea
                      rows={2}
                      value={charDraft.attributes.backstory}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          attributes: {
                            ...charDraft.attributes,
                            backstory: e.target.value,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                    />
                  </div>
                </div>

                {/* Simple Routine Builder */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                      Daily Routine
                    </h3>
                    <button
                      onClick={addRoutineRow}
                      className="rounded bg-slate-800 px-2.5 py-1 text-indigo-300 hover:bg-slate-700 cursor-pointer"
                    >
                      + Add Time Block
                    </button>
                  </div>
                  {charDraft.routine.map((row, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-800 bg-slate-900 p-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={row.from}
                          onChange={(e) =>
                            updateRoutine(idx, { from: e.target.value })
                          }
                          className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-white"
                        />
                        <span className="text-slate-500">to</span>
                        <input
                          type="text"
                          value={row.to}
                          onChange={(e) =>
                            updateRoutine(idx, { to: e.target.value })
                          }
                          className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-white"
                        />
                        <select
                          value={row.locationId}
                          onChange={(e) =>
                            updateRoutine(idx, { locationId: e.target.value })
                          }
                          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                        >
                          {locations.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1" title="Allow free-time visits during this routine">
                          <input type="checkbox" checked={row.flexible === true}
                            onChange={(e) => updateRoutine(idx, { flexible: e.target.checked || undefined })} />
                          Flexible
                        </label>
                        <select aria-label="Routine activity" value={row.activityId ?? ""}
                          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                          onChange={(e) => updateRoutine(idx, {
                            activityId: (e.target.value || undefined) as RoutineBlock["activityId"],
                          })}>
                          <option value="">Activity · Auto</option>
                          {Object.entries(ACTIVITIES).map(([id, labels]) => (
                            <option key={id} value={id}>{labels[0]}</option>
                          ))}
                        </select>
                        <select
                          value={row.base ?? "default"}
                          onChange={(e) =>
                            updateRoutine(idx, {
                              base: e.target.value as BaseKey,
                            })
                          }
                          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-white"
                        >
                          {BASE_KEYS.map((k) => (
                            <option key={k} value={k}>
                              base: {k}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() =>
                            setCharDraft({
                              ...charDraft,
                              routine: charDraft.routine.filter(
                                (_, i) => i !== idx
                              ),
                            })
                          }
                          className="ml-auto rounded bg-rose-950/70 px-2 py-1 text-rose-300 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {WEEKDAYS.map((day) => {
                          const active = row.days.includes(day);
                          return (
                            <button
                              key={day}
                              type="button"
                              onClick={() => toggleRoutineDay(idx, day)}
                              className={`rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                                active
                                  ? "bg-indigo-600 text-white"
                                  : "bg-slate-800 text-slate-400"
                              }`}
                            >
                              {day}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Private Room & Preferred Rest Time */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                  <div>
                    <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                      Private Room &amp; Preferred Rest Time
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Auto-populated as &ldquo;{charDraft.name || "Operator"}&apos;s Room&rdquo; (invite-only via AI). When no routine block is active during rest hours, the operator rests in their own room.
                    </p>
                  </div>

                  {/* Preferred Rest Time */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-400">Preferred Rest:</span>
                    <input
                      type="text"
                      placeholder="22:00"
                      value={charDraft.preferredRestTime?.from ?? ""}
                      onChange={(e) => {
                        const from = e.target.value;
                        const to = charDraft.preferredRestTime?.to ?? "";
                        setCharDraft({
                          ...charDraft,
                          preferredRestTime:
                            from || to ? { from, to } : undefined,
                        });
                      }}
                      className="w-20 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                    />
                    <span className="text-slate-500">to</span>
                    <input
                      type="text"
                      placeholder="06:00"
                      value={charDraft.preferredRestTime?.to ?? ""}
                      onChange={(e) => {
                        const to = e.target.value;
                        const from = charDraft.preferredRestTime?.from ?? "";
                        setCharDraft({
                          ...charDraft,
                          preferredRestTime:
                            from || to ? { from, to } : undefined,
                        });
                      }}
                      className="w-20 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                    />
                    <span className="text-[10px] text-slate-500">
                      (blank = default 22:00–06:00)
                    </span>
                  </div>

                  {/* Room Background Preview & Uploaders */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-300">
                          Operator Room BG
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {activeLoadedChar?.hasCustomRoomBackground
                            ? "CUSTOM"
                            : "DEFAULT"}
                        </span>
                      </div>
                      {activeLoadedChar?.roomBackgroundUrl ? (
                        <img
                          src={assetUrl(activeLoadedChar.roomBackgroundUrl)}
                          alt="Private Room Preview"
                          className="h-20 w-full rounded object-cover border border-slate-800"
                        />
                      ) : (
                        <div className="flex h-20 w-full items-center justify-center rounded border border-dashed border-slate-700 text-[10px] text-slate-500">
                          No room image set
                        </div>
                      )}
                      <div className="flex items-center gap-1.5">
                        <label className="flex-1 cursor-pointer rounded bg-slate-800 px-2 py-1 text-center text-[11px] text-cyan-300 hover:bg-slate-700">
                          Upload Room BG
                          <input
                            type="file"
                            accept="image/webp,image/png,image/jpeg"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadCharRoomBg(f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        {activeLoadedChar?.hasCustomRoomBackground && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleResetCharRoomBg}
                            className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-300">
                          Global Default Room BG
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          FALLBACK
                        </span>
                      </div>
                      {defaultRoomBgUrl ? (
                        <img
                          src={assetUrl(defaultRoomBgUrl)}
                          alt="Default Room Preview"
                          className="h-20 w-full rounded object-cover border border-slate-800"
                        />
                      ) : (
                        <div className="flex h-20 w-full items-center justify-center rounded border border-dashed border-slate-700 text-[10px] text-slate-500">
                          Uses rest/first sector
                        </div>
                      )}
                      <label className="block cursor-pointer rounded bg-slate-800 px-2 py-1 text-center text-[11px] text-indigo-300 hover:bg-slate-700">
                        Upload Default Room BG
                        <input
                          type="file"
                          accept="image/webp,image/png,image/jpeg"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadDefaultRoomBg(f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Live 2-Layer WebP Preview, Calibration & Uploader */}
              <div className="space-y-4 text-xs">
                <div className="relative flex flex-col items-center justify-end overflow-hidden rounded-xl border border-slate-800 bg-slate-950/80 px-2 pt-2 pb-0 aspect-square w-full">
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-slate-700/60" />
                  <div className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-slate-700/60" />
                  {showHeightGuide && (
                    <div className="pointer-events-none absolute inset-0 z-20 select-none font-mono text-[9px]">
                      {/* 180 cm reference (84.4% up from bottom) */}
                      <div className="absolute inset-x-0 top-[15.6%] border-t border-dashed border-slate-500/45">
                        <span className="ml-1.5 bg-slate-950/80 px-1 text-slate-400">
                          180 cm
                        </span>
                      </div>
                      {/* 160 cm (3/4 height = 75% up from bottom) primary reference */}
                      <div className="absolute inset-x-0 top-[25%] border-t border-cyan-400/75">
                        <span className="ml-1.5 bg-slate-950/90 px-1 font-semibold text-cyan-300">
                          160 cm (3/4)
                        </span>
                      </div>
                      {/* 140 cm reference (65.6% up from bottom) */}
                      <div className="absolute inset-x-0 top-[34.4%] border-t border-dashed border-slate-500/45">
                        <span className="ml-1.5 bg-slate-950/80 px-1 text-slate-400">
                          140 cm
                        </span>
                      </div>
                      {/* Ground / Base reference flush at very bottom */}
                      <div className="absolute inset-x-0 bottom-0 border-t-2 border-amber-400/75">
                        <span className="ml-1.5 -mt-4 inline-block bg-slate-950/85 px-1 text-amber-300/95">
                          BASE
                        </span>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowHeightGuide((v) => !v)}
                    className={`absolute top-2 right-2 z-30 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider transition cursor-pointer ${
                      showHeightGuide
                        ? "border-cyan-400/60 bg-cyan-950/80 text-cyan-200"
                        : "border-slate-700 bg-slate-900/80 text-slate-400 hover:text-white"
                    }`}
                  >
                    160cm Guide
                  </button>
                  {activeLoadedChar ? (
                    <div
                      style={{
                        transform: `translate(${charDraft.spriteOffsetX ?? 0}%, ${charDraft.spriteOffsetY ?? 0}%) scale(${charDraft.spriteScale ?? 1})`,
                        transformOrigin: "center center",
                      }}
                    >
                      <SpriteRenderer
                        key={activeLoadedChar.id}
                        characterId={activeLoadedChar.id}
                        availableBases={activeLoadedChar.availableBases}
                        availableFaces={activeLoadedChar.availableFaces}
                        base={previewBase}
                        face={previewFace}
                        className="h-[230px] w-[230px]"
                      />
                    </div>
                  ) : (
                    <div className="flex h-[230px] items-center justify-center text-slate-500 text-center px-4">
                      Save character to upload & preview 1024×1024 .webp sprites
                    </div>
                  )}
                </div>

                {/* Per-Character Scale & Offset Calibration */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold uppercase tracking-wider text-slate-400">
                        Sprite Calibration (1024×1024)
                      </span>
                      {charDraft.attributes.height && (
                        <div className="font-mono text-[10px] text-cyan-300/90">
                          Operator Height: {charDraft.attributes.height}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCharDraft({
                          ...charDraft,
                          spriteScale: 1,
                          spriteOffsetX: 0,
                          spriteOffsetY: 0,
                        })
                      }
                      className="text-[10px] text-sky-300 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-300 mb-0.5">
                      <span>Scale</span>
                      <span className="font-mono text-sky-300">
                        {(charDraft.spriteScale ?? 1).toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.8}
                      step={0.05}
                      value={charDraft.spriteScale ?? 1}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          spriteScale: Number(e.target.value),
                        })
                      }
                      className="w-full accent-sky-500"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-300 mb-0.5">
                      <span>Horizontal Offset (X)</span>
                      <span className="font-mono text-sky-300">
                        {charDraft.spriteOffsetX ?? 0}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      value={charDraft.spriteOffsetX ?? 0}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          spriteOffsetX: Number(e.target.value),
                        })
                      }
                      className="w-full accent-sky-500"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-300 mb-0.5">
                      <span>Vertical Offset (Y)</span>
                      <span className="font-mono text-sky-300">
                        {charDraft.spriteOffsetY ?? 0}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      value={charDraft.spriteOffsetY ?? 0}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          spriteOffsetY: Number(e.target.value),
                        })
                      }
                      className="w-full accent-sky-500"
                    />
                  </div>
                </div>

                {/* Base Uploads */}
                <div className="space-y-1.5">
                  <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                    Base Sprites (.webp)
                  </h3>
                  {BASE_KEYS.map((key) => {
                    const has = activeLoadedChar?.availableBases.includes(key);
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                      >
                        <button
                          onClick={() => setPreviewBase(key)}
                          className={`font-mono cursor-pointer ${
                            previewBase === key
                              ? "text-indigo-300 font-semibold"
                              : "text-slate-300"
                          }`}
                        >
                          {key} {has ? "✓" : ""}
                        </button>
                        <label className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700 cursor-pointer">
                          Upload
                          <input
                            type="file"
                            accept=".webp,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadSprite("base", key, f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>

                {/* Face Uploads */}
                <div className="space-y-1.5">
                  <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                    Face Sprites (.webp)
                  </h3>
                  {FACE_KEYS.map((key) => {
                    const has = activeLoadedChar?.availableFaces.includes(key);
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                      >
                        <button
                          onClick={() => setPreviewFace(key)}
                          className={`font-mono cursor-pointer ${
                            previewFace === key
                              ? "text-indigo-300 font-semibold"
                              : "text-slate-300"
                          }`}
                        >
                          {key} {has ? "✓" : ""}
                        </button>
                        <label className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700 cursor-pointer">
                          Upload
                          <input
                            type="file"
                            accept=".webp,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadSprite("face", key, f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* Locations & Visual Anchor Slot Placer */
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={isNewLoc ? "__new__" : locDraft.id}
                  onChange={(e) => {
                    if (e.target.value === "__new__") {
                      setIsNewLoc(true);
                      setLocDraft(emptyLocation());
                      setSelectedSlotIdx(null);
                    } else {
                      const found = locations.find(
                        (l) => l.id === e.target.value
                      );
                      if (found) {
                        setIsNewLoc(false);
                        setLocDraft(found);
                        setSelectedSlotIdx(null);
                      }
                    }
                  }}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                >
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.id})
                    </option>
                  ))}
                  <option value="__new__">+ New Location</option>
                </select>
                <button
                  onClick={() => {
                    setIsNewLoc(true);
                    setLocDraft(emptyLocation());
                    setSelectedSlotIdx(null);
                  }}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  + New
                </button>
                {!isNewLoc && locDraft.id && (
                  <a
                    href={`/roomedit/${encodeURIComponent(locDraft.id)}`}
                    className="rounded-lg bg-cyan-700 px-3 py-1.5 font-semibold text-white hover:bg-cyan-600"
                  >
                    3D Room Editor
                  </a>
                )}
                <button
                  disabled={busy}
                  onClick={handleSaveLocation}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-500 cursor-pointer"
                >
                  Save Location
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">
                    Location ID (slug)
                  </label>
                  <input
                    type="text"
                    disabled={!isNewLoc}
                    value={locDraft.id}
                    onChange={(e) =>
                      setLocDraft({ ...locDraft, id: e.target.value })
                    }
                    placeholder="e.g. rooftop"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-white disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Name</label>
                  <input
                    type="text"
                    value={locDraft.name}
                    onChange={(e) =>
                      setLocDraft({ ...locDraft, name: e.target.value })
                    }
                    placeholder="School Rooftop"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  />
                </div>
              </div>

              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <label className="block text-slate-400 mb-1">Description</label>
                  <input
                    type="text"
                    value={locDraft.description}
                    onChange={(e) =>
                      setLocDraft({ ...locDraft, description: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                  />
                </div>
                <label className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer">
                  Upload Background (.webp)
                  <input
                    type="file"
                    accept=".webp,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadBackground(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-3 text-xs text-slate-200">
                <label>Environment
                  <select className="ml-2 bg-slate-950 p-2" value={locDraft.environment ?? ""}
                    onChange={(e) => setLocDraft({ ...locDraft,
                      environment: e.target.value as LocationConfig["environment"] || undefined,
                    })}>
                    <option value="">Auto</option>
                    {ENVIRONMENTS.map((env) => (
                      <option key={env} value={env}>
                        {env === "interior" ? "Interior (always lit)"
                          : env === "interior_lights_off" ? "Interior (lights off at night)" : env}
                      </option>
                    ))}
                  </select>
                </label>
                <label>Preview lighting
                  <select className="ml-2 bg-slate-950 p-2" value={previewTime}
                    onChange={(e) => setPreviewTime(e.target.value as TimePeriod)}>
                    {["morning","afternoon","evening","night"].map((t) => <option key={t}>{t}</option>)}
                  </select>
                </label>
              </div>
              {/* Rhodes Island Sector, Strict Navigation & Rest Rules */}
              <div className="space-y-3 border border-cyan-400/25 bg-black/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold tracking-[0.2em] text-cyan-400 uppercase">
                    RHODES ISLAND // SECTOR &amp; NAVIGATION RULES
                  </span>
                  <label className="inline-flex items-center gap-2 font-mono text-[11px] text-emerald-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(locDraft.isRestLocation)}
                      onChange={(e) =>
                        setLocDraft({
                          ...locDraft,
                          isRestLocation: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    Rest / Dormitory Sector (+5% Morale/hr, +50% overnight)
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Deck / Sector Label
                    </label>
                    <input
                      type="text"
                      value={locDraft.sector ?? ""}
                      onChange={(e) =>
                        setLocDraft({ ...locDraft, sector: e.target.value })
                      }
                      placeholder="e.g. Command Deck"
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Travel Minutes (default 10)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={locDraft.travelMinutes ?? 10}
                      onChange={(e) =>
                        setLocDraft({
                          ...locDraft,
                          travelMinutes: Math.max(1, Number(e.target.value) || 10),
                        })
                      }
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Connected Sector IDs (comma-sep)
                    </label>
                    <input
                      type="text"
                      value={(locDraft.connectedLocationIds ?? []).join(", ")}
                      onChange={(e) => {
                        const list = e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean);
                        setLocDraft({
                          ...locDraft,
                          connectedLocationIds: list.length > 0 ? list : undefined,
                        });
                      }}
                      placeholder="Leave empty for all"
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Access Open From (HH:MM)
                    </label>
                    <input
                      type="text"
                      value={locDraft.accessHours?.from ?? ""}
                      onChange={(e) => {
                        const from = e.target.value;
                        const to = locDraft.accessHours?.to ?? "";
                        setLocDraft({
                          ...locDraft,
                          accessHours:
                            from || to ? { from, to } : undefined,
                        });
                      }}
                      placeholder="06:00 (optional)"
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Access Open Until (HH:MM)
                    </label>
                    <input
                      type="text"
                      value={locDraft.accessHours?.to ?? ""}
                      onChange={(e) => {
                        const to = e.target.value;
                        const from = locDraft.accessHours?.from ?? "";
                        setLocDraft({
                          ...locDraft,
                          accessHours:
                            from || to ? { from, to } : undefined,
                        });
                      }}
                      placeholder="22:00 (optional)"
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Lock / Restriction Message
                    </label>
                    <input
                      type="text"
                      value={locDraft.restrictedReason ?? ""}
                      onChange={(e) =>
                        setLocDraft({
                          ...locDraft,
                          restrictedReason: e.target.value,
                        })
                      }
                      placeholder="e.g. Closed during Night Shift"
                      className="w-full border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Visual Slot Placer & Layer Viewer */}
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold uppercase tracking-wider text-slate-400">
                      Depth Placer (Drag node to move · Grab corner to resize · Click empty to add)
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Preview:</span>
                      <select
                        value={previewCharId}
                        onChange={(e) => setPreviewCharId(e.target.value)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-white"
                      >
                        <option value="">Humanoid Silhouette (160cm)</option>
                        {characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div
                    ref={canvasRef}
                    onClick={handlePlaceSlotClick}
                    className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-700 bg-slate-950 cursor-crosshair select-none"
                  >
                    {activeLoadedLoc && (
                      <img
                        src={assetUrl(activeLoadedLoc.backgroundUrl)}
                        alt={activeLoadedLoc.name}
                        className="h-full w-full object-cover opacity-85 pointer-events-none"
                        draggable={false}
                      />
                    )}

                    <Atmosphere location={locDraft} period={previewTime} />
                    {/* Center-anchored draggable & corner-resizable nodes */}
                    {locDraft.slots.map((slot, idx) => {
                      const previewChar = characters.find(
                        (c) => c.id === previewCharId
                      );
                      const finalScale =
                        slot.scale * (previewChar?.spriteScale ?? 1);
                      const isSelected = selectedSlotIdx === idx;
                      return (
                        <div
                          key={`${slot.id}-${idx}`}
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => startSlotDrag(e, idx, "move")}
                          style={{
                            left: `${slot.xPercent}%`,
                            top: `${slot.yPercent}%`,
                            zIndex: slot.zIndex + 10,
                            transform: `translate(calc(-50% + ${previewChar?.spriteOffsetX ?? 0}%), calc(-50% + ${previewChar?.spriteOffsetY ?? 0}%)) scale(${finalScale})`,
                            transformOrigin: "center center",
                          }}
                          className="absolute cursor-grab active:cursor-grabbing touch-none"
                        >
                          {previewChar ? (
                            <div
                              className={`relative h-[220px] w-[220px] rounded-lg transition ${
                                isSelected
                                  ? "ring-2 ring-sky-400 bg-sky-500/10"
                                  : "hover:ring-1 hover:ring-white/50"
                              }`}
                            >
                              <div className="pointer-events-none absolute bottom-[1.5%] left-1/2 h-[5.5%] w-[44%] -translate-x-1/2 rounded-full bg-black/55 blur-sm" />
                              <SpriteRenderer
                                characterId={previewChar.id}
                                availableBases={previewChar.availableBases}
                                availableFaces={previewChar.availableFaces}
                                base="default"
                                face="neutral"
                                animateOnChange={false}
                                className="h-full w-full opacity-90"
                              />
                            </div>
                          ) : (
                            <div
                              className={`relative flex h-[220px] w-[220px] items-end justify-center rounded-xl border-2 border-dashed transition overflow-hidden ${
                                isSelected
                                  ? "border-sky-400 bg-sky-500/15"
                                  : "border-indigo-300/60 bg-indigo-950/25 hover:border-white/70"
                              }`}
                            >
                              {/* 3/4 (160cm) head-crown reference line */}
                              <div className="pointer-events-none absolute inset-x-0 top-[25%] border-t border-dashed border-cyan-400/50" />
                              {/* Ground shadow under feet */}
                              <div className="pointer-events-none absolute bottom-[1.5%] left-1/2 h-[5.5%] w-[40%] -translate-x-1/2 rounded-full bg-black/55 blur-sm" />
                              {/* Proportioned 160cm Humanoid Silhouette (head at 25% top = 3/4 height, feet at bottom) */}
                              <svg
                                viewBox="0 0 100 100"
                                aria-hidden="true"
                                className={`pointer-events-none h-full w-full ${
                                  isSelected
                                    ? "text-cyan-300/80"
                                    : "text-indigo-200/65"
                                }`}
                                fill="currentColor"
                              >
                                {/* Head (top at y=25) */}
                                <circle cx="50" cy="31.5" r="6.5" />
                                {/* Neck */}
                                <rect x="47.5" y="37.5" width="5" height="3.5" rx="1.5" />
                                {/* Torso + Arms + Legs down to y=99 */}
                                <path d="M36 44.5 C36 41.2 41 40 50 40 C59 40 64 41.2 64 44.5 L67 64 C67.3 66 65.8 67.5 64 67.3 C62.4 67.1 61.5 65.8 61.2 64 L59 50.5 L57.5 64 L60 96.5 C60.1 98 58.9 99 57.3 99 C55.8 99 54.6 97.9 54.4 96.4 L51.4 72 L48.6 72 L45.6 96.4 C45.4 97.9 44.2 99 42.7 99 C41.1 99 39.9 98 40 96.5 L42.5 64 L41 50.5 L38.8 64 C38.5 65.8 37.6 67.1 36 67.3 C34.2 67.5 32.7 66 33 64 Z" />
                              </svg>
                            </div>
                          )}

                          {/* 4 Corner Resize Handles when selected */}
                          {isSelected && (
                            <>
                              {(
                                [
                                  "-top-2 -left-2 cursor-nwse-resize",
                                  "-top-2 -right-2 cursor-nesw-resize",
                                  "-bottom-2 -left-2 cursor-nesw-resize",
                                  "-bottom-2 -right-2 cursor-nwse-resize",
                                ] as const
                              ).map((posClass, hIdx) => (
                                <div
                                  key={hIdx}
                                  onPointerDown={(e) =>
                                    startSlotDrag(e, idx, "resize")
                                  }
                                  title="Drag corner to resize scale"
                                  className={`absolute h-4 w-4 rounded-sm border-2 border-white bg-sky-500 shadow-md ${posClass}`}
                                />
                              ))}
                            </>
                          )}

                          {/* Center Pin Badge */}
                          <span
                            className={`pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold shadow ${
                              isSelected
                                ? "border-white bg-sky-600 text-white"
                                : "border-indigo-300 bg-slate-950/90 text-indigo-200"
                            }`}
                          >
                            {slot.id} (Z:{slot.zIndex})
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Selected Slot Fine-Tuning */}
                  {selectedSlotIdx !== null && locDraft.slots[selectedSlotIdx] && (
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                      <span className="font-mono font-semibold text-sky-300">
                        {locDraft.slots[selectedSlotIdx]!.id}
                      </span>
                      <label className="flex items-center gap-1.5">
                        X%
                        <input
                          type="number"
                          min={5}
                          max={95}
                          value={locDraft.slots[selectedSlotIdx]!.xPercent}
                          onChange={(e) =>
                            updateSlot(selectedSlotIdx, {
                              xPercent: Number(e.target.value),
                            })
                          }
                          className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        Y%
                        <input
                          type="number"
                          min={10}
                          max={100}
                          value={locDraft.slots[selectedSlotIdx]!.yPercent}
                          onChange={(e) =>
                            updateSlot(selectedSlotIdx, {
                              yPercent: Number(e.target.value),
                            })
                          }
                          className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        Scale
                        <input
                          type="number"
                          step={0.05}
                          min={0.25}
                          max={1.8}
                          value={locDraft.slots[selectedSlotIdx]!.scale}
                          onChange={(e) =>
                            updateSlot(selectedSlotIdx, {
                              scale: Number(e.target.value),
                            })
                          }
                          className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        Layer (Z)
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={locDraft.slots[selectedSlotIdx]!.zIndex}
                          onChange={(e) =>
                            updateSlot(selectedSlotIdx, {
                              zIndex: Math.max(0, Number(e.target.value)),
                            })
                          }
                          className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                        />
                      </label>
                      <button
                        onClick={() => {
                          setLocDraft({
                            ...locDraft,
                            slots: locDraft.slots.filter(
                              (_, i) => i !== selectedSlotIdx
                            ),
                          });
                          setSelectedSlotIdx(null);
                        }}
                        className="ml-auto rounded bg-rose-950/70 px-3 py-1 text-rose-200 hover:bg-rose-900 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                {/* Layer Order Viewer (Front -> Back) */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold uppercase tracking-wider text-slate-400">
                      Layers (Front → Back)
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {locDraft.slots.length} node(s)
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Higher layer stands in front. Larger scale + lower Y creates foreground depth.
                  </p>
                  <div className="space-y-1.5 overflow-y-auto max-h-[300px]">
                    {[...locDraft.slots]
                      .map((slot, idx) => ({ slot, idx }))
                      .sort((a, b) => b.slot.zIndex - a.slot.zIndex)
                      .map(({ slot, idx }) => {
                        const isSelected = selectedSlotIdx === idx;
                        return (
                          <div
                            key={`${slot.id}-${idx}`}
                            onClick={() => setSelectedSlotIdx(idx)}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 cursor-pointer transition ${
                              isSelected
                                ? "border-sky-400 bg-sky-950/40"
                                : "border-slate-800 bg-slate-900/80 hover:border-slate-700"
                            }`}
                          >
                            <div>
                              <div className="font-mono font-semibold text-white">
                                {slot.id}
                                <span className="ml-1.5 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] text-indigo-200">
                                  Z:{slot.zIndex}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {slot.scale.toFixed(2)}× · ({slot.xPercent}%,{" "}
                                {slot.yPercent}%)
                              </div>
                            </div>
                            <div className="flex flex-col gap-1">
                              <button
                                type="button"
                                title="Bring forward (Z + 1)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateSlot(idx, { zIndex: slot.zIndex + 1 });
                                }}
                                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                title="Send backward (Z - 1)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateSlot(idx, {
                                    zIndex: Math.max(0, slot.zIndex - 1),
                                  });
                                }}
                                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                              >
                                ▼
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
