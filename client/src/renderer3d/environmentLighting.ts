import * as THREE from "three";
import type { Environment, TimePeriod } from "@vnplayer/shared";
import { atmosphereStrength, periods, transitionMs } from "../environment";

export function lightingFor(profile: Environment, period: TimePeriod) {
  const strength = atmosphereStrength(profile);
  const dark = profile === "interior_lights_off" && period === "night";
  const light = periods[period];
  return {
    ambient: new THREE.Color(0xffffff).lerp(new THREE.Color(light.color), dark ? .95 : strength),
    intensity: dark ? .4 : THREE.MathUtils.lerp(1.1, light.intensity, strength),
    sun: new THREE.Color(0xe0f2fe).lerp(new THREE.Color(light.color), dark ? 1 : strength),
    sunIntensity: dark ? .22 : THREE.MathUtils.lerp(.85, light.intensity * .78, strength),
    tint: dark ? new THREE.Color(0x93add8) :
      new THREE.Color(0xffffff).lerp(new THREE.Color(light.tint), strength),
  };
}

type Lighting = ReturnType<typeof lightingFor>;

function reducedMotion() {
  return document.documentElement.dataset.motion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function createLighting(scene: THREE.Scene, initial: Lighting, reduce = reducedMotion) {
  const ambient = new THREE.AmbientLight(initial.ambient, initial.intensity);
  const sun = new THREE.DirectionalLight(initial.sun, initial.sunIntensity);
  sun.position.set(5, 10, 6);
  scene.add(ambient, sun);
  const tint = initial.tint.clone();
  let target = initial;
  let start = initial;
  let since = 0;
  let active = false;

  function update(next: Lighting, now: number) {
    if (next !== target) {
      start = {
        ambient: ambient.color.clone(), intensity: ambient.intensity,
        sun: sun.color.clone(), sunIntensity: sun.intensity, tint: tint.clone(),
      };
      target = next;
      since = now;
      active = true;
    }
    if (!active) return;
    const t = reduce() ? 1 : THREE.MathUtils.smoothstep(now - since, 0, transitionMs);
    ambient.color.lerpColors(start.ambient, target.ambient, t);
    ambient.intensity = THREE.MathUtils.lerp(start.intensity, target.intensity, t);
    sun.color.lerpColors(start.sun, target.sun, t);
    sun.intensity = THREE.MathUtils.lerp(start.sunIntensity, target.sunIntensity, t);
    tint.lerpColors(start.tint, target.tint, t);
    active = t < 1;
  }
  return { tint, update };
}
