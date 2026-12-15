import { expect, test } from "bun:test";
import * as THREE from "three";
import { environmentFor, isNeutralTint, spriteTintRgb, tintColorMatrix, transitionMs } from "../src/environment";
import { createLighting, lightingFor } from "../src/renderer3d/environmentLighting";

test("room lights fade with the shared clock and stay off after lights-out", () => {
  const scene = new THREE.Scene();
  const day = lightingFor("interior_lights_off", "afternoon");
  const night = lightingFor("interior_lights_off", "night");
  const lamp = { id: "lamp", type: "point" as const, color: "#ffbc76",
    x: 1, y: 2, z: 3, intensity: 4, distance: 3 };
  let reduced = false;
  const rig = createLighting(scene, day, () => reduced, { lights: [lamp] });
  const point = scene.getObjectByName("lamp") as THREE.PointLight;
  expect(point.position.toArray()).toEqual([1, 2, 3]);
  expect(point.intensity).toBe(4);
  rig.update(night, 0);
  rig.update(night, transitionMs / 2);
  expect(point.intensity).toBeCloseTo(2);
  rig.update(day, transitionMs / 2);
  expect(point.intensity).toBeCloseTo(2);
  reduced = true;
  rig.update(night, transitionMs);
  expect(point.intensity).toBe(0);
  expect(rig.tint.equals(night.tint)).toBe(true);
  rig.dispose();
});

test("accents are bounded and daylight reduces their strength in windowed rooms", () => {
  const scene = new THREE.Scene();
  const lights = Array.from({ length: 5 }, (_, i) => ({
    id: String(i), type: "point" as const, color: "#ffffff", x: 0, y: 1, z: 0,
    intensity: 100, distance: 100,
  }));
  const rig = createLighting(scene, lightingFor("windowed", "afternoon"), () => true, { lights });
  const points = scene.children.filter(c => c instanceof THREE.PointLight);
  expect(points).toHaveLength(3);
  expect(points[0]!.distance).toBe(5);
  const day = points[0]!.intensity;
  rig.update(lightingFor("windowed", "night"), 0);
  expect(points[0]!.intensity).toBe(7);
  expect(day).toBeLessThan(points[0]!.intensity);
  rig.dispose();
});

test("editor override wins over auto, unknown rooms stay neutral", () => {
  expect(environmentFor({ id: "upper_deck" })).toBe("exterior");
  expect(environmentFor({ id: "upper_deck", environment: "baked" })).toBe("baked");
  expect(environmentFor({ id: "other" })).toBe("neutral");
});

test("night change follows environment", () => {
  const night = (env: Parameters<typeof lightingFor>[0]) => lightingFor(env, "night").intensity;
  expect(night("interior")).toBe(lightingFor("interior", "afternoon").intensity);
  expect(night("windowed")).toBeLessThan(night("interior"));
  expect(night("exterior")).toBeLessThan(night("windowed"));
  expect(night("interior_lights_off")).toBeLessThan(night("exterior"));
});

test("transition keeps lights and actor tint references, even when interrupted", () => {
  const scene = new THREE.Scene();
  const day = lightingFor("exterior", "afternoon");
  const night = lightingFor("exterior", "night");
  const rig = createLighting(scene, day, () => false);
  const lights = scene.children.slice();
  const tint = rig.tint;
  rig.update(night, 0);
  rig.update(night, transitionMs/2);
  const midway = tint.clone();
  expect(midway.g).toBeLessThan(day.tint.g);
  expect(midway.g).toBeGreaterThan(night.tint.g);
  rig.update(day, transitionMs/2);
  expect(tint.equals(midway)).toBe(true);
  rig.update(day, transitionMs*2);
  expect(tint.equals(day.tint)).toBe(true);
  expect(scene.children[0]).toBe(lights[0]);
  expect(scene.children[1]).toBe(lights[1]);
});

test("reduced motion skips fading", () => {
  const night = lightingFor("exterior", "night");
  const rig = createLighting(new THREE.Scene(), lightingFor("exterior", "morning"), () => true);
  rig.update(night, 1);
  expect(rig.tint.equals(night.tint)).toBe(true);
});

test("spriteTintRgb matches environment profiles and periods", () => {
  expect(isNeutralTint(spriteTintRgb("interior", "night"))).toBe(true);
  expect(isNeutralTint(spriteTintRgb("neutral", "evening"))).toBe(true);
  expect(isNeutralTint(spriteTintRgb("exterior", "afternoon"))).toBe(true);

  const [er, eg, eb] = spriteTintRgb("exterior", "evening");
  expect(er).toBeGreaterThan(eg);
  expect(eg).toBeGreaterThan(eb);

  const [nr, ng, nb] = spriteTintRgb("exterior", "night");
  expect(nb).toBeGreaterThan(ng);
  expect(ng).toBeGreaterThan(nr);

  const [wr] = spriteTintRgb("windowed", "night");
  expect(wr).toBeGreaterThan(nr);
  expect(wr).toBeLessThan(1);

  const [dr, dg, db] = spriteTintRgb("interior_lights_off", "night");
  expect(dr).toBeLessThan(nr);
  expect(db).toBeGreaterThan(dr);
  expect(isNeutralTint(spriteTintRgb("interior_lights_off", "afternoon"))).toBe(true);

  expect(tintColorMatrix([0.5, 0.75, 1])).toBe(
    "0.5000 0 0 0 0 0 0.7500 0 0 0 0 0 1.0000 0 0 0 0 0 1 0"
  );
});
