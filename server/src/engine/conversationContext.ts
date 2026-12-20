import type { LoadedCharacter, LoadedLocation, RoamSceneState } from "@vnplayer/shared";
import type { WorldStateManager } from "./worldState.ts";
import { makeGroupKey } from "./groupTurn.ts";
import { formatTime } from "./clock.ts";
import {
  activityFor,
  findActiveRoutine,
  findNextRoutine,
  minutesUntilPreferredRest,
} from "./routine.ts";
import { minute } from "./schedule.ts";

function locationLabel(locations: readonly LoadedLocation[], id: string): string {
  return locations.find((l) => l.id === id)?.name ?? id;
}

export function conversationContext(
  world: WorldStateManager,
  scene: RoamSceneState,
  actors: LoadedCharacter[],
  message: string,
  remote = false,
  regenerateId?: number,
  options?: {
    speakerId?: string;
    userName?: string;
    allLocations?: readonly LoadedLocation[];
  }
) {
  const roster = makeGroupKey(actors.map((a) => a.id));
  const facts: string[] = [];
  const save = world.getActiveSaveId();
  const now = minute(scene.clock);
  const userName = options?.userName?.trim() || world.getPlayerName() || "Doctor";
  const locations = options?.allLocations ?? scene.allLocations;
  const focusActor =
    (options?.speakerId ? actors.find((a) => a.id === options.speakerId) : undefined) ??
    (actors.length === 1 ? actors[0] : undefined);

  const allAppointments = world.schedule?.list(save, false) ?? [];
  const activeAppointments = allAppointments.filter(
    (a) => a.status === "pending" || a.status === "confirmed"
  );
  const meeting = activeAppointments.find(
    (a) =>
      a.status === "confirmed" &&
      actors.every((actor) => a.participants.includes(actor.id))
  );

  // 1. Why the character is here & what they are doing right now
  if (focusActor) {
    const trip = world.schedule?.autonomy.activeTrip(save, focusActor.id, now);
    const activeRoutine = findActiveRoutine(focusActor, scene.clock);
    const presentEntry = !remote
      ? scene.presentNpcs.find((n) => n.characterId === focusActor.id)
      : undefined;

    if (trip) {
      const fromName = locationLabel(locations, trip.from);
      const minsLeft = Math.max(0, trip.leave - now);
      const reasonShort = trip.reason.split(" · ")[0] || trip.reason;
      facts.push(
        `Why you're here: You walked over on your own from ${fromName} (${reasonShort})${minsLeft > 0 ? `, planning to head back in ~${minsLeft} min` : ""}.`
      );
    } else if (activeRoutine && (remote || activeRoutine.locationId === scene.location.id)) {
      const act = presentEntry?.activity ?? activityFor(activeRoutine.locationId, scene.clock.minuteOfDay, activeRoutine.activityId);
      facts.push(
        `Current schedule: ${activeRoutine.from}–${activeRoutine.to} at ${locationLabel(locations, activeRoutine.locationId)}${act ? ` (${act})` : ""}.`
      );
    } else if (presentEntry?.activity) {
      facts.push(`What you were just doing: ${presentEntry.activity}.`);
    }
  }

  // 2. What's coming up next (confirmed appointment, next routine shift, or rest time)
  if (meeting) {
    facts.push(
      `Upcoming confirmed appointment with ${userName}: ${meeting.activity} at ${meeting.venue} on Day ${Math.floor(meeting.start / 1440) + 1} (in ${Math.max(0, meeting.start - now)} min).`
    );
  } else if (focusActor) {
    const nextShift = findNextRoutine(focusActor, scene.clock);
    if (nextShift && nextShift.minutesUntil <= 120) {
      const nextLoc = locationLabel(locations, nextShift.block.locationId);
      const nextAct = activityFor(
        nextShift.block.locationId,
        nextShift.block.from ? Number(nextShift.block.from.split(":")[0]) * 60 : scene.clock.minuteOfDay,
        nextShift.block.activityId
      );
      facts.push(
        `Coming up next: ${nextLoc} at ${nextShift.block.from} (in ${nextShift.minutesUntil} min)${nextAct ? ` — ${nextAct}` : ""}.`
      );
    } else {
      const restSoon = minutesUntilPreferredRest(focusActor, scene.clock);
      if (restSoon && restSoon.minutesUntil <= 60) {
        facts.push(
          `Rest window approaching: You usually turn in around ${restSoon.from} (in ${restSoon.minutesUntil} min).`
        );
      } else {
        const goal = world.schedule?.goal(save, focusActor.id, now);
        if (goal) {
          facts.push(`Current priority: ${goal}.`);
        }
      }
    }
  }

  // 3. Recently skipped appointment consequence (within last 24 game hours)
  if (focusActor) {
    const skipped = [...allAppointments]
      .reverse()
      .find(
        (a) =>
          a.status === "skipped" &&
          a.participants.includes(focusActor.id) &&
          now >= a.start &&
          now - a.end <= 1440
      );
    if (skipped) {
      const dayNum = Math.floor(skipped.start / 1440) + 1;
      facts.push(
        `Unresolved missed plan: You and ${userName} had a confirmed plan for ${skipped.activity} at ${skipped.venue} (Day ${dayNum}, ${formatTime(skipped.start)}), and ${userName} never showed up.`
      );
    }
  }

  // 4. Shared travel transition & other active group activities
  if (!remote) {
    const travel = world.getTransition(roster, scene.location.id, regenerateId);
    if (travel) facts.push(travel);
    const otherActivities = scene.presentNpcs.filter(
      (n) =>
        n.activity &&
        actors.some((a) => a.id === n.characterId) &&
        n.characterId !== focusActor?.id
    );
    if (otherActivities.length) {
      facts.push(otherActivities.map((n) => `${n.name}: ${n.activity}`).join("; "));
    }
  }

  // 5. Relevant shared / witnessed / secondhand memories (up to 3)
  const memory = world.schedule?.knowledge.recall(
    save,
    now,
    actors.map((a) => a.id),
    message,
    remote ? undefined : scene.location.id,
    userName
  );
  if (memory) facts.push(memory);
  return facts.length ? "[Your Current Situation]\n" + facts.join("\n") : "";
}

export function parseOptions(raw: string) {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  function list(value: unknown, count: number): string[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((s): s is string => typeof s === "string")
      .map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 600))].slice(0, count);
  }
  try {
    const value = JSON.parse(text);
    const choices = list(Array.isArray(value) ? value : value?.choices, 3);
    const interactions = list(value?.interactions, 2).filter((s) => !choices.includes(s));
    return { choices, interactions };
  } catch {
    const lines = text.split("\n").filter((line) => /^\s*(?:[-•]|\d+[.)])\s+/.test(line));
    return { choices: list(lines.map((line) => line.replace(/^\s*(?:[-•]|\d+[.)])\s+/, "")), 3), interactions: [] };
  }
}
