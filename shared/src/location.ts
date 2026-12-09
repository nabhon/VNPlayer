export interface AnchorSlot {
  id: string;
  xPercent: number;
  yPercent: number;
  scale: number;
  zIndex: number;
}

export interface LocationConfig {
  id: string;
  name: string;
  description: string;
  background: string;
  slots: AnchorSlot[];
}

export interface LoadedLocation extends LocationConfig {
  backgroundUrl: string;
}

export function getLocationBackgroundUrl(
  locationId: string,
  backgroundFilename: string
): string {
  return `/assets/locations/${encodeURIComponent(locationId)}/${encodeURIComponent(backgroundFilename)}`;
}
