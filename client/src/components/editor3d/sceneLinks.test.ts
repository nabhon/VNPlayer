import { describe, expect, test } from "bun:test";
import type { Location3DScene } from "@vnplayer/shared";
import {
  applyPropPatch,
  createWaypointForProp,
  deletePropInScene,
  duplicatePropInScene,
  isWaypointLinkedToProp,
} from "./sceneLinks.ts";

function sampleScene(): Location3DScene {
  return {
    style: "indoor",
    props: [
      {
        id: "sofa_8",
        objUrl: "/assets/locations/bar/props/sofa.obj",
        textureUrl: "/assets/locations/bar/props/sofa.png",
        x: 2,
        z: 1,
        scale: 0.34,
        rotY: 0,
      },
      {
        id: "lamp_1",
        objUrl: "/assets/locations/bar/props/lamp.obj",
        textureUrl: "/assets/locations/bar/props/lamp.png",
        x: 2.5,
        y: 0.6,
        z: 1,
        scale: 0.34,
        rotY: 0,
        surface: { parentId: "sofa_8", offsetX: 0.5, offsetZ: 0 },
      },
    ],
    waypoints: [
      { id: "wp_sofa_8_0", x: 2, y: 0.3, z: 1.5, facing: 1, anim: "Sit" },
      { id: "wp_sofa_8_1", x: 2, y: 0.3, z: 0.5, facing: 1, anim: "Sit" },
      { id: "wp_floor_1", x: 0, z: 0, facing: 1, anim: "Relax" },
    ],
  };
}

describe("sceneLinks", () => {
  test("isWaypointLinkedToProp matches wp_<propId> and wp_<propId>_<num> only", () => {
    expect(isWaypointLinkedToProp("wp_sofa_8_0", "sofa_8")).toBe(true);
    expect(isWaypointLinkedToProp("wp_sofa_8_12", "sofa_8")).toBe(true);
    expect(isWaypointLinkedToProp("wp_sofa_8", "sofa_8")).toBe(true);
    expect(isWaypointLinkedToProp("wp_sofa_80_0", "sofa_8")).toBe(false);
    expect(isWaypointLinkedToProp("wp_floor_1", "sofa_8")).toBe(false);
  });

  test("moving a prop shifts linked waypoints and surface children when linkNodes is true", () => {
    const next = applyPropPatch(sampleScene(), "sofa_8", { x: 3.5, z: -1 }, true);
    const wp0 = next.waypoints?.find((w) => w.id === "wp_sofa_8_0");
    const wp1 = next.waypoints?.find((w) => w.id === "wp_sofa_8_1");
    const floor = next.waypoints?.find((w) => w.id === "wp_floor_1");
    const lamp = next.props?.find((p) => p.id === "lamp_1");

    expect(wp0?.x).toBe(3.5);
    expect(wp0?.z).toBe(-0.5);
    expect(wp1?.x).toBe(3.5);
    expect(wp1?.z).toBe(-1.5);
    expect(floor?.x).toBe(0);
    expect(floor?.z).toBe(0);
    expect(lamp?.x).toBe(4);
    expect(lamp?.z).toBe(-1);
  });

  test("rotating a prop orbits linked waypoints around prop pivot", () => {
    const next = applyPropPatch(sampleScene(), "sofa_8", { rotY: Math.PI / 2 }, true);
    const wp0 = next.waypoints?.find((w) => w.id === "wp_sofa_8_0");
    const wp1 = next.waypoints?.find((w) => w.id === "wp_sofa_8_1");
    // (0, +0.5) rotated +90deg around +Y -> (+0.5, 0)
    expect(wp0?.x).toBeCloseTo(2.5, 2);
    expect(wp0?.z).toBeCloseTo(1, 2);
    // (0, -0.5) rotated +90deg around +Y -> (-0.5, 0)
    expect(wp1?.x).toBeCloseTo(1.5, 2);
    expect(wp1?.z).toBeCloseTo(1, 2);
  });

  test("linkNodes=false leaves waypoints untouched", () => {
    const next = applyPropPatch(sampleScene(), "sofa_8", { x: 4, z: 4 }, false);
    const wp0 = next.waypoints?.find((w) => w.id === "wp_sofa_8_0");
    expect(wp0?.x).toBe(2);
    expect(wp0?.z).toBe(1.5);
  });

  test("duplicatePropInScene duplicates linked waypoints with renamed IDs", () => {
    const res = duplicatePropInScene(sampleScene(), "sofa_8", true);
    expect(res).not.toBeNull();
    expect(res!.newPropId).toBe("sofa_1");
    const dupWp0 = res!.scene.waypoints?.find((w) => w.id === "wp_sofa_1_0");
    const dupWp1 = res!.scene.waypoints?.find((w) => w.id === "wp_sofa_1_1");
    expect(dupWp0?.x).toBe(2.5);
    expect(dupWp0?.z).toBe(2);
    expect(dupWp1?.x).toBe(2.5);
    expect(dupWp1?.z).toBe(1);
  });

  test("deletePropInScene deletes linked waypoints when linkNodes is true", () => {
    const next = deletePropInScene(sampleScene(), "sofa_8", true);
    expect(next.waypoints?.map((w) => w.id)).toEqual(["wp_floor_1"]);
  });

  test("createWaypointForProp creates unique wp_<propId>_N sit node", () => {
    const base = sampleScene();
    const { waypoint } = createWaypointForProp(base, base.props![0]!, "Sit");
    expect(waypoint.id).toBe("wp_sofa_8_2");
    expect(waypoint.x).toBe(2);
    expect(waypoint.y).toBe(0.3);
    expect(waypoint.z).toBe(1);
    expect(waypoint.anim).toBe("Sit");
  });
});
