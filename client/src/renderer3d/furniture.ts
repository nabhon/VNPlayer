import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { Location3DMesh, Location3DProp } from "@vnplayer/shared";

type Resource = THREE.Material | THREE.BufferGeometry | THREE.Texture;

/** Share identical parts within one stage. The owner disposes resources on unmount. */
export function furnitureLoader(
  asset: (path: string) => string,
  retain: (resource: Resource) => void,
) {
  const loader = new OBJLoader();
  const textures = new THREE.TextureLoader();
  const meshes = new Map<string, Promise<THREE.Group>>();
  const materials = new Map<string, Promise<THREE.Material>>();

  function material(part: Location3DMesh) {
    const key = part.textureUrl + (part.cutout ? ":cutout" : "");
    let result = materials.get(key);
    if (!result) {
      result = textures.loadAsync(asset(part.textureUrl)).then(map => {
        map.colorSpace = THREE.SRGBColorSpace;
        const mat = new THREE.MeshStandardMaterial({
          map, roughness: 0.78, metalness: 0.08,
          alphaTest: part.cutout ? 0.45 : 0,
          side: part.cutout ? THREE.DoubleSide : THREE.FrontSide,
        });
        retain(map);
        retain(mat);
        return mat;
      });
      materials.set(key, result);
    }
    return result;
  }

  async function loadPart(part: Location3DMesh) {
    let mesh = meshes.get(part.objUrl);
    if (!mesh) {
      mesh = loader.loadAsync(asset(part.objUrl)).then(group => {
        group.traverse(child => {
          if (child instanceof THREE.Mesh) retain(child.geometry);
        });
        return group;
      });
      meshes.set(part.objUrl, mesh);
    }
    const [original, mat] = await Promise.all([mesh, material(part)]);
    const group = original.clone();
    group.traverse(child => {
      if (child instanceof THREE.Mesh) {
        child.material = mat;
        child.castShadow = child.receiveShadow = true;
      }
    });
    if (part.matrix) {
      group.matrix.fromArray(part.matrix);
      group.matrixAutoUpdate = false;
    }
    return group;
  }

  return async (prop: Location3DProp) => {
    const group = new THREE.Group();
    group.add(...await Promise.all([prop, ...(prop.parts ?? [])].map(loadPart)));
    // Static matrices must be propagated before measuring the shared pivot.
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const center = box.getCenter(new THREE.Vector3());
    group.position.set(-center.x, -box.min.y, -center.z);
    const pivot = new THREE.Group();
    pivot.add(group);
    pivot.scale.setScalar(prop.scale);
    pivot.position.set(prop.x, prop.y ?? 0, prop.z);
    pivot.rotation.y = prop.rotY ?? 0;
    pivot.updateMatrixWorld(true);
    return pivot;
  };
}
