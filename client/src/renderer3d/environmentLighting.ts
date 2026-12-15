import * as THREE from "three";
import type { Environment, Location3DScene, TimePeriod } from "@vnplayer/shared";
import { atmosphereStrength, periods, transitionMs } from "../environment";

export function lightingFor(profile: Environment, period: TimePeriod) {
  const strength = atmosphereStrength(profile);
  const dark = profile === "interior_lights_off" && period === "night";
  const light = periods[period];
  return {
    local: dark ? 0 : strength > 0
      ? { morning: .55, afternoon: .35, evening: .85, night: 1 }[period] : 1,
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

export function createLighting(
  scene: THREE.Scene, initial: Lighting, reduce = reducedMotion,
  config?: Location3DScene["lighting"], renderer?: THREE.WebGLRenderer,
) {
  const ambient = new THREE.AmbientLight(initial.ambient, initial.intensity);
  const sun = new THREE.DirectionalLight(initial.sun, initial.sunIntensity);
  sun.position.set(5, 10, 6);
  scene.add(ambient, sun);
  if (renderer && renderer.capabilities.maxTextureSize >= 4096 &&
      (navigator.hardwareConcurrency || 8) > 4) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.castShadow = true;
    sun.shadow.camera = new THREE.OrthographicCamera(-9, 9, 9, -9, .1, 30);
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = .015;
    sun.shadow.bias = -.00025;
    // Furniture and sun direction are static. Time changes only affect color and power.
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
  }
  let local = initial.local;
  const accents = (config?.lights ?? []).slice(0, 3).map(spec => {
    const intensity = THREE.MathUtils.clamp(spec.intensity, 0, 7);
    const light = new THREE.PointLight(spec.color, intensity * local,
      THREE.MathUtils.clamp(spec.distance, .1, 5));
    light.name = spec.id;
    light.position.set(spec.x, spec.y, spec.z);
    scene.add(light);
    return { light, intensity };
  });
  const tint = initial.tint.clone();
  let target = initial;
  let start = initial;
  let since = 0;
  let active = false;

  function update(next: Lighting, now: number) {
    if (next !== target) {
      start = {
        local, ambient: ambient.color.clone(), intensity: ambient.intensity,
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
    local = THREE.MathUtils.lerp(start.local, target.local, t);
    for (const { light, intensity } of accents) light.intensity = intensity * local;
    tint.lerpColors(start.tint, target.tint, t);
    active = t < 1;
  }
  return {
    tint, update,
    refreshShadows() { sun.shadow.needsUpdate = true; },
    dispose() { sun.shadow.dispose(); },
  };
}
