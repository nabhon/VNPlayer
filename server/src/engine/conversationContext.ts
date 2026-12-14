import type { LoadedCharacter, RoamSceneState } from "@vnplayer/shared";
import type { WorldStateManager } from "./worldState.ts";
import { makeGroupKey } from "./groupTurn.ts";
import { minute } from "./schedule.ts";

export function conversationContext(world: WorldStateManager, scene: RoamSceneState,
  actors: LoadedCharacter[], message: string, remote = false, regenerateId?: number) {
  const roster = makeGroupKey(actors.map((a) => a.id));
  const facts: string[] = [];
  const save = world.getActiveSaveId();
  const now = minute(scene.clock);
  const meeting = world.schedule?.list(save, true).find((a) => a.status === "confirmed" &&
    actors.every((actor) => a.participants.includes(actor.id)));
  if (meeting) {
    facts.push("Confirmed meeting: " + meeting.activity + " at " + meeting.venue +
      " on day " + (Math.floor(meeting.start / 1440) + 1) + " in " + Math.max(0, meeting.start - now) + " minutes.");
  } else if (actors.length === 1) {
    const goal = world.schedule?.goal(save, actors[0].id, now);
    if (goal) facts.push("Personal goal for " + actors[0].name + ": " + goal + ". Mention only if relevant.");
  }
  if (!remote) {
    const travel = world.getTransition(roster, scene.location.id, regenerateId);
    if (travel) facts.push(travel);
    const activities = scene.presentNpcs.filter((n) => n.activity && actors.some((a) => a.id === n.characterId));
    if (activities.length) facts.push(activities.map((n) => n.name + ": " + n.activity).join("; "));
  }
  const memory = world.encounters?.history(world.getActiveSaveId()).find((item) =>
    item.pair.some((id) => actors.some((a) => a.id === id)) &&
    (item.pair.every((id) => actors.some((a) => a.id === id)) ||
      item.pair.some((id) => !actors.some((a) => a.id === id) && message.toLowerCase().includes(id.toLowerCase())) ||
      (!remote && item.day === scene.clock.day && item.locationId === scene.location.id)));
  if (memory && actors.every((a) => memory.pair.includes(a.id))) {
    facts.push(`Earlier between ${memory.pair.join(" and ")} on day ${memory.day}: ${memory.summary}. Do not assume the player heard it.`);
  }
  return facts.length ? "[Scene continuity]\n" + facts.join("\n") : "";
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
