import { memo, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { LocationConfig, TimePeriod } from "@vnplayer/shared";

import {
  atmosphereStrength,
  environmentFor,
  isNeutralTint,
  periods,
  spriteTintRgb,
  tintColorMatrix,
  transitionMs,
  type RgbTuple,
} from "../environment";

function reducedMotion(): boolean {
  return (
    document.documentElement.dataset.motion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function useSpriteLighting(location: LocationConfig, period: TimePeriod) {
  const rawId = useId();
  const filterId = `sprite-lighting-${rawId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const profile = environmentFor(location);
  const [tr, tg, tb] = spriteTintRgb(profile, period);
  const targetNeutral = isNeutralTint([tr, tg, tb]);

  const matrixRef = useRef<SVGFEColorMatrixElement | null>(null);
  const currentRef = useRef<RgbTuple>([tr, tg, tb]);
  const [filterActive, setFilterActive] = useState(!targetNeutral);

  useEffect(() => {
    const start = currentRef.current;
    const target: RgbTuple = [tr, tg, tb];
    const unchanged =
      Math.abs(start[0] - tr) < 1e-4 &&
      Math.abs(start[1] - tg) < 1e-4 &&
      Math.abs(start[2] - tb) < 1e-4;

    if (unchanged) {
      matrixRef.current?.setAttribute("values", tintColorMatrix(target));
      setFilterActive(!targetNeutral);
      return;
    }

    if (reducedMotion()) {
      currentRef.current = target;
      matrixRef.current?.setAttribute("values", tintColorMatrix(target));
      setFilterActive(!targetNeutral);
      return;
    }

    setFilterActive(true);
    let rafId = 0;
    const startedAt = performance.now();

    const step = (now: number) => {
      const rawT = Math.min(1, Math.max(0, (now - startedAt) / transitionMs));
      const t = rawT * rawT * (3 - 2 * rawT);
      const next: RgbTuple = [
        start[0] + (target[0] - start[0]) * t,
        start[1] + (target[1] - start[1]) * t,
        start[2] + (target[2] - start[2]) * t,
      ];
      currentRef.current = next;
      matrixRef.current?.setAttribute("values", tintColorMatrix(next));
      if (rawT < 1) {
        rafId = requestAnimationFrame(step);
      } else if (targetNeutral) {
        setFilterActive(false);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [tr, tg, tb, targetNeutral]);

  const svgFilter = (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed h-0 w-0 overflow-hidden"
    >
      <defs>
        <filter
          id={filterId}
          colorInterpolationFilters="sRGB"
          x="-15%"
          y="-15%"
          width="130%"
          height="130%"
        >
          <feColorMatrix
            ref={matrixRef}
            type="matrix"
            values={tintColorMatrix(currentRef.current)}
          />
        </filter>
      </defs>
    </svg>
  );

  const spriteStyle: CSSProperties | undefined = filterActive
    ? { filter: `url(#${filterId})` }
    : undefined;

  return { svgFilter, spriteStyle };
}

export const Atmosphere = memo(function Atmosphere({ location, period }: {
  location: LocationConfig; period: TimePeriod;
}) {
  const profile = environmentFor(location);
  const strength = atmosphereStrength(profile);
  const transitionDuration = transitionMs + "ms";
  return <div aria-hidden="true" data-environment={profile} className="pointer-events-none absolute inset-0">
    {profile === "interior_lights_off" && (
      <div className="absolute inset-0 bg-[#060b19] transition-opacity"
        style={{ transitionDuration, opacity: period === "night" ? 0.72 : 0 }} />
    )}
    {strength > 0 && Object.entries(periods).map(([time, { gradient: background }]) =>
      <div key={time} className="absolute inset-0 transition-opacity"
        style={{ transitionDuration, background, opacity: time === period ? strength : 0 }} />)}
  </div>;
});
