import { memo } from "react";
import type { LocationConfig, TimePeriod } from "@vnplayer/shared";

import { atmosphereStrength, environmentFor, periods, transitionMs } from "../environment";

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
