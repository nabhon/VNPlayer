import { Knowledge } from "./knowledge.ts";
import { Autonomy } from "./autonomy.ts";
import type { Database } from "bun:sqlite";
import {
  checkLocationAccess, findLocationRoute, type Appointment, type CharacterRuntimeState, type CharacterRelationshipState,
  type LoadedCharacter, type LoadedLocation, type MeetingProposal, type WorldClock, type WorldRoamingMode,
} from "@vnplayer/shared";
import { advanceClock, parseTimeToMinutes } from "./clock.ts";
import { findActiveRoutine } from "./routine.ts";

export const minute = (clock: WorldClock) => (clock.day - 1) * 1440 + clock.minuteOfDay;
export interface ScheduleContext {
  save: string;
  clock: WorldClock;
  location: string | null;
  actors: readonly LoadedCharacter[];
  places: readonly LoadedLocation[];
  states: Map<string, CharacterRuntimeState>;
  relationships: Map<string, CharacterRelationshipState>;
  pinned: Map<string, string>;
  reserved: Set<string>;
  mode: WorldRoamingMode;
  seed: number;
}
export type TimeAction = "talk" | "travel" | "wait" | "skip" | "sleep" | "call";

export class Schedule {
  readonly knowledge: Knowledge;
  readonly autonomy: Autonomy;

  constructor(readonly db: Database) {
    this.knowledge = new Knowledge(db);
    this.autonomy = new Autonomy(db);
    this.knowledge.backfill();
  }

  list(save: string, activeOnly = false): Appointment[] {
    const filter = activeOnly ? " AND status IN ('pending','confirmed')" : "";
    return this.db.query<{payload: string}, [string]>(
      "SELECT payload FROM appointments WHERE save_id=?" + filter + " ORDER BY start"
    ).all(save).map((r) => JSON.parse(r.payload));
  }

  private update(save: string, item: Appointment, status: Appointment["status"], reason?: string) {
    item.status = status;
    item.reason = reason;
    this.db.run("UPDATE appointments SET status=?,payload=? WHERE save_id=? AND id=?",
      [status, JSON.stringify(item), save, item.id]);
    return item;
  }

  private validate(c: ScheduleContext, item: Appointment) {
    const venue = c.places.find((p) => p.id === item.locationId);
    if (!venue || venue.isPrivateRoom || venue.id === "doctor_quarters" ||
        venue.slots.length < item.participants.length) return "Venue unavailable";
    const now = minute(c.clock);
    const route = findLocationRoute(c.places.find((p) => p.id === c.location), venue, c.places, item.start % 1440);
    if (!route || item.start <= now || now + route.totalMinutes > item.start) return "Cannot arrive in time";
    item.travel = route.totalMinutes;
    const actors = c.actors.filter((a) => item.participants.includes(a.id));
    if (actors.length !== item.participants.length) return "Participant unavailable";
    for (let t = item.start; t < item.end; t++) {
      if (!checkLocationAccess(null, venue, t % 1440).allowed) return "Venue closed";
      const clock = advanceClock(c.clock, t - now);
      for (const actor of actors) {
        const task = c.mode === "routine" && findActiveRoutine(actor, clock);
        if (task && !task.flexible && task.locationId !== venue.id) return "Routine conflict";
      }
    }
    if (this.list(c.save, true).some((a) => a.status === "confirmed" &&
      a.start < item.end && a.end > item.start)) return "Calendar conflict";
  }

  propose(c: ScheduleContext, turn: number, actors: string[], baseDay: number,
    proposal?: MeetingProposal, replaces?: number) {
    return this.db.transaction(() => {
      if (replaces != null) {
        const old = this.db.query<{payload: string}, [string, number]>(
          "SELECT payload FROM appointments WHERE save_id=? AND source_turn=?"
        ).get(c.save, replaces);
        if (old) {
          const item: Appointment = JSON.parse(old.payload);
          if (item.status !== "pending") return;
          this.update(c.save, item, "expired", "Proposal replaced");
        }
      }
      if (!proposal) return;
      const venue = c.places.find((p) => p.id === proposal.location);
      if (!venue) return;
      const start = (baseDay - 1 + proposal.dayOffset) * 1440 + parseTimeToMinutes(proposal.time);
      const item: Appointment = {
        id: crypto.randomUUID(), start, end: start + proposal.duration, activity: proposal.activity,
        locationId: venue.id, venue: venue.name, participants: actors, status: "pending", travel: 0,
        names: actors.map((id) => c.actors.find((a) => a.id === id)?.name ?? id),
      };
      if (this.validate(c, item)) return;
      const inserted = this.db.run("INSERT OR IGNORE INTO appointments(save_id,id,source_turn,start,end,status,payload) VALUES(?,?,?,?,?,?,?)",
        [c.save, item.id, turn, start, item.end, item.status, JSON.stringify(item)]);
      if (!inserted.changes) return;
      for (const actor of ["@player", ...actors]) {
        this.db.run("INSERT INTO appointment_members(save_id,appointment_id,actor) VALUES(?,?,?)", [c.save, item.id, actor]);
      }
      return item;
    })();
  }

  respond(c: ScheduleContext, id: string, action: string) {
    return this.db.transaction(() => {
      const item = this.list(c.save, true).find((a) => a.id === id);
      if (!item) throw new Error("Meeting no longer available");
      if (item.status === "confirmed") {
        if (action === "accept") return item;
        if (action === "cancel") {
          this.db.run("DELETE FROM npc_goals WHERE save_id=? AND kind='Prepare for the upcoming appointment'", [c.save]);
          return this.update(c.save, item, "canceled");
        }
      } else {
        if (action === "decline") return this.update(c.save, item, "declined");
        if (action === "accept") {
          const issue = this.validate(c, item);
          if (issue) throw new Error(issue);
          for (const actor of item.participants) this.autonomy.interrupt(c.save, actor, minute(c.clock));
          return this.update(c.save, item, "confirmed");
        }
      }
      throw new Error("Invalid response");
    })();
  }

  placements(c: ScheduleContext) {
    const positions = this.autonomy.placements(c);
    const now = minute(c.clock);
    for (const a of this.list(c.save, true)) {
      if (a.status !== "confirmed" || now < a.start || now >= a.end) continue;
      for (const id of a.participants) positions.set(id, a.locationId);
    }
    for (const [id, place] of c.pinned) positions.set(id, place);
    return positions;
  }

  goal(save: string, actor: string, now: number) {
    return this.db.query<{kind: string}, [string, string, number]>(
      "SELECT kind FROM npc_goals WHERE save_id=? AND actor=? AND expires>?"
    ).get(save, actor, now)?.kind;
  }

  advance(c: ScheduleContext, before: WorldClock, action: TimeAction) {
    const now = minute(c.clock);
    const active = this.list(c.save, true);
    for (const item of active) {
      if (now < item.start) continue;
      if (item.status === "pending") {
        this.update(c.save, item, "expired");
        continue;
      }
      const place = c.places.find((p) => p.id === item.locationId);
      const blocked = !place || place.isPrivateRoom || place.id === "doctor_quarters" ||
        !checkLocationAccess(null, place, Math.min(now, item.end - 1) % 1440).allowed ||
        place.slots.length < item.participants.length ||
        item.participants.some((id) => !c.actors.some((a) => a.id === id) ||
          (c.pinned.has(id) && c.pinned.get(id) !== item.locationId) || c.states.get(id)?.restingLocationId);
      const arrived = this.db.query<{arrived: number | null}, [string,string]>(
        "SELECT arrived FROM appointment_members WHERE save_id=? AND appointment_id=? AND actor='@player'"
      ).get(c.save, item.id)?.arrived;
      if (blocked && arrived == null) {
        this.update(c.save, item, "blocked", "Venue or participant unavailable");
        continue;
      }
      // Only continuous presence can establish overlap before the final game minute.
      const overlap = action === "wait" || action === "talk" || action === "call"
        ? Math.max(item.start, minute(before)) : now;
      const attended = arrived != null || (action !== "sleep" && c.location === item.locationId &&
        overlap < item.end && overlap <= item.start + 15);
      if (attended && arrived == null) {
        this.db.run("UPDATE appointment_members SET arrived=? WHERE save_id=? AND appointment_id=?",
          [overlap, c.save, item.id]);
      }
      if (now >= item.end || (!attended && now > item.start + 15)) {
        this.update(c.save, item, attended ? "attended" : "skipped");
        if (attended) this.knowledge.appointment(c.save, item);
      }
    }
    const due = new Set(active.filter((a) => a.status === "confirmed" && a.start > now &&
      a.start <= now + 120).flatMap((a) => a.participants));
    this.db.run("DELETE FROM npc_goals WHERE save_id=? AND expires<=?", [c.save, now]);
    const existing = new Set(this.db.query<{actor: string}, [string]>("SELECT actor FROM npc_goals WHERE save_id=?").all(c.save).map((r) => r.actor));
    const upsert = this.db.query(`INSERT INTO npc_goals(save_id,actor,kind,expires) VALUES(?,?,?,?)
      ON CONFLICT(save_id,actor) DO UPDATE SET kind=excluded.kind, expires=excluded.expires
      WHERE npc_goals.kind<>excluded.kind`);
    for (const actor of c.actors) {
      const energy = c.states.get(actor.id)?.energy ?? actor.defaultMood.energy;
      const task = c.mode === "routine" && findActiveRoutine(actor, c.clock);
      const goal = due.has(actor.id) ? "Prepare for the upcoming appointment" : energy < 35 ?
        "Take a break" : task && task.activityId ? "Finish current task" : null;
      if (goal) upsert.run(c.save, actor.id, goal, now + 60);
      else if (existing.has(actor.id)) this.db.run("DELETE FROM npc_goals WHERE save_id=? AND actor=?", [c.save, actor.id]);
    }
    this.autonomy.advance(c, before, active, action);
  }
}
