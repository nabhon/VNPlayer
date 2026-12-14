import { memo } from "react";
import type { Environment, LocationConfig, TimePeriod } from "@vnplayer/shared";

const profiles: Record<string, Environment> = {
  doctor_office: "interior", doctor_quarters: "interior", training_room: "interior",
  living_room: "interior", canteen: "interior", upper_deck: "exterior",
};

const tints: Record<TimePeriod, string> = {
  morning: "linear-gradient(135deg, #ffcd8290, transparent 70%)",
  afternoon: "linear-gradient(160deg, #ffefbb40, transparent 75%)",
  evening: "linear-gradient(140deg, #f98c526e, #68265947)",
  night: "linear-gradient(160deg, #142c64a1, #060f32a8)",
};

export const Atmosphere = memo(function Atmosphere({ location, period }: {
  location: LocationConfig; period: TimePeriod;
}) {
  const profile = location.environment ?? (location.isPrivateRoom ? "interior" :
    Object.hasOwn(profiles, location.id) ? profiles[location.id] : "neutral");
  const strength = profile === "exterior" ? 0.85 : profile === "windowed" ? 0.32 : 0;
  return <div aria-hidden="true" data-environment={profile} className="pointer-events-none absolute inset-0">
    {profile === "interior_lights_off" && (
      <div className="absolute inset-0 bg-[#060b19] transition-opacity duration-700"
        style={{ opacity: period === "night" ? 0.72 : 0 }} />
    )}
    {strength > 0 && Object.entries(tints).map(([time, background]) =>
      <div key={time} className="absolute inset-0 transition-opacity duration-700"
        style={{ background, opacity: time === period ? strength : 0 }} />)}
  </div>;
});
