export const BASE_KEYS = ["default", "alternate", "off"] as const;
export type BaseKey = (typeof BASE_KEYS)[number];

export const FACE_KEYS = [
  "neutral",
  "happy",
  "blush",
  "surprise",
  "annoy",
  "mad",
  "cry",
] as const;
export type FaceKey = (typeof FACE_KEYS)[number];

export function isBaseKey(value: string): value is BaseKey {
  return (BASE_KEYS as readonly string[]).includes(value);
}

export function isFaceKey(value: string): value is FaceKey {
  return (FACE_KEYS as readonly string[]).includes(value);
}

/**
 * Resolves a requested base sprite key against the character's available bases.
 * Always falls back to "default" if the requested key is invalid or missing.
 */
export function resolveBaseSprite(
  availableBases: readonly string[],
  requestedBase?: string | null
): BaseKey {
  if (
    requestedBase &&
    isBaseKey(requestedBase) &&
    availableBases.includes(requestedBase)
  ) {
    return requestedBase;
  }
  if (availableBases.includes("default")) {
    return "default";
  }
  const firstValid = availableBases.find(isBaseKey);
  return firstValid ?? "default";
}

/**
 * Resolves a requested face sprite key against the character's available faces.
 * Falls back to "neutral", or the first available face if "neutral" is missing.
 */
export function resolveFaceSprite(
  availableFaces: readonly string[],
  requestedFace?: string | null
): FaceKey {
  if (
    requestedFace &&
    isFaceKey(requestedFace) &&
    availableFaces.includes(requestedFace)
  ) {
    return requestedFace;
  }
  if (availableFaces.includes("neutral")) {
    return "neutral";
  }
  const firstValid = availableFaces.find(isFaceKey);
  return firstValid ?? "neutral";
}

export function getBaseSpriteUrl(characterId: string, base: BaseKey): string {
  return `/assets/characters/${encodeURIComponent(characterId)}/sprites/base/${base}.webp`;
}

export function getFaceSpriteUrl(characterId: string, face: FaceKey): string {
  return `/assets/characters/${encodeURIComponent(characterId)}/sprites/face/${face}.webp`;
}
