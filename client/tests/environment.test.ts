import { expect, test } from "bun:test";
import * as THREE from "three";
import { environmentFor, transitionMs } from "../src/environment";
import { createLighting, lightingFor } from "../src/renderer3d/environmentLighting";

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
