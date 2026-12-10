import type { PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";

export interface RoamViewProps {
  scene: RoamSceneState;
  busy?: boolean;
  onMove: (targetLocationId: string) => void;
  onSelectNpc: (npc: PresentNpc) => void;
}

export function RoamView({
  scene,
  busy = false,
  onMove,
  onSelectNpc,
}: RoamViewProps) {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950">
      {/* Full-bleed Location Background */}
      <img
        src={scene.location.backgroundUrl}
        alt={scene.location.name}
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#03071a]/75 via-transparent to-[#03071a]/25" />

      {/* Present NPCs — Center-Anchored at Slot Nodes for Depth & Natural Edge Clipping */}
      <div className="absolute inset-0 overflow-hidden">
        {scene.presentNpcs.map((npc) => {
          const finalScale = npc.slot.scale * (npc.spriteScale || 1);
          const offsetY = npc.spriteOffsetY || 0;
          return (
            <button
              key={npc.characterId}
              type="button"
              onClick={() => onSelectNpc(npc)}
              style={{
                left: `${npc.slot.xPercent}%`,
                top: `${npc.slot.yPercent}%`,
                zIndex: npc.slot.zIndex + 10,
                transform: `translate(-50%, calc(-50% + ${offsetY}%)) scale(${finalScale})`,
                transformOrigin: "center center",
              }}
              className="group absolute cursor-pointer focus:outline-none transition duration-200 hover:brightness-110"
              title={`Talk to ${npc.name}`}
            >
              {/* Floating Nameplate above sprite head */}
              <div className="pointer-events-none absolute -top-2 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-slate-400/60 bg-[#050a24]/90 px-3.5 py-1 text-xs font-semibold text-white shadow-lg backdrop-blur transition-all group-hover:-translate-y-1 group-hover:border-sky-400">
                <span>{npc.name}</span>
                <span className="ml-1.5 rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-normal text-sky-200">
                  {npc.mood}
                </span>
              </div>

              {/* Square 1:1 Sprite Frame (matches 1024x1024 sprites natively) */}
              <SpriteRenderer
                characterId={npc.characterId}
                availableBases={npc.availableBases}
                availableFaces={npc.availableFaces}
                base={npc.base}
                face={npc.face}
                alt={npc.name}
                className="h-[78vh] w-[78vh] max-w-none drop-shadow-[0_14px_28px_rgba(0,0,0,0.6)]"
              />
            </button>
          );
        })}

        {scene.presentNpcs.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div className="rounded-xl border border-slate-400/30 bg-[#050a24]/80 px-5 py-3 text-sm text-slate-200 backdrop-blur">
              No one is here right now. Try waiting or moving to another location.
            </div>
          </div>
        )}
      </div>

      {/* Floating Bottom Travel Bar */}
      <footer className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 w-[94%] max-w-4xl rounded-2xl border-2 border-slate-400/60 bg-[#050a24]/88 px-5 py-3 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300 mr-1">
            Move To:
          </span>
          {scene.allLocations.map((loc) => {
            const isCurrent = loc.id === scene.location.id;
            return (
              <button
                key={loc.id}
                disabled={busy || isCurrent}
                onClick={() => onMove(loc.id)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer disabled:cursor-default ${
                  isCurrent
                    ? "bg-sky-500 text-white shadow-sm"
                    : "bg-slate-800/90 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {loc.name}
                {!isCurrent && (
                  <span className="ml-1.5 text-[10px] opacity-75">+10m</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="text-xs text-slate-300">
          {scene.presentNpcs.length > 0
            ? `${scene.presentNpcs.length} here · Click to talk`
            : "Area empty"}
        </div>
      </footer>
    </div>
  );
}
