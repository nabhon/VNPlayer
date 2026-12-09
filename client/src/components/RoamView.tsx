import { useState } from "react";
import type { PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";

export interface RoamViewProps {
  scene: RoamSceneState;
  busy?: boolean;
  onMove: (targetLocationId: string) => void;
  onSelectNpc?: (npc: PresentNpc) => void;
}

export function RoamView({
  scene,
  busy = false,
  onMove,
  onSelectNpc,
}: RoamViewProps) {
  const [selectedNpc, setSelectedNpc] = useState<PresentNpc | null>(null);

  function handleNpcClick(npc: PresentNpc) {
    setSelectedNpc(npc);
    onSelectNpc?.(npc);
  }

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden bg-slate-950 min-h-[580px]">
      {/* Scene Viewport */}
      <div className="relative flex-1 overflow-hidden">
        {/* Location Background */}
        <img
          src={scene.location.backgroundUrl}
          alt={scene.location.name}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-slate-950/35" />

        {/* Location Info Pill */}
        <div className="absolute top-4 left-4 z-30 max-w-md rounded-xl border border-white/10 bg-slate-950/70 px-4 py-2.5 backdrop-blur">
          <div className="text-xs uppercase tracking-wider text-indigo-300 font-semibold">
            {scene.location.name}
          </div>
          <p className="mt-0.5 text-xs text-slate-300 leading-relaxed">
            {scene.location.description}
          </p>
        </div>

        {/* Present NPCs in Random Anchor Slots */}
        {scene.presentNpcs.map((npc) => (
          <button
            key={npc.characterId}
            type="button"
            onClick={() => handleNpcClick(npc)}
            style={{
              left: `${npc.slot.xPercent}%`,
              bottom: `${Math.max(0, 100 - npc.slot.yPercent)}%`,
              zIndex: npc.slot.zIndex + 10,
              transform: `translateX(-50%) scale(${npc.slot.scale})`,
              transformOrigin: "bottom center",
            }}
            className="group absolute cursor-pointer focus:outline-none transition-transform duration-200 hover:brightness-110"
            title={`Talk to ${npc.name}`}
          >
            <div className="relative flex flex-col items-center">
              {/* Hover Nameplate */}
              <div className="mb-1 rounded-full border border-white/20 bg-slate-950/85 px-3 py-1 text-xs font-semibold text-white shadow-lg backdrop-blur transition-all group-hover:-translate-y-1 group-hover:border-indigo-400">
                <span>{npc.name}</span>
                <span className="ml-1.5 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-normal text-indigo-200">
                  {npc.mood}
                </span>
              </div>

              <SpriteRenderer
                characterId={npc.characterId}
                availableBases={npc.availableBases}
                availableFaces={npc.availableFaces}
                base={npc.base}
                face={npc.face}
                alt={npc.name}
                className="h-[460px] w-[310px] drop-shadow-[0_12px_24px_rgba(0,0,0,0.55)]"
              />
            </div>
          </button>
        ))}

        {/* Empty Location Hint */}
        {scene.presentNpcs.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div className="rounded-xl border border-white/10 bg-slate-950/70 px-5 py-3 text-sm text-slate-300 backdrop-blur">
              No one is here right now. Try waiting or moving to another location.
            </div>
          </div>
        )}

        {/* M2 Click Preview Banner (wired to VN Interact Mode in M3) */}
        {selectedNpc &&
          scene.presentNpcs.some((n) => n.characterId === selectedNpc.characterId) && (
            <div className="absolute bottom-4 left-1/2 z-40 -translate-x-1/2 w-[92%] max-w-xl rounded-xl border border-indigo-400/40 bg-slate-950/90 px-5 py-3.5 shadow-2xl backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-indigo-300">
                    {selectedNpc.name}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      (base: {selectedNpc.base}, face: {selectedNpc.face}, slot:{" "}
                      {selectedNpc.slot.id})
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Character selected! Clicking here will enter 3-beat VN Interact Mode in Milestone 3.
                  </p>
                </div>
                <button
                  onClick={() => setSelectedNpc(null)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          )}
      </div>

      {/* Bottom Direct Travel Bar */}
      <footer className="z-30 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/95 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 mr-1">
            Locations:
          </span>
          {scene.allLocations.map((loc) => {
            const isCurrent = loc.id === scene.location.id;
            return (
              <button
                key={loc.id}
                disabled={busy || isCurrent}
                onClick={() => {
                  setSelectedNpc(null);
                  onMove(loc.id);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition cursor-pointer disabled:cursor-default ${
                  isCurrent
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-slate-800 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {loc.name}
                {!isCurrent && (
                  <span className="ml-1.5 text-[11px] text-slate-400">+10m</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="text-xs text-slate-400">
          {scene.presentNpcs.length} NPC(s) here
        </div>
      </footer>
    </div>
  );
}
