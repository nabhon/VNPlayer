import { useEffect, useRef } from "react";
import {
  getBaseSpriteUrl,
  getFaceSpriteUrl,
  resolveBaseSprite,
  resolveFaceSprite,
  type BaseKey,
  type FaceKey,
} from "@vnplayer/shared";

export interface SpriteRendererProps {
  characterId: string;
  availableBases: readonly string[];
  availableFaces: readonly string[];
  base?: BaseKey | string | null;
  face?: FaceKey | string | null;
  alt?: string;
  className?: string;
  animateOnChange?: boolean;
}

export function SpriteRenderer({
  characterId,
  availableBases,
  availableFaces,
  base,
  face,
  alt = characterId,
  className = "",
  animateOnChange = true,
}: SpriteRendererProps) {
  const resolvedBase = resolveBaseSprite(availableBases, base);
  const resolvedFace = resolveFaceSprite(availableFaces, face);
  const hasBase = availableBases.includes(resolvedBase);
  const hasFace = availableFaces.includes(resolvedFace);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevStateRef = useRef<{
    characterId: string;
    base: BaseKey;
    face: FaceKey;
  } | null>(null);
  const animRef = useRef<Animation | null>(null);

  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = {
      characterId,
      base: resolvedBase,
      face: resolvedFace,
    };

    if (!animateOnChange || !prev || prev.characterId !== characterId) {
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
  }, [characterId, resolvedBase, resolvedFace, animateOnChange]);

  return (
    <div
      ref={containerRef}
      className={`relative select-none pointer-events-none will-change-transform ${className}`}
      data-resolved-base={resolvedBase}
      data-resolved-face={resolvedFace}
    >
      {hasBase && (
        <img
          src={getBaseSpriteUrl(characterId, resolvedBase)}
          alt={`${alt} base (${resolvedBase})`}
          className="absolute inset-0 h-full w-full object-contain object-bottom z-10"
          draggable={false}
        />
      )}
      {hasFace && (
        <img
          src={getFaceSpriteUrl(characterId, resolvedFace)}
          alt={`${alt} face (${resolvedFace})`}
          className="absolute inset-0 h-full w-full object-contain object-bottom z-20"
          draggable={false}
        />
      )}
    </div>
  );
}
