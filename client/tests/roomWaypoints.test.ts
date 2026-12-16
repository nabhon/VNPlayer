import { expect, test } from "bun:test";
import { roomWaypoints } from "../src/renderer3d/roomWaypoints";

const bed = { id: "bed", x: -2, y: .5, z: -3, anim: "Sleep" } as const;
const seat = { id: "chair", x: 2, y: .3, z: 1, anim: "Sit" } as const;
const floor = { id: "floor", x: 0, z: 1, anim: "Relax" } as const;
const room = {
  isPrivateRoom: true, ownerCharacterId: "owner",
  scene3d: { style: "indoor" as const, waypoints: [seat, bed, floor] },
};

test("only a resting owner takes the mattress, independent of roster order", () => {
  const { spawn, waypoints } = roomWaypoints(room, [
    { characterId: "visitor", resting: true }, { characterId: "owner", resting: true },
    { characterId: "other" }, { characterId: "extra" },
  ]);
  expect(spawn(0).waypoint).toBe(seat);
  expect(spawn(1).waypoint).toBe(bed);
  expect(spawn(2).waypoint).toBe(floor);
  expect(spawn(3)).toEqual({ waypoint: undefined, overflow: 0 });
  expect(waypoints).toEqual([seat, floor]);
});

test("awake operators and wandering visitors skip beds, public rooms keep their order", () => {
  const roster = [{ characterId: "owner" }, { characterId: "guest" }];
  const roomPlan = roomWaypoints(room, roster);
  expect(roomPlan.spawn(0).waypoint).toBe(seat);
  expect(roomPlan.spawn(1).waypoint).toBe(floor);
  expect(roomWaypoints({ ...room, isPrivateRoom: false }, roster).spawn(1).waypoint).toBe(bed);
  expect(roomWaypoints({}, roster).waypoints).toEqual([]);
});
