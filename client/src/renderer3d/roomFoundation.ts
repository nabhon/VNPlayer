import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export function addFoundation(
  scene: THREE.Scene, top: THREE.Material,
  resources: { dispose(): void }[],
) {
  const graphite = new THREE.MeshStandardMaterial({
    color: 0x374458, roughness: .52, metalness: .32,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0x9aaaba, roughness: .42, metalness: .42,
  });
  // Keep the playable surface and its UVs square at y=0.
  const floor = new THREE.Mesh(new THREE.BoxGeometry(11.4, .1, 11.4),
    [graphite, graphite, top, graphite, graphite, graphite]);
  floor.position.y = -.05;
  floor.receiveShadow = true;
  const seam = new THREE.Mesh(new RoundedBoxGeometry(11.44, .05, 11.44, 1, .02), steel);
  seam.position.y = -.125;
  const base = new THREE.Mesh(new RoundedBoxGeometry(11.49, .28, 11.49, 2, .085), graphite);
  base.position.y = -.29;

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.filter = "blur(16px)";
  ctx.fillRect(48, 48, 416, 416);
  const map = new THREE.CanvasTexture(canvas);
  const shade = new THREE.MeshBasicMaterial({
    map, transparent: true, opacity: .62, depthWrite: false,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), shade);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -.52;
  scene.add(floor, seam, base, shadow);
  resources.push(top, graphite, steel, map, shade,
    floor.geometry, seam.geometry, base.geometry, shadow.geometry);
}
