import { useEffect, useRef, useState } from "react";
import type { PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";
import { EncounterPanel, type ListenHandler } from "./EncounterPanel.tsx";
import { Calendar } from "./Calendar.tsx";
import { Atmosphere } from "./Atmosphere.tsx";
import { LandshipMapModal } from "./LandshipMapModal.tsx";
import { Roam3DStage } from "./Roam3DStage.tsx";
import { useAssetUrl } from "../hooks/useAssetPreloader.ts";

export interface RoamViewProps {
  onChange: () => void;
  dnd: boolean;
  onListen: ListenHandler;
  scene: RoamSceneState;
  busy?: boolean;
  onMove: (targetLocationId: string) => void;
  onSelectNpc: (npc: PresentNpc) => void;
}

export function RoamView({
  dnd, onListen, onChange,
  scene,
  busy = false,
  onMove,
  onSelectNpc,
}: RoamViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const assetUrl = useAssetUrl();
  const [canPan, setCanPan] = useState(false);
  const [hasPanned, setHasPanned] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [mode3d, setMode3d] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("vnplayer.roamMode3d");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });

  const toggleMode3d = () => {
    setMode3d((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("vnplayer.roamMode3d", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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
    setNavOpen(false);
    updatePanState(true);

    const onResize = () => updatePanState(false);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [scene.location.id]);

  // Close navigation list on Escape
  useEffect(() => {
    if (!navOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setNavOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpen]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#0a0c10]">
      {mode3d ? (
        <Roam3DStage scene={scene} onSelectNpc={onSelectNpc} />
      ) : (
      /* Horizontally Scrollable 16:9 Panoramic Stage (exact anchor preservation on mobile!) */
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
            src={assetUrl(scene.location.backgroundUrl)}
            fetchPriority="high"
            alt={scene.location.name}
            className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300 select-none"
            draggable={false}
          />
          <Atmosphere location={scene.location} period={scene.clock.period} />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/30" />

          {/* Present NPCs — Center-Anchored at Slot Nodes for Depth & Natural Edge Clipping */}
          <div className="absolute inset-0 overflow-hidden">
            {scene.presentNpcs.map((npc) => {
              const finalScale = npc.slot.scale * (npc.spriteScale || 1);
              const offsetX = npc.spriteOffsetX || 0;
              const offsetY = npc.spriteOffsetY || 0;
              return (
                <div
                  key={npc.characterId}
                  style={{
                    left: `${npc.slot.xPercent}%`,
                    top: `${npc.slot.yPercent}%`,
                    zIndex: npc.slot.zIndex + 10,
                    transform: `translate(calc(-50% + ${offsetX}%), calc(-50% + ${offsetY}%)) scale(${finalScale})`,
                    transformOrigin: "center center",
                  }}
                  className="pointer-events-none absolute transition duration-200 [&:has(button:hover)]:brightness-110"
                >
                  {/* Soft Ground Shadow under character feet (scales naturally with depth) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-[1.5%] left-1/2 z-0 h-[5.5%] w-[44%] -translate-x-1/2 rounded-full bg-black/60 blur-md"
                  />

                  {/* Square 1:1 Sprite Frame (matches 1024x1024 sprites natively) */}
                  <SpriteRenderer
                    idle
                    characterId={npc.characterId}
                    availableBases={npc.availableBases}
                    availableFaces={npc.availableFaces}
                    base={npc.base}
                    face={npc.face}
                    alt={npc.name}
                    className="pointer-events-none relative z-10 h-[78dvh] w-[78dvh] max-w-none drop-shadow-[0_14px_28px_rgba(0,0,0,0.6)]"
                  />

                  {/* Narrow centered invisible hitbox over character body so transparent sprite edges never block nearby NPCs */}
                  <button
                    type="button"
                    onClick={() => onSelectNpc(npc)}
                    title={[npc.name, npc.activity].filter(Boolean).join(" · ")}
                    aria-label={`Speak with ${npc.name}`}
                    className="pointer-events-auto absolute bottom-[3%] left-1/2 z-20 h-[76%] w-[36%] -translate-x-1/2 cursor-pointer bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      )}

      {/* Empty Area Notice (centered in visible viewport) */}
      {scene.presentNpcs.length === 0 && (
        <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center px-6">
          <div className="border border-white/15 border-l-2 border-l-cyan-400 bg-black/75 px-5 py-3 text-center font-mono text-xs tracking-wider text-neutral-300 uppercase backdrop-blur-md">
            NO OPERATORS DETECTED IN THIS SECTOR // WAIT OR RELOCATE
          </div>
        </div>
      )}

      {/* Subtle Swipe-to-Look-Around Hint on Portrait / Narrow Screens */}
      {!mode3d && canPan && !hasPanned && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-30 -translate-x-1/2 border border-cyan-400/40 bg-black/75 px-3.5 py-1 font-mono text-[10px] tracking-widest text-cyan-200 uppercase shadow-lg backdrop-blur-md animate-pulse">
          ← SWIPE TO PAN SECTOR →
        </div>
      )}

      {/* Multi-Deck Rhodes Island Landship Tactical Map Modal */}
      {!navOpen && !busy && <div className="fixed bottom-24 right-4 z-30 max-w-[90vw]">
        <Calendar key={scene.saveId} thai={scene.responseLanguage === "th"} reminder={scene.reminder}
          onMove={onMove} onChange={onChange} />
      </div>}
      {!navOpen && !dnd && <EncounterPanel key={scene.saveId + ":" + scene.location.id}
        scene={scene} disabled={busy} onListen={onListen} />}
      <LandshipMapModal
        open={navOpen}
        scene={scene}
        busy={busy}
        onMove={onMove}
        onClose={() => setNavOpen(false)}
      />

      {/* Floating Bottom-Right 3D/2D Mode Toggle Button */}
      <button
        type="button"
        disabled={busy}
        onClick={toggleMode3d}
        title={mode3d ? "Switch to 2D AVG Roam" : "Switch to 3D Spine SD Roam"}
        aria-label={mode3d ? "Switch to 2D AVG Roam" : "Switch to 3D Spine SD Roam"}
        className={`fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-6 right-22 sm:right-24 z-40 flex h-14 w-14 sm:h-15 sm:w-15 flex-col items-center justify-center rounded-full border-2 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)] transition cursor-pointer disabled:opacity-50 ${
          mode3d
            ? "border-cyan-400 bg-cyan-950/90 text-cyan-200 hover:bg-cyan-900/95"
            : "border-white/30 bg-black/80 text-white hover:border-cyan-400 hover:bg-black/95 hover:text-cyan-200"
        }`}
      >
        <span className="font-mono text-xs font-bold tracking-wider uppercase">
          {mode3d ? "3D" : "2D"}
        </span>
        <span className="mt-0.5 font-mono text-[8px] font-bold tracking-[0.14em] uppercase opacity-80">
          {mode3d ? "SD" : "AVG"}
        </span>
      </button>

      {/* Floating Bottom-Right Map Navigation Toggle Button */}
      <button
        type="button"
        disabled={busy}
        onClick={() => setNavOpen((v) => !v)}
        title={navOpen ? "Close Landship Map" : "Open Landship Map"}
        aria-label={navOpen ? "Close Landship Map" : "Open Landship Map"}
        className={`fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-6 right-4 sm:right-6 z-40 flex h-14 w-14 sm:h-15 sm:w-15 flex-col items-center justify-center rounded-full border-2 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)] transition cursor-pointer disabled:opacity-50 ${
          navOpen
            ? "border-cyan-400 bg-cyan-950/90 text-cyan-200"
            : "border-white/30 bg-black/80 text-white hover:border-cyan-400 hover:bg-black/95 hover:text-cyan-200"
        }`}
      >
        {navOpen ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
            className="h-5 w-5"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        ) : (
          <>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="square"
              strokeLinejoin="miter"
              className="h-5 w-5"
            >
              <polygon points="3 11 22 2 13 21 11 13 3 11" />
            </svg>
            <span className="mt-0.5 font-mono text-[8px] font-bold tracking-[0.16em] uppercase">
              MAP
            </span>
          </>
        )}
      </button>
    </div>
  );
}
