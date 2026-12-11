import { useEffect, useRef, useState } from "react";
import {
  checkLocationAccess,
  type PresentNpc,
  type RoamSceneState,
} from "@vnplayer/shared";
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
  const [navOpen, setNavOpen] = useState(false);
  const [showLockedSectors, setShowLockedSectors] = useState(false);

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
    setShowLockedSectors(false);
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
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/30" />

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
                  title={`Speak with ${npc.name}`}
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
          <div className="border border-white/15 border-l-2 border-l-cyan-400 bg-black/75 px-5 py-3 text-center font-mono text-xs tracking-wider text-neutral-300 uppercase backdrop-blur-md">
            NO OPERATORS DETECTED IN THIS SECTOR // WAIT OR RELOCATE
          </div>
        </div>
      )}

      {/* Subtle Swipe-to-Look-Around Hint on Portrait / Narrow Screens */}
      {canPan && !hasPanned && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-30 -translate-x-1/2 border border-cyan-400/40 bg-black/75 px-3.5 py-1 font-mono text-[10px] tracking-widest text-cyan-200 uppercase shadow-lg backdrop-blur-md animate-pulse">
          ← SWIPE TO PAN SECTOR →
        </div>
      )}

      {/* Click-outside Backdrop when Circular Navigation List is Open */}
      {navOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[2px]"
          onClick={() => setNavOpen(false)}
        />
      )}

      {/* Expanded Circular Location Preview List (opens above bottom-right button) */}
      {navOpen && (() => {
        const evaluated = scene.allLocations
          .filter((loc) => !loc.isPrivateRoom)
          .map((loc) => {
            const isCurrent = loc.id === scene.location.id;
            const access = checkLocationAccess(
              scene.location,
              loc,
              scene.clock.minuteOfDay
            );
            return { loc, isCurrent, access };
          });

        const reachableItems = evaluated
          .filter((item) => item.isCurrent || item.access.allowed)
          .sort((a, b) => {
            if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
            return a.loc.name.localeCompare(b.loc.name);
          });

        const lockedItems = evaluated.filter(
          (item) => !item.isCurrent && !item.access.allowed
        );

        const lockedBySector = new Map<string, typeof lockedItems>();
        for (const item of lockedItems) {
          const deck = item.loc.sector?.trim() || "OTHER SECTORS";
          const list = lockedBySector.get(deck) ?? [];
          list.push(item);
          lockedBySector.set(deck, list);
        }

        const renderNavItem = ({
          loc,
          isCurrent,
          access,
        }: (typeof evaluated)[number]) => {
          const isDisabled = busy || isCurrent || !access.allowed;
          const travelMins =
            typeof loc.travelMinutes === "number" ? loc.travelMinutes : 10;

          return (
            <button
              key={loc.id}
              type="button"
              disabled={isDisabled}
              onClick={() => {
                setNavOpen(false);
                setShowLockedSectors(false);
                onMove(loc.id);
              }}
              className={`group flex items-center gap-3 text-right transition ${
                isDisabled ? "cursor-default" : "cursor-pointer"
              }`}
            >
              {/* Location Name + Status Tag */}
              <div
                className={`border px-3 py-1.5 backdrop-blur-md transition ${
                  isCurrent
                    ? "border-cyan-400/75 bg-cyan-950/70"
                    : !access.allowed
                      ? "border-white/10 bg-black/70 opacity-60"
                      : "border-white/15 bg-black/80 group-hover:border-cyan-400/80 group-hover:bg-black/95"
                }`}
              >
                {loc.sector && (
                  <div className="font-mono text-[9px] tracking-[0.18em] text-neutral-400 uppercase">
                    {loc.sector}
                  </div>
                )}
                <div
                  className={`text-xs sm:text-sm font-semibold tracking-wide ${
                    isCurrent
                      ? "text-cyan-200"
                      : !access.allowed
                        ? "text-neutral-400"
                        : "text-white group-hover:text-cyan-200"
                  }`}
                >
                  {loc.name}
                </div>
                <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wider">
                  {isCurrent ? (
                    <span className="text-cyan-300">CURRENT SECTOR</span>
                  ) : !access.allowed ? (
                    <span className="text-amber-300/90">
                      LOCKED · {access.reason}
                    </span>
                  ) : (
                    <span className="text-neutral-400 group-hover:text-cyan-300">
                      TRAVEL +{travelMins}M
                    </span>
                  )}
                </div>
              </div>

              {/* Circular Location Image Preview */}
              <div
                className={`relative h-14 w-14 sm:h-16 sm:w-16 shrink-0 overflow-hidden rounded-full border-2 bg-black shadow-[0_6px_20px_rgba(0,0,0,0.75)] transition ${
                  isCurrent
                    ? "border-cyan-400 ring-2 ring-cyan-400/35"
                    : !access.allowed
                      ? "border-white/20 grayscale opacity-55"
                      : "border-white/40 group-hover:scale-105 group-hover:border-cyan-400"
                }`}
              >
                <img
                  src={loc.backgroundUrl}
                  alt={loc.name}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-110"
                  draggable={false}
                />
                {!access.allowed && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-amber-300">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="h-5 w-5"
                    >
                      <rect x="5" y="11" width="14" height="10" rx="1" />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </svg>
                  </div>
                )}
              </div>
            </button>
          );
        };

        return (
          <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] sm:bottom-24 right-4 sm:right-6 z-40 max-h-[68dvh] overflow-y-auto ak-scroll flex flex-col items-end gap-3 py-1 pr-0.5">
            <div className="font-mono text-[10px] tracking-[0.22em] text-cyan-300 uppercase bg-black/80 border border-white/15 px-3 py-1 backdrop-blur-md">
              {scene.location.isPrivateRoom
                ? `PRIVATE QUARTERS (${scene.location.name}) // LEAVE TO SECTOR`
                : "SECTOR NAVIGATION // DIRECT ROUTES"}
            </div>

            {reachableItems.map(renderNavItem)}

            {lockedItems.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowLockedSectors((v) => !v)}
                  className="mt-1 font-mono text-[10px] tracking-[0.2em] uppercase border border-white/15 bg-black/80 px-3 py-1.5 text-neutral-300 hover:border-cyan-400/60 hover:text-cyan-200 backdrop-blur-md transition cursor-pointer"
                >
                  {showLockedSectors
                    ? `HIDE OTHER DECKS (${lockedItems.length})`
                    : `SHOW OTHER DECKS (${lockedItems.length})`}
                </button>

                {showLockedSectors &&
                  Array.from(lockedBySector.entries()).map(([deck, items]) => (
                    <div key={deck} className="flex flex-col items-end gap-2.5 w-full">
                      <div className="font-mono text-[9px] tracking-[0.22em] text-neutral-400 uppercase bg-black/75 border-r-2 border-r-cyan-500/60 px-2.5 py-0.5 backdrop-blur-md">
                        {deck}
                      </div>
                      {items.map(renderNavItem)}
                    </div>
                  ))}
              </>
            )}
          </div>
        );
      })()}

      {/* Floating Bottom-Right Navigation Toggle Button */}
      <button
        type="button"
        disabled={busy}
        onClick={() => setNavOpen((v) => !v)}
        title={navOpen ? "Close Sector Navigation" : "Open Sector Navigation"}
        aria-label={navOpen ? "Close Sector Navigation" : "Open Sector Navigation"}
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
              MOVE
            </span>
          </>
        )}
      </button>
    </div>
  );
}
