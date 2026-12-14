import type { LocationConfig, TimePeriod } from "@vnplayer/shared";
import { Atmosphere } from "./Atmosphere";

export function RoomBackdrop({ location, period, src }: {
  location: LocationConfig; period: TimePeriod; src: string;
}) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-[#0d121a]">
      <img key={src} src={src} alt="" draggable={false}
        onError={event => { event.currentTarget.hidden = true; }}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ transform: "scale(1.12)", filter: "blur(var(--room-blur, clamp(12px, 1.25vw, 20px))) brightness(.48) saturate(.75)" }} />
      <Atmosphere location={location} period={period} />
      <div className="absolute inset-0" style={{
        background: "radial-gradient(ellipse at 50% 48%, #08101a12 24%, #070c1666 76%, #050915bc 100%)",
      }} />
    </div>
  );
}
