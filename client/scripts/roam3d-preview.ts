import * as THREE from "three";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { RoomBackdrop } from "../src/components/RoomBackdrop";
import { environmentFor } from "../src/environment";
import { addFoundation } from "../src/renderer3d/roomFoundation";
import { createLighting, lightingFor } from "../src/renderer3d/environmentLighting";
import { furnitureLoader } from "../src/renderer3d/furniture";
import { roomFloor } from "../src/renderer3d/roomFloor";

// Standalone contact sheet. Use the same material and transform code as the stage.
async function review() {
  const { files, rows } = (window as any).preview;
  const url = (key: string) => files[key] ?? files[key.split("/").pop()!];
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(480, 258);
  const textureLoader = new THREE.TextureLoader();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const fade = ctx.createRadialGradient(64,64,4,64,64,64);
  fade.addColorStop(0,"#000a");
  fade.addColorStop(1,"#0000");
  ctx.fillStyle = fade;
  ctx.fillRect(0,0,128,128);
  const shade = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false,
  });
  for (const row of rows) {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = row.label;
    document.querySelector("main")!.append(figure);
    const scene = new THREE.Scene();
    const location = { ...row, id: row.label };
    const rig = createLighting(scene, lightingFor(environmentFor(location), row.period ?? "afternoon"),
      undefined, row.lighting, row.size ? undefined : renderer);
    const resources: { dispose(): void }[] = [];
    const load = furnitureLoader(url, resource => resources.push(resource));
    const props = await Promise.all(row.props.map(load));
    for (const [index, prop] of props.entries()) {
      scene.add(prop);
      const bounds = new THREE.Box3().setFromObject(prop);
      const d = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      if (Math.abs(center.x - prop.position.x) > .002 ||
          Math.abs(center.z - prop.position.z) > .002 ||
          Math.abs(bounds.min.y - prop.position.y) > .002 || bounds.isEmpty()) {
        throw new Error("Incorrect prefab bounds: " + row.label + " " + row.props[index].objUrl);
      }
      if (!row.detail && !row.size && !row.props[index].surface && d.y >= .08) {
        const { x, z } = prop.position;
        const plane = new THREE.PlaneGeometry(Math.min(d.x+.9,11.4-2*Math.abs(x)),
                                              Math.min(d.z+.9,11.4-2*Math.abs(z)));
        const shadow = new THREE.Mesh(plane,shade);
        shadow.rotation.x = -Math.PI/2;
        shadow.position.set(x,.018,z);
        resources.push(plane);
        scene.add(shadow);
      }
    }
    if (row.floorTexture) {
      const texture = await textureLoader.loadAsync(url(row.floorTexture));
      texture.colorSpace = THREE.SRGBColorSpace;
      const map = roomFloor(texture, row.floorTexture.replaceAll("\\","/"));
      const top = new THREE.MeshStandardMaterial({
        map, color: row.floorColor ?? "#ffffff", roughness: .78, metalness: .18,
      });
      addFoundation(scene, top, resources);
      resources.push(map);
    }
    const [w,h,d] = row.size ?? [0,0,0];
    const focus = new THREE.Vector3(0, row.size ? h/2 : .4, 0);
    let k = row.size ? Math.max(.1, (w+d)*.29 + h*.6, (w+d)*.24) : 4.57;
    if (row.detail) {
      const box = new THREE.Box3();
      for (const item of props.slice(1)) box.expandByObject(item);
      box.getCenter(focus);
      const span = box.getSize(new THREE.Vector3());
      k = Math.max(.64, .25*(span.x+span.z) + .6*span.y);
    }
    const camera = new THREE.OrthographicCamera(-k*480/258,k*480/258,k,-k,.01,100);
    camera.position.set(11,5.8,11).add(focus);
    camera.lookAt(focus);
    renderer.render(scene,camera);
    const target = document.createElement("canvas");
    target.width = 480;
    target.height = 258;
    target.getContext("2d")!.drawImage(renderer.domElement,0,0);
    if (row.background) {
      const room = document.createElement("div");
      room.className = "room";
      const backdrop = document.createElement("div");
      room.append(backdrop, target);
      createRoot(backdrop).render(createElement(RoomBackdrop, {
        location, period: row.period, src: url(row.background),
      }));
      caption.textContent += " · " + row.period;
      figure.append(room, caption);
    } else figure.append(target, caption);
    rig.dispose();
    resources.forEach(r => r.dispose());
  }
  renderer.dispose();
}
review().catch(error => document.body.innerText = String(error.stack ?? error));
