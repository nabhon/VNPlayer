import { useAssetUrl } from "../hooks/useAssetPreloader.ts";
import { assets } from "../services/assetManager.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  checkLocationAccess,
  findLocationRoute,
  type CharacterDirectoryEntry,
  type LoadedLocation,
  type LocationRouteResult,
  type RoamSceneState,
} from "@vnplayer/shared";

export interface LandshipMapModalProps {
  open: boolean;
  scene: RoamSceneState;
  busy?: boolean;
  mode?: "travel" | "suggest";
  chatParticipantIds?: readonly string[];
  onMove: (targetLocationId: string) => void;
  onClose: () => void;
}

const DECK_ORDER = [
  "UPPER DECK",
  "CENTRAL DECK",
  "RESIDENTIAL & MEDICAL",
  "LOWER DECK",
];

interface DeckRow {
  deckName: string;
  locations: LoadedLocation[];
}

interface MapEdge {
  key: string;
  fromId: string;
  toId: string;
  sameDeck: boolean;
  fromCol: number;
  toCol: number;
}

interface NodeCoord {
  x: number;
  y: number;
}

function buildAdjacencyMap(
  locations: readonly LoadedLocation[]
): Map<string, Set<string>> {
  const validIds = new Set(locations.map((l) => l.id));
  const adj = new Map<string, Set<string>>();
  for (const loc of locations) {
    if (!adj.has(loc.id)) adj.set(loc.id, new Set());
    for (const targetId of loc.connectedLocationIds ?? []) {
      if (!validIds.has(targetId) || targetId === loc.id) continue;
      adj.get(loc.id)!.add(targetId);
      if (!adj.has(targetId)) adj.set(targetId, new Set());
      adj.get(targetId)!.add(loc.id);
    }
  }
  return adj;
}

function organizeDeckRows(
  locations: readonly LoadedLocation[],
  adj: Map<string, Set<string>>
): DeckRow[] {
  const byDeck = new Map<string, LoadedLocation[]>();
  const locDeck = new Map<string, string>();

  for (const loc of locations) {
    const deck = (loc.sector?.trim() || "OTHER SECTORS").toUpperCase();
    locDeck.set(loc.id, deck);
    const list = byDeck.get(deck) ?? [];
    list.push(loc);
    byDeck.set(deck, list);
  }

  const orderedDeckNames = Array.from(byDeck.keys()).sort((a, b) => {
    const ia = DECK_ORDER.indexOf(a);
    const ib = DECK_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  return orderedDeckNames.map((deckName) => {
    const group = [...(byDeck.get(deckName) ?? [])];
    if (group.length <= 2) {
      return { deckName, locations: group };
    }

    // Score each room to find the primary corridor/hub for this deck
    const scoreHub = (loc: LoadedLocation): number => {
      const neighbors = adj.get(loc.id) ?? new Set<string>();
      let crossDeck = 0;
      for (const nId of neighbors) {
        if (locDeck.get(nId) !== deckName) crossDeck += 1;
      }
      const corridorBonus = loc.id.includes("corridor") ? 5 : 0;
      return crossDeck * 10 + neighbors.size + corridorBonus;
    };

    group.sort((a, b) => scoreHub(b) - scoreHub(a) || a.name.localeCompare(b.name));
    const hub = group[0]!;
    const others = group.slice(1).sort((a, b) => a.name.localeCompare(b.name));

    // Keep intra-deck connected pairs adjacent to reduce crossing lines
    const orderedOthers: LoadedLocation[] = [];
    const placed = new Set<string>();
    for (const loc of others) {
      if (placed.has(loc.id)) continue;
      orderedOthers.push(loc);
      placed.add(loc.id);
      const neighbors = adj.get(loc.id) ?? new Set<string>();
      for (const other of others) {
        if (!placed.has(other.id) && neighbors.has(other.id)) {
          orderedOthers.push(other);
          placed.add(other.id);
        }
      }
    }

    // Place hub in the center column of the deck row
    const mid = Math.floor(orderedOthers.length / 2);
    const arranged = [
      ...orderedOthers.slice(0, mid),
      hub,
      ...orderedOthers.slice(mid),
    ];

    return { deckName, locations: arranged };
  });
}

export function LandshipMapModal({
  open,
  scene,
  busy = false,
  mode = "travel",
  chatParticipantIds,
  onMove,
  onClose,
}: LandshipMapModalProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [coords, setCoords] = useState<Record<string, NodeCoord>>({});
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: 760,
    h: 520,
  });
  const [fitMode, setFitMode] = useState(false);
  const [fitScale, setFitScale] = useState(1);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [operatorsByLoc, setOperatorsByLoc] = useState<
    Record<string, CharacterDirectoryEntry[]>
  >({});

  const publicLocations = useMemo(
    () => scene.allLocations.filter((l) => !l.isPrivateRoom),
    [scene.allLocations]
  );

  const privateRoomDestinations = useMemo(() => {
    if (mode !== "suggest" || !chatParticipantIds?.length) return [];
    const ownerSet = new Set(chatParticipantIds);
    return scene.allLocations.filter(
      (l) => Boolean(l.isPrivateRoom) && Boolean(l.ownerCharacterId) && ownerSet.has(l.ownerCharacterId!)
    );
  }, [mode, chatParticipantIds, scene.allLocations]);

  const locationById = useMemo(() => {
    const map = new Map<string, LoadedLocation>();
    for (const loc of publicLocations) map.set(loc.id, loc);
    return map;
  }, [publicLocations]);

  const privateRoomById = useMemo(() => {
    const map = new Map<string, LoadedLocation>();
    for (const loc of privateRoomDestinations) map.set(loc.id, loc);
    return map;
  }, [privateRoomDestinations]);

  const adjacency = useMemo(
    () => buildAdjacencyMap(publicLocations),
    [publicLocations]
  );

  const deckRows = useMemo(
    () => organizeDeckRows(publicLocations, adjacency),
    [publicLocations, adjacency]
  );

  const nodeGridPos = useMemo(() => {
    const pos = new Map<string, { row: number; col: number }>();
    deckRows.forEach((r, rowIdx) => {
      r.locations.forEach((loc, colIdx) => {
        pos.set(loc.id, { row: rowIdx, col: colIdx });
      });
    });
    return pos;
  }, [deckRows]);

  const edges = useMemo<MapEdge[]>(() => {
    const seen = new Set<string>();
    const list: MapEdge[] = [];
    for (const loc of publicLocations) {
      for (const targetId of loc.connectedLocationIds ?? []) {
        if (!locationById.has(targetId) || targetId === loc.id) continue;
        const [a, b] = loc.id < targetId ? [loc.id, targetId] : [targetId, loc.id];
        const key = `${a}__${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const posA = nodeGridPos.get(a);
        const posB = nodeGridPos.get(b);
        list.push({
          key,
          fromId: a,
          toId: b,
          sameDeck: Boolean(posA && posB && posA.row === posB.row),
          fromCol: posA?.col ?? 0,
          toCol: posB?.col ?? 0,
        });
      }
    }
    return list;
  }, [publicLocations, locationById, nodeGridPos]);

  const accessById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof checkLocationAccess>>();
    for (const loc of publicLocations) {
      map.set(
        loc.id,
        checkLocationAccess(scene.location, loc, scene.clock.minuteOfDay)
      );
    }
    return map;
  }, [publicLocations, scene.location, scene.clock.minuteOfDay]);

  const routeById = useMemo(() => {
    const map = new Map<string, LocationRouteResult | null>();
    for (const loc of publicLocations) {
      map.set(
        loc.id,
        findLocationRoute(
          scene.location,
          loc,
          publicLocations,
          scene.clock.minuteOfDay
        )
      );
    }
    return map;
  }, [publicLocations, scene.location, scene.clock.minuteOfDay]);

  const activeScale = fitMode ? fitScale : 1;

  // Fetch operator directory when modal opens so nodes show live operator presence
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/world/characters")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { characters?: CharacterDirectoryEntry[] } | null) => {
        if (cancelled || !data?.characters) return;
        const grouped: Record<string, CharacterDirectoryEntry[]> = {};
        for (const ch of data.characters) {
          if (!ch.currentLocationId || ch.isInPrivateRoom) continue;
          const list = grouped[ch.currentLocationId] ?? [];
          list.push(ch);
          grouped[ch.currentLocationId] = list;
        }
        setOperatorsByLoc(grouped);
      })
      .catch(() => {
        // Non-fatal if directory fetch fails
      });
    return () => {
      cancelled = true;
    };
  }, [open, scene.clock.day, scene.clock.minuteOfDay, scene.location.id]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Reset inspected node on open/close
  useEffect(() => {
    if (!open) {
      setInspectedId(null);
      setFitMode(false);
    }
  }, [open]);

  const measureLayout = useCallback(() => {
    const canvas = canvasRef.current;
    const scroller = scrollContainerRef.current;
    if (!canvas) return;

    const canvasRect = canvas.getBoundingClientRect();
    const scale = activeScale > 0 ? activeScale : 1;
    const unscaledW = canvas.offsetWidth || canvasRect.width / scale;
    const unscaledH = canvas.offsetHeight || canvasRect.height / scale;

    setCanvasSize({ w: Math.max(1, unscaledW), h: Math.max(1, unscaledH) });

    if (scroller && unscaledW > 0) {
      const availW = Math.max(240, scroller.clientWidth - 20);
      const availH = Math.max(240, scroller.clientHeight - 20);
      const nextFit = Math.min(1, availW / unscaledW, availH / unscaledH);
      setFitScale(Math.max(0.38, Number(nextFit.toFixed(3))));
    }

    const nextCoords: Record<string, NodeCoord> = {};
    for (const loc of publicLocations) {
      const btn = nodeRefs.current[loc.id];
      if (!btn) continue;
      const r = btn.getBoundingClientRect();
      nextCoords[loc.id] = {
        x: (r.left - canvasRect.left + r.width / 2) / scale,
        y: (r.top - canvasRect.top + r.height / 2) / scale,
      };
    }
    setCoords(nextCoords);
  }, [activeScale, publicLocations]);

  useLayoutEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(measureLayout);
    const canvas = canvasRef.current;
    const scroller = scrollContainerRef.current;
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measureLayout())
        : null;
    if (observer && canvas) observer.observe(canvas);
    if (observer && scroller) observer.observe(scroller);
    window.addEventListener("resize", measureLayout);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", measureLayout);
    };
  }, [open, measureLayout, deckRows.length]);

  // Auto-center current location in scroll container when opening on narrow/mobile screens
  useEffect(() => {
    if (!open || fitMode) return;
    const timer = window.setTimeout(() => {
      const scroller = scrollContainerRef.current;
      const currentBtn = nodeRefs.current[scene.location.id];
      if (!scroller || !currentBtn) return;
      const sRect = scroller.getBoundingClientRect();
      const bRect = currentBtn.getBoundingClientRect();
      const targetLeft =
        scroller.scrollLeft + (bRect.left - sRect.left) - sRect.width / 2 + bRect.width / 2;
      const targetTop =
        scroller.scrollTop + (bRect.top - sRect.top) - sRect.height / 2 + bRect.height / 2;
      scroller.scrollTo({
        left: Math.max(0, targetLeft),
        top: Math.max(0, targetTop),
        behavior: "smooth",
      });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open, fitMode, scene.location.id]);

  // Shortest route from current location to hovered/tapped location
  const inspectedRoute = useMemo(() => {
    if (!inspectedId || scene.location.isPrivateRoom) return null;
    return routeById.get(inspectedId) ?? null;
  }, [inspectedId, routeById, scene.location.isPrivateRoom]);
  const shortestPath = inspectedRoute?.path ?? null;

  const pathEdgeKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!shortestPath || shortestPath.length < 2) return keys;
    for (let i = 0; i < shortestPath.length - 1; i++) {
      const a = shortestPath[i]!;
      const b = shortestPath[i + 1]!;
      const [u, v] = a < b ? [a, b] : [b, a];
      keys.add(`${u}__${v}`);
    }
    return keys;
  }, [shortestPath]);

  const inspectedLocation = inspectedId
    ? locationById.get(inspectedId) ?? privateRoomById.get(inspectedId) ?? null
    : null;
  const assetUrl = useAssetUrl();
  useEffect(() => {
    if (!open || !inspectedLocation?.backgroundUrl) return;
    const timer = window.setTimeout(() => {
      void assets.load(assetUrl(inspectedLocation.backgroundUrl), "next", true);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [open, inspectedLocation, assetUrl]);
  const inspectedOperators = inspectedId ? operatorsByLoc[inspectedId] ?? [] : [];

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Tactical Blueprint Modal */}
      <div className="relative z-10 flex h-[92dvh] sm:h-[88dvh] w-full max-w-6xl flex-col overflow-hidden border border-cyan-400/35 bg-[#090d14]/95 shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black/60 px-3.5 py-2.5 sm:px-5 sm:py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
              <h2 className="font-mono text-xs sm:text-sm font-semibold tracking-[0.2em] text-cyan-200 uppercase truncate">
                {mode === "suggest"
                  ? "PRTS // SUGGEST DESTINATION"
                  : "PRTS // RHODES ISLAND LANDSHIP MAP"}
              </h2>
            </div>
            <div className="mt-0.5 font-mono text-[10px] tracking-wider text-neutral-400 uppercase truncate">
              {mode === "suggest"
                ? `CURRENT: ${scene.location.name}${scene.location.sector ? ` · ${scene.location.sector}` : ""} — PICK A LOCATION TO SUGGEST MOVING`
                : scene.location.isPrivateRoom
                  ? `PRIVATE QUARTERS (${scene.location.name}) — SELECT ANY DECK TO EXIT`
                  : `CURRENT: ${scene.location.name}${scene.location.sector ? ` · ${scene.location.sector}` : ""}`}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Compact Legend (desktop) */}
            <div className="hidden lg:flex items-center gap-3 mr-2 font-mono text-[10px] tracking-wider text-neutral-400 uppercase">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-cyan-400" />
                Current
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Direct
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400/80" />
                Multi-Hop
              </span>
            </div>

            {/* Mobile / Compact Fit Toggle */}
            <button
              type="button"
              onClick={() => setFitMode((v) => !v)}
              className={`border px-2.5 py-1 font-mono text-[10px] tracking-widest uppercase transition cursor-pointer ${
                fitMode
                  ? "border-cyan-400/80 bg-cyan-950/70 text-cyan-200"
                  : "border-white/20 bg-white/5 text-neutral-300 hover:border-cyan-400/60 hover:text-white"
              }`}
              title="Toggle Fit-to-Screen vs 100% Pan View"
            >
              {fitMode ? "100% PAN" : "FIT MAP"}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Landship Map"
              className="flex h-8 w-8 items-center justify-center border border-white/15 bg-white/5 text-neutral-300 transition hover:border-rose-400/60 hover:text-rose-200 cursor-pointer"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="h-4 w-4"
              >
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable / Scalable Blueprint Canvas */}
        <div
          ref={scrollContainerRef}
          className="relative flex-1 overflow-auto ak-scroll bg-[radial-gradient(circle_at_50%_20%,rgba(34,211,238,0.08),transparent_60%),linear-gradient(rgba(255,255,255,0.025)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.025)_1px,transparent_1px)] bg-[length:100%_100%,28px_28px,28px_28px] p-3 sm:p-5"
        >
          <div
            style={
              fitMode
                ? {
                    width: `${canvasSize.w * activeScale}px`,
                    height: `${canvasSize.h * activeScale}px`,
                    margin: "0 auto",
                  }
                : undefined
            }
          >
            <div
              ref={canvasRef}
              style={
                fitMode
                  ? {
                      transform: `scale(${activeScale})`,
                      transformOrigin: "top left",
                      width: `${canvasSize.w}px`,
                    }
                  : undefined
              }
              className="relative mx-auto flex min-w-[760px] max-w-[1040px] flex-col gap-5 sm:gap-7 py-2"
            >
              {/* SVG Connection Layer (behind room cards) */}
              <svg
                aria-hidden="true"
                width={canvasSize.w}
                height={canvasSize.h}
                viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
                className="pointer-events-none absolute inset-0 z-0 overflow-visible"
              >
                {edges.map((edge) => {
                  const p1 = coords[edge.fromId];
                  const p2 = coords[edge.toId];
                  if (!p1 || !p2) return null;

                  const touchesCurrent =
                    !scene.location.isPrivateRoom &&
                    (edge.fromId === scene.location.id ||
                      edge.toId === scene.location.id);
                  const isOnInspectedPath = pathEdgeKeys.has(edge.key);
                  const touchesInspected =
                    Boolean(inspectedId) &&
                    (edge.fromId === inspectedId || edge.toId === inspectedId);

                  // Compute clean SVG path
                  let d: string;
                  if (edge.sameDeck) {
                    const colGap = Math.abs(edge.fromCol - edge.toCol);
                    if (colGap <= 1) {
                      d = `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;
                    } else {
                      // Gentle bottom arc when connecting non-adjacent rooms on the same deck
                      const midX = (p1.x + p2.x) / 2;
                      const arcY = Math.max(p1.y, p2.y) + 46;
                      d = `M ${p1.x} ${p1.y} Q ${midX} ${arcY} ${p2.x} ${p2.y}`;
                    }
                  } else {
                    // Vertical / inter-deck elevator shaft S-curve
                    const midY = (p1.y + p2.y) / 2;
                    d = `M ${p1.x} ${p1.y} C ${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${p2.y}`;
                  }

                  let stroke = "rgba(148, 163, 184, 0.28)";
                  let strokeWidth = edge.sameDeck ? 2 : 2.5;
                  let dash: string | undefined = edge.sameDeck ? undefined : "6 4";

                  if (isOnInspectedPath) {
                    stroke = "#fbbf24";
                    strokeWidth = 3.5;
                    dash = undefined;
                  } else if (touchesCurrent) {
                    stroke = "#22d3ee";
                    strokeWidth = 3;
                    dash = undefined;
                  } else if (touchesInspected) {
                    stroke = "rgba(34, 211, 238, 0.65)";
                    strokeWidth = 2.5;
                  }

                  return (
                    <path
                      key={edge.key}
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={dash}
                      strokeLinecap="round"
                      className="transition-colors duration-200"
                    />
                  );
                })}
              </svg>

              {/* Private Quarters Section (Suggest Mode — active chat operator rooms) */}
              {privateRoomDestinations.length > 0 && (
                <div className="relative z-10 flex flex-col gap-2.5 border border-amber-400/30 bg-amber-950/15 px-3 py-3 sm:px-4 sm:py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="border border-amber-400/60 bg-amber-950/70 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-widest text-amber-300">
                        PVT
                      </span>
                      <span className="font-mono text-[10px] sm:text-[11px] font-semibold tracking-[0.2em] text-amber-200 uppercase">
                        PRIVATE QUARTERS // INVITE-ONLY
                      </span>
                    </div>
                    <span className="font-mono text-[9px] tracking-widest text-amber-300/70 uppercase">
                      REQUIRES AGREEMENT
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3 sm:gap-4">
                    {privateRoomDestinations.map((loc) => {
                      const isCurrent = loc.id === scene.location.id;
                      const isInspected = inspectedId === loc.id;
                      return (
                        <button
                          key={loc.id}
                          type="button"
                          disabled={busy || isCurrent}
                          onMouseEnter={() => setInspectedId(loc.id)}
                          onFocus={() => setInspectedId(loc.id)}
                          onClick={() => {
                            if (!isCurrent) {
                              onClose();
                              onMove(loc.id);
                            }
                          }}
                          className={`group relative flex w-full max-w-[178px] flex-col overflow-hidden border text-left transition duration-200 ${
                            isCurrent
                              ? "border-cyan-400 bg-cyan-950/65 shadow-[0_0_22px_rgba(34,211,238,0.35)] cursor-default"
                              : isInspected
                                ? "border-amber-300 bg-[#1a140a]/95 shadow-[0_0_18px_rgba(251,191,36,0.28)] cursor-pointer"
                                : "border-amber-400/50 bg-[#14110b]/95 hover:border-amber-300 hover:bg-[#1a140a] cursor-pointer"
                          }`}
                        >
                          <div className="relative h-14 sm:h-16 w-full overflow-hidden bg-black">
                            <img
                              src={assetUrl(loc.backgroundUrl)}
                              loading="lazy"
                              decoding="async"
                              alt={loc.name}
                              draggable={false}
                              className={`h-full w-full object-cover transition duration-300 ${
                                isCurrent
                                  ? "brightness-100"
                                  : "brightness-85 group-hover:scale-105 group-hover:brightness-105"
                              }`}
                            />
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                            <div className="absolute top-1 left-1 flex items-center gap-1">
                              {isCurrent ? (
                                <span className="bg-cyan-400 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-black uppercase">
                                  HERE
                                </span>
                              ) : (
                                <span className="bg-amber-400/90 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-black uppercase">
                                  INVITE ONLY
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-1 flex-col justify-between px-2 py-1.5">
                            <div
                              className={`text-[11px] sm:text-xs font-semibold leading-tight line-clamp-2 ${
                                isCurrent
                                  ? "text-cyan-200"
                                  : "text-amber-100 group-hover:text-amber-200"
                              }`}
                            >
                              {loc.name}
                            </div>
                            <div className="mt-0.5 font-mono text-[8px] tracking-widest text-amber-300/80 uppercase">
                              ASK OPERATOR
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Deck Rows */}
              {deckRows.map((row, rowIdx) => (
                <div
                  key={row.deckName}
                  className="relative z-10 flex flex-col gap-2.5 border border-white/10 bg-black/35 px-3 py-3 sm:px-4 sm:py-3.5"
                >
                  {/* Deck Label Strip */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="border border-cyan-400/50 bg-cyan-950/60 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-widest text-cyan-300">
                        L{rowIdx + 1}
                      </span>
                      <span className="font-mono text-[10px] sm:text-[11px] font-semibold tracking-[0.2em] text-neutral-300 uppercase">
                        {row.deckName}
                      </span>
                    </div>
                    <span className="font-mono text-[9px] tracking-widest text-neutral-500 uppercase">
                      {row.locations.length} SECTORS
                    </span>
                  </div>

                  {/* Rooms in this Deck Row */}
                  <div
                    className="grid gap-3 sm:gap-4 items-stretch justify-items-center"
                    style={{
                      gridTemplateColumns: `repeat(${row.locations.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {row.locations.map((loc) => {
                      const isCurrent = loc.id === scene.location.id;
                      const access = accessById.get(loc.id) ?? { allowed: false };
                      const route = routeById.get(loc.id) ?? null;
                      const isDirect = !isCurrent && access.allowed;
                      const isMultiHop = !isCurrent && !isDirect && Boolean(route);
                      const canTravel = isDirect || isMultiHop;
                      const isInspected = inspectedId === loc.id;
                      const isOnPath = Boolean(shortestPath?.includes(loc.id));
                      const opsHere = operatorsByLoc[loc.id] ?? [];
                      const travelMins =
                        route?.totalMinutes ??
                        (typeof loc.travelMinutes === "number"
                          ? loc.travelMinutes
                          : 10);

                      return (
                        <button
                          key={loc.id}
                          ref={(el) => {
                            nodeRefs.current[loc.id] = el;
                          }}
                          type="button"
                          disabled={busy || isCurrent}
                          onMouseEnter={() => setInspectedId(loc.id)}
                          onFocus={() => setInspectedId(loc.id)}
                          onClick={() => {
                            if (canTravel) {
                              onClose();
                              onMove(loc.id);
                            } else {
                              setInspectedId(loc.id);
                            }
                          }}
                          className={`group relative flex w-full max-w-[178px] flex-col overflow-hidden border text-left transition duration-200 ${
                            isCurrent
                              ? "border-cyan-400 bg-cyan-950/65 shadow-[0_0_22px_rgba(34,211,238,0.35)] cursor-default"
                              : isDirect
                                ? "border-emerald-400/60 bg-[#0d141f]/95 hover:border-cyan-300 hover:bg-[#111c2b] hover:shadow-[0_0_18px_rgba(34,211,238,0.28)] cursor-pointer"
                                : isMultiHop
                                  ? isOnPath || isInspected
                                    ? "border-amber-400/85 bg-[#19150b]/95 shadow-[0_0_16px_rgba(251,191,36,0.22)] cursor-pointer"
                                    : "border-white/20 bg-black/80 hover:border-amber-400/75 hover:bg-[#14120c]/95 cursor-pointer"
                                  : "border-white/10 bg-black/65 opacity-55 cursor-default"
                          }`}
                        >
                          {/* Room Thumbnail */}
                          <div className="relative h-14 sm:h-16 w-full overflow-hidden bg-black">
                            <img
                              src={assetUrl(loc.backgroundUrl)}
                              loading="lazy"
                              decoding="async"
                              alt={loc.name}
                              draggable={false}
                              className={`h-full w-full object-cover transition duration-300 ${
                                isCurrent
                                  ? "brightness-100"
                                  : isDirect
                                    ? "brightness-90 group-hover:scale-105 group-hover:brightness-105"
                                    : isMultiHop
                                      ? "brightness-75 group-hover:scale-105 group-hover:brightness-95"
                                      : "grayscale brightness-50"
                              }`}
                            />
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />

                            {/* Top-left Status Badge */}
                            <div className="absolute top-1 left-1 flex items-center gap-1">
                              {isCurrent ? (
                                <span className="bg-cyan-400 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-black uppercase">
                                  HERE
                                </span>
                              ) : isDirect ? (
                                <span className="bg-emerald-500/90 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-black uppercase">
                                  +{travelMins}M
                                </span>
                              ) : isMultiHop ? (
                                <span className="bg-amber-400/90 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-black uppercase">
                                  +{travelMins}M
                                </span>
                              ) : (
                                <span className="bg-black/80 border border-white/15 px-1.5 py-0.5 font-mono text-[8px] tracking-wider text-neutral-400 uppercase">
                                  LOCKED
                                </span>
                              )}
                            </div>

                            {/* Top-right Operator Presence Pip */}
                            {opsHere.length > 0 && (
                              <span
                                title={opsHere.map((o) => o.name).join(", ")}
                                className="absolute top-1 right-1 bg-black/80 border border-cyan-400/60 px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-cyan-200"
                              >
                                {opsHere.length} OP{opsHere.length > 1 ? "S" : ""}
                              </span>
                            )}
                          </div>

                          {/* Room Name Footer */}
                          <div className="flex flex-1 flex-col justify-between px-2 py-1.5">
                            <div
                              className={`text-[11px] sm:text-xs font-semibold leading-tight line-clamp-2 ${
                                isCurrent
                                  ? "text-cyan-200"
                                  : isDirect
                                    ? "text-white group-hover:text-cyan-200"
                                    : isMultiHop
                                      ? "text-neutral-200 group-hover:text-amber-200"
                                      : "text-neutral-500"
                              }`}
                            >
                              {loc.name}
                            </div>
                            {loc.isRestLocation && (
                              <div className="mt-0.5 font-mono text-[8px] tracking-widest text-emerald-300/80 uppercase">
                                REST SECTOR
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Route & Sector Details Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/80 px-3.5 py-2.5 sm:px-5">
          {inspectedLocation ? (
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-semibold text-white">
                  {inspectedLocation.name}
                </span>
                {inspectedOperators.length > 0 && (
                  <span className="font-mono text-[10px] text-cyan-300 uppercase tracking-wider">
                    · Present: {inspectedOperators.map((o) => o.name).join(", ")}
                  </span>
                )}
              </div>
              <div className="mt-0.5 font-mono text-[10px] tracking-wider text-neutral-400 truncate">
                {inspectedLocation.id === scene.location.id ? (
                  <span className="text-cyan-300">YOU ARE CURRENTLY IN THIS SECTOR</span>
                ) : inspectedLocation.isPrivateRoom ? (
                  <span className="text-amber-300">
                    PRIVATE QUARTERS — OPERATOR WILL DECIDE WHETHER TO INVITE YOU IN
                  </span>
                ) : inspectedRoute && inspectedRoute.path.length > 1 ? (
                  <span className={accessById.get(inspectedLocation.id)?.allowed ? "text-emerald-300" : "text-amber-300"}>
                    ROUTE (+{inspectedRoute.totalMinutes}M):{" "}
                    {inspectedRoute.path
                      .map((id) => locationById.get(id)?.name ?? id)
                      .join(" → ")}
                  </span>
                ) : (
                  <span>{accessById.get(inspectedLocation.id)?.reason ?? "UNREACHABLE"}</span>
                )}
              </div>
            </div>
          ) : (
            <div className="font-mono text-[10px] tracking-wider text-neutral-400 uppercase">
              {mode === "suggest"
                ? "CLICK ANY CONNECTED SECTOR OR PRIVATE ROOM TO SUGGEST MOVING IN CHAT"
                : "CLICK ANY CONNECTED SECTOR TO TRAVEL — TIME COST SCALES AUTOMATICALLY ALONG THE ROUTE"}
            </div>
          )}

          {inspectedLocation &&
            inspectedLocation.id !== scene.location.id &&
            (inspectedLocation.isPrivateRoom ||
              accessById.get(inspectedLocation.id)?.allowed ||
              Boolean(routeById.get(inspectedLocation.id))) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onClose();
                  onMove(inspectedLocation.id);
                }}
                className="shrink-0 border border-cyan-400 bg-cyan-950/80 px-3.5 py-1.5 font-mono text-[10px] font-semibold tracking-widest text-cyan-100 uppercase hover:bg-cyan-900 cursor-pointer disabled:opacity-50"
              >
                {inspectedLocation.isPrivateRoom
                  ? "ASK TO VISIT"
                  : mode === "suggest"
                    ? `SUGGEST MOVE (+${routeById.get(inspectedLocation.id)?.totalMinutes ?? inspectedLocation.travelMinutes ?? 10}M)`
                    : `TRAVEL (+${routeById.get(inspectedLocation.id)?.totalMinutes ?? inspectedLocation.travelMinutes ?? 10}M)`}
              </button>
            )}
        </div>
      </div>
    </div>
  );
}
