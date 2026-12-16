import type { LocationConfig, PresentNpc } from "@vnplayer/shared";

/** Keep beds out of the visitor, overflow and wandering pools, even when the owner is away. */
export function roomWaypoints(
  location: Pick<LocationConfig, "scene3d" | "isPrivateRoom" | "ownerCharacterId">,
  actors: readonly Pick<PresentNpc, "characterId" | "resting">[],
) {
  const points = location.scene3d?.waypoints ?? [];
  const bed = location.isPrivateRoom ? points.find(p => p.anim === "Sleep") : undefined;
  const waypoints = bed ? points.filter(p => p.anim !== "Sleep") : points;
  const sleeper = bed ? actors.findIndex(npc =>
    npc.resting && npc.characterId === location.ownerCharacterId) : -1;

  function spawn(index: number) {
    if (index === sleeper) return { waypoint: bed, overflow: -1 };
    const slot = sleeper >= 0 && index > sleeper ? index - 1 : index;
    return { waypoint: waypoints[slot], overflow: slot - waypoints.length };
  }

  return { waypoints, spawn };
}
