import { useEffect, useSyncExternalStore } from "react";
import type { PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { assets, compact, measure, spriteUrls, warmSprite, type VersionUrl } from "../services/assetManager.ts";

let version: VersionUrl = (url) => url;
const subscribers = new Set<() => void>();
function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

export function useAssetUrl() {
  return useSyncExternalStore(subscribe, () => version);
}

let generation = 0;
export async function refreshAssets() {
  const current = ++generation;
  const start = performance.now();
  let versions: Record<string, string> = {};
  try {
    const response = await fetch("/api/assets/versions", { signal: AbortSignal.timeout(3000) });
    if (response.ok) versions = await response.json();
  } catch {
    // A missing manifest must not prevent loading the scene.
  }
  if (current !== generation) return;
  const fallback = Date.now();
  assets.clear();
  version = (url) => url.startsWith("/assets/")
    ? url + (url.includes("?") ? "&" : "?") + "v=" + (versions[url] ?? fallback)
    : url;
  subscribers.forEach((notify) => notify());
  measure("asset-versions", start);
}

let startup: Promise<void> | undefined;
export function initializeAssets() {
  return startup ??= refreshAssets();
}

export function warmScene(scene: RoamSceneState) {
  const start = performance.now();
  const pending = [];
  if (scene.location.backgroundUrl) pending.push(assets.load(version(scene.location.backgroundUrl), "visible", true));
  for (const npc of scene.presentNpcs) pending.push(...warmSprite(spriteUrls(version, npc), "visible"));
  return Promise.all(pending).then((images) => {
    measure(images.every(Boolean) ? "scene-assets-ready" : "scene-assets-incomplete", start);
  });
}

type Beat = { speakerCharacterId: string; beat: { base?: string | null; face: string } };

export function useAssetPreloader(participants: PresentNpc[], queue: Beat[], index: number) {
  const url = useAssetUrl();
  useEffect(() => {
    const upcoming = queue.slice(index + 1, index + 1 + (compact ? 2 : 3));
    for (const { speakerCharacterId, beat } of upcoming) {
      const npc = participants.find((p) => p.characterId === speakerCharacterId);
      if (!npc) continue;
      const sprite = spriteUrls(url, { ...npc, base: beat.base, face: beat.face });
      if (!beat.base) sprite.bodyUrl = "";
      warmSprite(sprite, "next");
    }
  }, [participants, queue, index, url]);

  useEffect(() => {
    const warm = () => {
      for (const npc of participants) {
        for (const face of ["neutral", "happy"] as const) {
          if (!npc.availableFaces.includes(face)) continue;
          const { faceUrl } = spriteUrls(url, { ...npc, face });
          if (faceUrl) void assets.load(faceUrl, "idle");
        }
      }
    };
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 250);
    return () => window.clearTimeout(timer);
  }, [participants, url]);
}
