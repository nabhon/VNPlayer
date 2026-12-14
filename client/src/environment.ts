import type { Environment, LocationConfig, TimePeriod } from "@vnplayer/shared";

const profiles: Record<string, Environment> = {
  doctor_office: "windowed", bridge: "windowed", greenhouse: "windowed",
  living_room: "windowed", lounge: "windowed",
  doctor_quarters: "interior_lights_off", dorm_corridor: "interior_lights_off",
  upper_deck: "exterior",
  bar: "interior", canteen: "interior", engineering: "interior", medical_center: "interior",
  prts_comms: "interior", training_room: "interior", warehouse: "interior",
  lower_deck: "interior", lower_corridor: "interior", main_corridor: "interior",
  command_corridor: "interior", meeting_lounge: "interior",
};

export function environmentFor(location: Pick<LocationConfig, "environment" | "id" | "isPrivateRoom">): Environment {
  return location.environment ?? (location.isPrivateRoom ? "interior" :
    Object.hasOwn(profiles, location.id) ? profiles[location.id] : "neutral");
}

export const periods = {
  morning: { gradient: "linear-gradient(135deg, #ffcd8290, transparent 70%)", color: 0xffe6bf, intensity: 1.05, tint: 0xfff5e8 },
  afternoon: { gradient: "linear-gradient(160deg, #ffefbb40, transparent 75%)", color: 0xffffff, intensity: 1.1, tint: 0xffffff },
  evening: { gradient: "linear-gradient(140deg, #f98c526e, #68265947)", color: 0xffb081, intensity: .88, tint: 0xffe1cd },
  night: { gradient: "linear-gradient(160deg, #142c64a1, #060f32a8)", color: 0x8eaee8, intensity: .53, tint: 0xbacffa },
} satisfies Record<TimePeriod, object>;

export function atmosphereStrength(profile: Environment) {
  return profile === "exterior" ? .85 : profile === "windowed" ? .32 : 0;
}

export type RgbTuple = readonly [number, number, number];

function hexToRgb(hex: number): RgbTuple {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

export function spriteTintRgb(profile: Environment, period: TimePeriod): RgbTuple {
  if (profile === "interior_lights_off" && period === "night") {
    return hexToRgb(0x93add8);
  }
  const strength = atmosphereStrength(profile);
  if (strength <= 0) return [1, 1, 1];
  const [tr, tg, tb] = hexToRgb(periods[period].tint);
  return [
    1 + (tr - 1) * strength,
    1 + (tg - 1) * strength,
    1 + (tb - 1) * strength,
  ];
}

export function isNeutralTint([r, g, b]: RgbTuple): boolean {
  return Math.abs(r - 1) < 1e-4 && Math.abs(g - 1) < 1e-4 && Math.abs(b - 1) < 1e-4;
}

export function tintColorMatrix([r, g, b]: RgbTuple): string {
  return `${r.toFixed(4)} 0 0 0 0 0 ${g.toFixed(4)} 0 0 0 0 0 ${b.toFixed(4)} 0 0 0 0 0 1 0`;
}

export const transitionMs = 700;
