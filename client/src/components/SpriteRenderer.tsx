import { memo, useLayoutEffect, useRef, useState } from "react";
import type { BaseKey, FaceKey } from "@vnplayer/shared";
import { useAssetUrl } from "../hooks/useAssetPreloader.ts";
import { assets, measure, spriteUrls } from "../services/assetManager.ts";

export interface SpriteRendererProps {
  idle?: boolean;
  paused?: boolean;
  characterId: string;
  availableBases: readonly string[];
  availableFaces: readonly string[];
  base?: BaseKey | string | null;
  face?: FaceKey | string | null;
  alt?: string;
  className?: string;
  animateOnChange?: boolean;
}

export const SpriteRenderer = memo(function SpriteRenderer({
  idle = false, paused = false,
  characterId,
  availableBases,
  availableFaces,
  base,
  face,
  alt = characterId,
  className = "",
  animateOnChange = true,
}: SpriteRendererProps) {
  const version = useAssetUrl();
  const { bodyUrl, faceUrl, base: nextBase, face: nextFace } = spriteUrls(version, {
    characterId, availableBases, availableFaces, base, face,
  });
  const [frame, setFrame] = useState<(ReturnType<typeof spriteUrls> & {
    characterId: string;
    start: number;
  }) | null>(null);
  const shown = frame?.characterId === characterId ? frame : null;
  const resolvedBase = shown?.base;
  const resolvedFace = shown?.face;

  useLayoutEffect(() => {
    let stale = false;
    const start = performance.now();
    const changeBody = bodyUrl !== shown?.bodyUrl;
    const changeFace = faceUrl !== shown?.faceUrl;
    if (!changeBody && !changeFace) return;
    Promise.all([
      changeBody && bodyUrl ? assets.load(bodyUrl) : true,
      changeFace && faceUrl ? assets.load(faceUrl) : true,
    ]).then(([body, expression]) => {
      if (stale) return;
      // Never mix an old outfit with a new expression after a failed swap.
      if (shown && (!body || !expression)) return;
      if (!body || (!expression && !bodyUrl)) return;
      setFrame({
        characterId, start, base: nextBase, face: nextFace,
        bodyUrl, faceUrl: expression ? faceUrl : "",
      });
    });
    return () => { stale = true; };
  }, [characterId, bodyUrl, faceUrl, nextBase, nextFace, shown, version]);

  useLayoutEffect(() => {
    if (shown) measure("sprite-swap", shown.start);
  }, [shown]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const motionRef = useRef<HTMLDivElement | null>(null);
  const seed = Array.from(characterId).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0);
  useLayoutEffect(() => {
    const el = motionRef.current;
    if (!idle || !el) return;
    let visible = true;
    const sync = () => {
      el.style.animationPlayState = !visible || paused || document.hidden ? "paused" : "running";
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [idle, paused]);
  const prevStateRef = useRef<{
    characterId: string;
    base: BaseKey;
    face: FaceKey;
  } | null>(null);
  const animRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    if (!resolvedBase || !resolvedFace) {
      prevStateRef.current = null;
      return;
    }
    const prev = prevStateRef.current;
    prevStateRef.current = {
      characterId,
      base: resolvedBase,
      face: resolvedFace,
    };

    if (!animateOnChange || paused || !prev || prev.characterId !== characterId ||
        document.documentElement.dataset.motion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    if (prev.base !== resolvedBase || prev.face !== resolvedFace) {
      const el = containerRef.current;
      if (!el || typeof el.animate !== "function") return;
      animRef.current?.cancel();
      animRef.current = el.animate(
        [
          { transform: "translateY(0px)" },
          { transform: "translateY(-14px)", offset: 0.4 },
          { transform: "translateY(0px)" },
        ],
        {
          duration: 220,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
    }
  }, [characterId, resolvedBase, resolvedFace, animateOnChange, paused]);

  return (
    <div
      ref={containerRef}
      className={`relative select-none pointer-events-none ${className}`}
      data-resolved-base={resolvedBase}
      data-resolved-face={resolvedFace}
    >
      <div ref={motionRef} className={idle ? "vn-idle absolute inset-0" : "absolute inset-0"}
        style={idle ? { animationDuration: (4200 + seed % 1800) + "ms", animationDelay: -(seed % 3900) + "ms" } : undefined}>
      {shown?.bodyUrl && (
        <img
          src={shown.bodyUrl}
          alt={`${alt} base (${resolvedBase})`}
          className="absolute inset-0 h-full w-full object-contain object-center z-10"
          draggable={false}
        />
      )}
      {shown?.faceUrl && (
        <img
          src={shown.faceUrl}
          alt={`${alt} face (${resolvedFace})`}
          className="absolute inset-0 h-full w-full object-contain object-center z-20"
          draggable={false}
        />
      )}
      </div>
    </div>
  );
});
