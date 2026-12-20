import type { Database } from "bun:sqlite";
import {
  DEFAULT_PREFERRED_REST_TIME, checkLocationAccess, findLocationRoute,
  type Appointment, type AutonomyMode, type AutonomyPreview, type LoadedCharacter,
  type LoadedLocation, type WorldClock,
} from "@vnplayer/shared";
import { advanceClock, formatTime, isTimeInRange, parseTimeToMinutes } from "./clock.ts";
import { findActiveRoutine, resolveCharacterPlacement } from "./routine.ts";
import { resolveRelationshipState } from "./relationships.ts";
import type { ScheduleContext, TimeAction } from "./schedule.ts";

interface Trip {
  actor: string;
  from: string;
  to: string;
  departure: number;
  arrival: number;
  leave: number;
  end: number;
  reason: string;
}

function absolute(clock: WorldClock) {
  return (clock.day - 1) * 1440 + clock.minuteOfDay;
}

function protectedAt(actor: LoadedCharacter, clock: WorldClock) {
  const block = findActiveRoutine(actor, clock);
  if (block) return block.flexible !== true;
  const rest = actor.preferredRestTime ?? DEFAULT_PREFERRED_REST_TIME;
  return isTimeInRange(clock.minuteOfDay, rest.from, rest.to);
}

function publicVenue(place: LoadedLocation) {
  return !place.isPrivateRoom && place.id !== "doctor_quarters" && place.slots.length > 0;
}

function position(t: Trip, now: number) {
  return now >= t.arrival && now < t.leave ? t.to : null;
}

// In a free gap, start from the last shift that actually ended today.
function previousShift(actor: LoadedCharacter, clock: WorldClock) {
  return actor.routine.filter((block) => block.days.includes(clock.weekday) &&
    parseTimeToMinutes(block.to) <= clock.minuteOfDay && parseTimeToMinutes(block.from) < parseTimeToMinutes(block.to))
    .sort((a, b) => parseTimeToMinutes(b.to) - parseTimeToMinutes(a.to))[0]?.locationId;
}

export class Autonomy {
  constructor(private db: Database) {}

  mode(save: string): AutonomyMode {
    return this.db.query<{mode: AutonomyMode}, [string]>(
      "SELECT mode FROM autonomy_settings WHERE save_id=?"
    ).get(save)?.mode ?? "off";
  }

  setMode(save: string, mode: AutonomyMode) {
    this.db.transaction(() => {
      this.db.run("INSERT OR REPLACE INTO autonomy_settings(save_id,mode) VALUES(?,?)", [save, mode]);
      if (mode === "off") this.db.run("DELETE FROM npc_overrides WHERE save_id=?", [save]);
    })();
  }

  private trips(save: string) {
    return this.db.query<{trip: string}, [string]>(
      "SELECT trip FROM npc_overrides WHERE save_id=? ORDER BY actor"
    ).all(save).map((row): Trip => JSON.parse(row.trip));
  }

  activeTrip(save: string, actor: string, now: number): Trip | null {
    const row = this.db.query<{trip: string}, [string, string, number]>(
      "SELECT trip FROM npc_overrides WHERE save_id=? AND actor=? AND expires>?"
    ).get(save, actor, now);
    if (!row) return null;
    const trip: Trip = JSON.parse(row.trip);
    return now >= trip.departure && now < trip.end ? trip : null;
  }

  interrupt(save: string, actor: string, now: number) {
    const row = this.db.query<{trip: string}, [string, string, number]>(
      "SELECT trip FROM npc_overrides WHERE save_id=? AND actor=? AND expires>?"
    ).get(save, actor, now);
    if (!row) return;
    const trip: Trip = JSON.parse(row.trip);
    this.db.run("UPDATE npc_overrides SET expires=?, trip=? WHERE save_id=? AND actor=?",
      [now, JSON.stringify({ ...trip, end: now }), save, actor]);
  }

  restMinutes(c: ScheduleContext, elapsed: number) {
    const now = absolute(c.clock);
    const result = new Map<string, number>();
    for (const trip of this.trips(c.save)) {
      if (trip.end <= now - elapsed || trip.departure >= now) continue;
      const start = Math.max(now - elapsed, trip.arrival);
      const end = Math.min(now, trip.leave, trip.end);
      result.set(trip.actor, c.places.some((p) => p.id === trip.to && p.isRestLocation)
        ? Math.max(0, end - start) : 0);
    }
    return result;
  }

  hasLocalArrival(save: string, location: string, since: number, now: number, visible: Set<string>) {
    return this.trips(save).some((t) => t.to === location && visible.has(t.actor) &&
      since < t.arrival && now >= t.arrival && now < t.leave && now < t.end);
  }

  placements(c: ScheduleContext) {
    const positions = new Map<string, string | null>();
    const now = absolute(c.clock);
    for (const trip of this.trips(c.save)) {
      if (trip.end <= now || c.states.get(trip.actor)?.restingLocationId || c.pinned.has(trip.actor)) continue;
      positions.set(trip.actor, position(trip, now));
    }
    return positions;
  }

  preview(c: ScheduleContext, meetings: Appointment[]): AutonomyPreview {
    const mode = this.mode(c.save);
    const { decisions } = this.plan(c, meetings, mode, true);
    return { saveId: c.save, mode, decisions };
  }

  advance(c: ScheduleContext, before: WorldClock, meetings: Appointment[], action: TimeAction) {
    const mode = this.mode(c.save);
    if (mode === "off") return;
    const was = absolute(before);
    const now = absolute(c.clock);
    const interval = mode === "light" ? 60 : 30;
    const evaluate = action === "sleep" || Math.floor(was / interval) !== Math.floor(now / interval) ||
      meetings.some((m) => (was < m.start && m.start <= now) || (was < m.end && m.end <= now)) ||
      c.actors.some((actor) => findActiveRoutine(actor, before) !== findActiveRoutine(actor, c.clock));
    // A skip evaluates the final window only. Never replay missed decisions.
    this.db.run("DELETE FROM npc_overrides WHERE save_id=? AND departure<=?", [c.save, now - 240]);
    const { changes } = this.plan(c, meetings, mode, evaluate);
    for (const t of changes) {
      this.db.run("INSERT OR REPLACE INTO npc_overrides(save_id,actor,departure,expires,trip) VALUES(?,?,?,?,?)",
        [c.save, t.actor, t.departure, t.end, JSON.stringify(t)]);
    }
  }

  private plan(c: ScheduleContext, meetings: Appointment[], mode: AutonomyMode, evaluate: boolean) {
    const now = absolute(c.clock);
    const actors = [...c.actors].sort((a, b) => a.id.localeCompare(b.id));
    const venues = c.places.filter(publicVenue).sort((a, b) => a.id.localeCompare(b.id));
    const byId = new Map(venues.map((p) => [p.id, p]));
    const previous = new Map(this.trips(c.save).map((t) => [t.actor, t]));
    const booked = new Map<string, Appointment>();
    for (const a of meetings) {
      if (a.status !== "confirmed" || a.end <= now) continue;
      for (const id of a.participants) if (!booked.has(id)) booked.set(id, a);
    }
    const locations = new Map<string, string | null>();
    const count = new Map<string, number>();
    const occupy = (id: string, delta: number) => count.set(id, (count.get(id) ?? 0) + delta);
    const decisions: AutonomyPreview["decisions"] = [];
    const changes: Trip[] = [];
    const locked = (a: LoadedCharacter) => c.reserved.has(a.id) || c.pinned.has(a.id) || !!c.states.get(a.id)?.restingLocationId ||
      protectedAt(a, c.clock) || (booked.get(a.id)?.start ?? Infinity) <= now;
    for (const actor of actors) {
      const meeting = booked.get(actor.id);
      const place = c.pinned.get(actor.id) ?? (meeting && meeting.start <= now ? meeting.locationId :
        resolveCharacterPlacement(actor, c.places, c.clock, c.states.get(actor.id),
          { roamingMode: c.mode, shuffleSeed: c.seed }).locationId);
      locations.set(actor.id, place);
      if (place) occupy(place, 1);
    }
    // Existing bookings get first refusal. Count a traveler against the destination before arrival.
    const active = new Set<string>();
    for (const t of previous.values()) {
      if (t.end <= now) continue;
      const actor = actors.find((a) => a.id === t.actor);
      const place = byId.get(t.to);
      const origin = byId.get(t.from);
      const base = locations.get(t.actor);
      const fits = place && (count.get(t.to) ?? 0) - Number(base === t.to) < place.slots.length;
      if (!actor || locked(actor) || !place || !origin || !fits ||
          (booked.get(t.actor)?.start ?? Infinity) < t.end ||
          !checkLocationAccess(null, place, c.clock.minuteOfDay).allowed ||
          !findLocationRoute(origin, place, venues, c.clock.minuteOfDay)) {
        changes.push({ ...t, end: now });
        continue;
      }
      if (base) occupy(base, -1);
      if (now < t.leave) occupy(t.to, 1);
      locations.set(t.actor, position(t, now));
      active.add(t.actor);
    }
    for (const actor of actors) {
      const id = actor.id;
      const last = previous.get(id);
      const stay = (reason: string) => decisions.push({ actor: actor.name, reason, active: false });
      if (active.has(id) && last) {
        decisions.push({ actor: actor.name, active: true, reason:
          (position(last, now) ? "Visiting" : now < last.arrival ? "Traveling" : "Returning") + " · " + last.reason });
        continue;
      }
      if (!evaluate) continue;
      if (locked(actor)) { stay("Protected time or commitment"); continue; }
      if (last && now - last.departure < 120) { stay("Recent trip"); continue; }
      const base = locations.get(id);
      const source = byId.get(base ?? previousShift(actor, c.clock) ?? "");
      if (!source) { stay("No public departure point"); continue; }
      const tired = (c.states.get(id)?.energy ?? actor.defaultMood.energy) < 35;
      const friends = new Map<string, string>();
      if (mode !== "light") {
        const links = new Set(Object.keys(actor.relationships ?? {}));
        for (const rel of c.relationships.values()) {
          if (rel.fromCharacterId === id) links.add(rel.toCharacterId);
        }
        for (const friendId of [...links].sort()) {
          const friend = actors.find((a) => a.id === friendId);
          const where = locations.get(friendId);
          if (friend && friendId !== id && where &&
              resolveRelationshipState(actor, friendId, c.relationships).affinity >= 20 &&
              resolveRelationshipState(friend, id, c.relationships).affinity >= 20) friends.set(where, friend.name);
        }
      }
      let best: Trip | undefined;
      let high = 39;
      for (const place of venues) {
        if (place.id === source.id || (count.get(place.id) ?? 0) >= place.slots.length) continue;
        const rest = tired && place.isRestLocation;
        const friend = friends.get(place.id);
        if (!rest && !friend) continue;
        const route = findLocationRoute(source, place, venues, c.clock.minuteOfDay);
        if (!route) continue;
        const score = (rest ? 65 : 50) - route.totalMinutes - (last?.to === place.id ? 10 : 0);
        if (score <= high) continue;
        const arrival = now + route.totalMinutes;
        const leave = arrival + 30;
        const back = findLocationRoute(place, source, venues, leave % 1440);
        if (!back || !checkLocationAccess(null, place, leave % 1440).allowed) continue;
        const end = leave + back.totalMinutes;
        if (end > now + 120 || (booked.get(id)?.start ?? Infinity) < end) continue;
        let conflict = false;
        for (let offset = 1; offset < end - now; offset++) {
          const clock = advanceClock(c.clock, offset);
          if (protectedAt(actor, clock) || (now + offset <= leave &&
              !checkLocationAccess(null, place, clock.minuteOfDay).allowed)) {
            conflict = true;
            break;
          }
        }
        if (conflict) continue;
        high = score;
        best = { actor: id, from: source.id, to: place.id, departure: now, arrival, leave, end,
          reason: (rest ? "Break" : "Visit " + friend) + " · " + place.name + " " +
            formatTime(arrival) + "–" + formatTime(leave) };
      }
      if (!best) { stay("Stay · no suitable visit"); continue; }
      if (base) occupy(source.id, -1);
      occupy(best.to, 1);
      locations.set(id, position(best, now));
      changes.push(best);
      decisions.push({ actor: actor.name, reason: best.reason, active: false });
    }
    return { changes, decisions };
  }
}
