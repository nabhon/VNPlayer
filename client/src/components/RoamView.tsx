import { useEffect, useRef, useState } from "react";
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canPan, setCanPan] = useState(false);
  const [hasPanned, setHasPanned] = useState(false);

  // Center the 16:9 panoramic canvas when entering a location on narrow/portrait screens
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const updatePanState = (center: boolean) => {
      const scrollable = el.scrollWidth > el.clientWidth + 8;
      setCanPan(scrollable);
      if (scrollable && center) {
        el.scrollLeft = Math.round((el.scrollWidth - el.clientWidth) / 2);
      }
    };

    setHasPanned(false);
    updatePanState(true);

    const onResize = () => updatePanState(false);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [scene.location.id]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950">
      {/* Horizontally Scrollable 16:9 Panoramic Stage (exact anchor preservation on mobile!) */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (canPan && !hasPanned) setHasPanned(true);
        }}
        className="h-full w-full overflow-x-auto overflow-y-hidden no-scrollbar touch-pan-x"
      >
        <div
          style={{ width: "max(100vw, calc(100dvh * 16 / 9))" }}
          className="relative h-full overflow-hidden"
        >
          {/* Full-bleed Location Background */}
          <img
            src={scene.location.backgroundUrl}
            alt={scene.location.name}
            className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300 select-none"
            draggable={false}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#03071a]/75 via-transparent to-[#03071a]/25" />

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
                  {/* Soft Ground Shadow under character feet (scales naturally with depth) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-[1.5%] left-1/2 z-0 h-[5.5%] w-[44%] -translate-x-1/2 rounded-full bg-black/60 blur-md"
                  />

                  {/* Square 1:1 Sprite Frame (matches 1024x1024 sprites natively) */}
                  <SpriteRenderer
                    characterId={npc.characterId}
                    availableBases={npc.availableBases}
                    availableFaces={npc.availableFaces}
                    base={npc.base}
                    face={npc.face}
                    alt={npc.name}
                    className="relative z-10 h-[78dvh] w-[78dvh] max-w-none drop-shadow-[0_14px_28px_rgba(0,0,0,0.6)]"
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Empty Area Notice (centered in visible viewport) */}
      {scene.presentNpcs.length === 0 && (
        <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center px-6">
          <div className="rounded-xl border border-slate-400/30 bg-[#050a24]/80 px-5 py-3 text-center text-sm text-slate-200 backdrop-blur">
            No one is here right now. Try waiting or moving to another location.
          </div>
        </div>
      )}

      {/* Subtle Swipe-to-Look-Around Hint on Portrait / Narrow Screens */}
      {canPan && !hasPanned && (
        <div className="pointer-events-none fixed bottom-24 sm:bottom-24 left-1/2 z-30 -translate-x-1/2 rounded-full border border-sky-400/40 bg-[#050a24]/80 px-3.5 py-1 text-[11px] font-medium text-sky-200 shadow-lg backdrop-blur-md animate-pulse">
          ← Swipe to look around →
        </div>
      )}

      {/* Floating Bottom Travel Bar (single-row horizontal scroll on mobile, wrap on desktop) */}
      <footer className="fixed bottom-3 sm:bottom-5 left-1/2 z-40 -translate-x-1/2 w-[95%] sm:w-[94%] max-w-4xl rounded-2xl border-2 border-slate-400/60 bg-[#050a24]/88 px-3.5 sm:px-5 pt-2.5 sm:pt-3 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:pb-3 shadow-2xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-sky-300 mr-0.5 sm:mr-1">
            Move:
          </span>
          {scene.allLocations.map((loc) => {
            const isCurrent = loc.id === scene.location.id;
            return (
              <button
                key={loc.id}
                disabled={busy || isCurrent}
                onClick={() => onMove(loc.id)}
                className={`shrink-0 rounded-lg px-3 sm:px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer disabled:cursor-default ${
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
        <div className="hidden sm:block shrink-0 text-xs text-slate-300">
          {scene.presentNpcs.length > 0
            ? `${scene.presentNpcs.length} here · Click to talk`
            : "Area empty"}
        </div>
      </footer>
    </div>
  );
}
