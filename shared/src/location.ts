export interface AnchorSlot {
  id: string;
  xPercent: number;
  yPercent: number;
  scale: number;
  zIndex: number;
}

export interface Location3DMesh {
  objUrl: string;
  textureUrl: string;
  /** Column-major local transform from the extracted prefab. */
  matrix?: number[];
  cutout?: boolean;
}

export interface Location3DProp extends Location3DMesh {
  /** Non-blocking tabletop item. Generator resolves local offsets to world x/y/z. */
  surface?: { parentId: string; offsetX: number; offsetZ: number };
  id: string;
  /** Additional meshes sharing the primary mesh's pivot and collision box. */
  parts?: Location3DMesh[];
  x: number;
  y?: number;
  z: number;
  scale: number;
  rotY?: number;
}

export interface Location3DWaypoint {
  id: string;
  x: number;
  z: number;
  y?: number;
  facing?: 1 | -1;
  anim?: "Relax" | "Sit" | "Sleep";
}

export interface Location3DLight {
  id: string;
  type: "point";
  color: string;
  x: number;
  y: number;
  z: number;
  intensity: number;
  distance: number;
}

export interface Location3DScene {
  lighting?: { lights: Location3DLight[] };
  style: "indoor" | "outdoor";
  floorTexture?: string;
  wallTexture?: string;
  floorColor?: string;
  wallColor?: string;
  props?: Location3DProp[];
  waypoints?: Location3DWaypoint[];
}

export interface FurnitureCatalogPart {
  objUrl: string;
  textureUrl: string;
  objRelPath?: string;
  textureRelPath?: string;
  matrix?: number[];
  cutout?: boolean;
}

export interface FurnitureCatalogItem {
  key: string;
  name: string;
  category: string;
  theme?: string;
  source: "builtin" | "folder";
  sourceLabel: string;
  rootId?: string;
  defaultScale: number;
  objUrl: string;
  textureUrl: string;
  objRelPath?: string;
  textureRelPath?: string;
  availableTextures?: Array<{ label: string; url: string; relPath?: string }>;
  matrix?: number[];
  cutout?: boolean;
  parts?: FurnitureCatalogPart[];
}

export interface LocationAccessHours {
  from: string; // "HH:MM"
  to: string;   // "HH:MM"
}

export const ENVIRONMENTS = ["neutral", "interior", "interior_lights_off", "windowed", "exterior", "baked"] as const;
export type Environment = typeof ENVIRONMENTS[number];

export interface LocationConfig {
  environment?: Environment;
  id: string;
  name: string;
  description: string;
  background: string;
  /** Optional Rhodes Island deck / sector grouping (e.g., "Command Deck", "Living Quarters"). */
  sector?: string;
  /** Optional strict adjacency list: when non-empty, you may only move directly to these location IDs. */
  connectedLocationIds?: string[];
  /** Custom travel duration in minutes to reach this location (defaults to 10). */
  travelMinutes?: number;
  /** Optional strict open/access hours ("HH:MM" -> "HH:MM"). */
  accessHours?: LocationAccessHours;
  /** Optional custom lock message shown when outside access hours. */
  restrictedReason?: string;
  /** Marks quarters/office rooms suitable for resting. */
  isRestLocation?: boolean;
  /** Marks auto-populated per-character private rooms (invite-only, hidden from UI nav). */
  isPrivateRoom?: boolean;
  /** Character ID who owns this private room. */
  ownerCharacterId?: string;
  slots: AnchorSlot[];
  /** Optional 3D diorama scene config for Roam3DStage. */
  scene3d?: Location3DScene;
}

export const DEFAULT_PRIVATE_ROOM_SLOTS: AnchorSlot[] = [
  { id: "room_center", xPercent: 50, yPercent: 64, scale: 1.0, zIndex: 1 },
];

export function getPrivateRoomId(characterId: string): string {
  return `room_${characterId}`;
}

export interface LoadedLocation extends LocationConfig {
  backgroundUrl: string;
}

export interface LocationAccessResult {
  allowed: boolean;
  reason?: string;
}

function parseHhMmToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}

function isMinuteWithinHours(minuteOfDay: number, hours: LocationAccessHours): boolean {
  const start = parseHhMmToMinutes(hours.from);
  const end = parseHhMmToMinutes(hours.to);
  if (start === null || end === null || start === end) return true;
  if (start < end) {
    return minuteOfDay >= start && minuteOfDay < end;
  }
  return minuteOfDay >= start || minuteOfDay < end;
}

export interface LocationAccessOptions {
  viaAiInvite?: boolean;
  invitingCharacterIds?: readonly string[];
  /** Allows direct travel to a public sector without strict 1-hop adjacency (e.g., AI-approved remote meetup). */
  bypassAdjacency?: boolean;
}

/**
 * Evaluates strict navigation rules (adjacency graph, access hours & private room invites) between two locations.
 */
export function checkLocationAccess(
  fromLocation: LocationConfig | null | undefined,
  targetLocation: LocationConfig,
  minuteOfDay: number,
  options?: LocationAccessOptions
): LocationAccessResult {
  if (fromLocation && fromLocation.id === targetLocation.id) {
    return { allowed: true };
  }

  if (targetLocation.isPrivateRoom) {
    const ownerId = targetLocation.ownerCharacterId;
    const invitedByOwner =
      Boolean(options?.viaAiInvite) &&
      Boolean(ownerId) &&
      Boolean(options?.invitingCharacterIds?.includes(ownerId!));
    if (!invitedByOwner) {
      return {
        allowed: false,
        reason: "Private quarters — invitation required",
      };
    }
    return { allowed: true };
  }

  if (
    !options?.bypassAdjacency &&
    fromLocation &&
    !fromLocation.isPrivateRoom &&
    fromLocation.connectedLocationIds &&
    fromLocation.connectedLocationIds.length > 0 &&
    !fromLocation.connectedLocationIds.includes(targetLocation.id)
  ) {
    return {
      allowed: false,
      reason: `No direct route from ${fromLocation.name}`,
    };
  }

  if (
    targetLocation.accessHours &&
    !isMinuteWithinHours(minuteOfDay, targetLocation.accessHours)
  ) {
    return {
      allowed: false,
      reason:
        targetLocation.restrictedReason?.trim() ||
        `Restricted (${targetLocation.accessHours.from}–${targetLocation.accessHours.to})`,
    };
  }

  return { allowed: true };
}

export interface LocationRouteResult {
  /** Ordered location IDs from start (inclusive) to target (inclusive). */
  path: string[];
  /** Cumulative travel minutes along all hops after the starting location. */
  totalMinutes: number;
}

/**
 * Finds the shortest-time multi-hop route between two locations respecting
 * adjacency (connectedLocationIds), accessHours, and private-room boundaries.
 */
export function findLocationRoute(
  fromLocation: LocationConfig | null | undefined,
  targetLocation: LocationConfig,
  allLocations: readonly LocationConfig[],
  minuteOfDay: number
): LocationRouteResult | null {
  if (!fromLocation || fromLocation.id === targetLocation.id) {
    return { path: [targetLocation.id], totalMinutes: 0 };
  }

  // Private rooms can never be entered via multi-hop navigation
  if (targetLocation.isPrivateRoom) {
    return null;
  }

  // Direct access check first (also handles exiting a private room to any open public sector)
  if (checkLocationAccess(fromLocation, targetLocation, minuteOfDay).allowed) {
    const mins =
      typeof targetLocation.travelMinutes === "number"
        ? targetLocation.travelMinutes
        : 10;
    return { path: [fromLocation.id, targetLocation.id], totalMinutes: mins };
  }

  // Dijkstra over public locations using each hop's travelMinutes
  const byId = new Map<string, LocationConfig>();
  for (const loc of allLocations) {
    byId.set(loc.id, loc);
  }
  byId.set(fromLocation.id, fromLocation);
  byId.set(targetLocation.id, targetLocation);

  const dist = new Map<string, number>([[fromLocation.id, 0]]);
  const prev = new Map<string, string>();
  const visited = new Set<string>();
  const queue: string[] = [fromLocation.id];

  while (queue.length > 0) {
    queue.sort((a, b) => (dist.get(a) ?? Infinity) - (dist.get(b) ?? Infinity));
    const curId = queue.shift()!;
    if (visited.has(curId)) continue;
    visited.add(curId);

    if (curId === targetLocation.id) break;

    const curLoc = byId.get(curId);
    if (!curLoc) continue;
    const curDist = dist.get(curId) ?? 0;

    // Candidate neighbors: explicit connectedLocationIds when present, otherwise all public locations
    const candidates: LocationConfig[] =
      curLoc.connectedLocationIds && curLoc.connectedLocationIds.length > 0
        ? curLoc.connectedLocationIds
            .map((id) => byId.get(id))
            .filter((l): l is LocationConfig => Boolean(l && !l.isPrivateRoom))
        : allLocations.filter((l) => !l.isPrivateRoom && l.id !== curId);

    for (const nextLoc of candidates) {
      if (visited.has(nextLoc.id)) continue;
      if (!checkLocationAccess(curLoc, nextLoc, minuteOfDay).allowed) continue;

      const stepMins =
        typeof nextLoc.travelMinutes === "number" ? nextLoc.travelMinutes : 10;
      const alt = curDist + stepMins;
      if (alt < (dist.get(nextLoc.id) ?? Infinity)) {
        dist.set(nextLoc.id, alt);
        prev.set(nextLoc.id, curId);
        queue.push(nextLoc.id);
      }
    }
  }

  const totalMinutes = dist.get(targetLocation.id);
  if (totalMinutes === undefined) return null;

  const path: string[] = [];
  let cursor: string | undefined = targetLocation.id;
  while (cursor) {
    path.unshift(cursor);
    if (cursor === fromLocation.id) break;
    cursor = prev.get(cursor);
  }
  if (path[0] !== fromLocation.id) return null;
  return { path, totalMinutes };
}

export function getLocationBackgroundUrl(
  locationId: string,
  backgroundFilename: string
): string {
  return `/assets/locations/${encodeURIComponent(locationId)}/${encodeURIComponent(backgroundFilename)}`;
}
