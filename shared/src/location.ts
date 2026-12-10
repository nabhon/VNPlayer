export interface AnchorSlot {
  id: string;
  xPercent: number;
  yPercent: number;
  scale: number;
  zIndex: number;
}

export interface LocationAccessHours {
  from: string; // "HH:MM"
  to: string;   // "HH:MM"
}

export interface LocationConfig {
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
  slots: AnchorSlot[];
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

/**
 * Evaluates strict navigation rules (adjacency graph & access hours) between two locations.
 */
export function checkLocationAccess(
  fromLocation: LocationConfig | null | undefined,
  targetLocation: LocationConfig,
  minuteOfDay: number
): LocationAccessResult {
  if (fromLocation && fromLocation.id === targetLocation.id) {
    return { allowed: true };
  }

  if (
    fromLocation?.connectedLocationIds &&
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

export function getLocationBackgroundUrl(
  locationId: string,
  backgroundFilename: string
): string {
  return `/assets/locations/${encodeURIComponent(locationId)}/${encodeURIComponent(backgroundFilename)}`;
}
