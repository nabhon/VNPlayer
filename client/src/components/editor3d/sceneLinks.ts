import type {
  Location3DProp,
  Location3DScene,
  Location3DWaypoint,
} from "@vnplayer/shared";

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

/**
 * Matches waypoints linked to a prop via the standard naming convention:
 * e.g. prop "chair_7" -> "wp_chair_7_0", or prop "sofa_8" -> "wp_sofa_8_0", "wp_sofa_8_1".
 */
export function isWaypointLinkedToProp(waypointId: string, propId: string): boolean {
  if (!waypointId || !propId) return false;
  const prefix = `wp_${propId}`;
  if (waypointId === prefix) return true;
  if (!waypointId.startsWith(`${prefix}_`)) return false;
  const suffix = waypointId.slice(prefix.length + 1);
  return /^\d+$/.test(suffix);
}

export function getLinkedWaypoints(
  scene: Location3DScene,
  propId: string
): Location3DWaypoint[] {
  return (scene.waypoints ?? []).filter((wp) => isWaypointLinkedToProp(wp.id, propId));
}

function rotateAroundPivot(
  x: number,
  z: number,
  px: number,
  pz: number,
  dRotY: number
): { x: number; z: number } {
  const ox = x - px;
  const oz = z - pz;
  const cos = Math.cos(dRotY);
  const sin = Math.sin(dRotY);
  return {
    x: round3(px + ox * cos + oz * sin),
    z: round3(pz - ox * sin + oz * cos),
  };
}

/**
 * Applies a transform patch to a prop, and when `linkNodes` is true:
 * - Translates linked waypoints (`wp_<id>_*`), child `surface` props, and matching point lights.
 * - Rotates linked waypoints and child `surface` props around the prop's pivot `(x, z)` when `rotY` changes.
 */
export function applyPropPatch(
  scene: Location3DScene,
  propId: string,
  patch: Partial<Location3DProp>,
  linkNodes: boolean
): Location3DScene {
  const props = scene.props ?? [];
  const oldProp = props.find((p) => p.id === propId);
  if (!oldProp) return scene;

  const newX = patch.x !== undefined ? patch.x : oldProp.x;
  const newY = patch.y !== undefined ? patch.y : oldProp.y ?? 0;
  const newZ = patch.z !== undefined ? patch.z : oldProp.z;
  const newRotY = patch.rotY !== undefined ? patch.rotY : oldProp.rotY ?? 0;

  const dx = newX - oldProp.x;
  const dy = newY - (oldProp.y ?? 0);
  const dz = newZ - oldProp.z;
  const dRotY = newRotY - (oldProp.rotY ?? 0);

  const hasMove = Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6 || Math.abs(dz) > 1e-6;
  const hasRot = Math.abs(dRotY) > 1e-6;

  const nextProps = props.map((p) => {
    if (p.id === propId) {
      return { ...p, ...patch };
    }
    if (linkNodes && p.surface?.parentId === propId && (hasMove || hasRot)) {
      let cx = p.x;
      let cz = p.z;
      let cy = p.y ?? 0;
      let cRotY = p.rotY ?? 0;
      if (hasRot) {
        const rotated = rotateAroundPivot(cx, cz, oldProp.x, oldProp.z, dRotY);
        cx = rotated.x;
        cz = rotated.z;
        cRotY = round4(cRotY + dRotY);
      }
      if (hasMove) {
        cx = round3(cx + dx);
        cz = round3(cz + dz);
        cy = round3(cy + dy);
      }
      return {
        ...p,
        x: cx,
        z: cz,
        ...(cy !== 0 ? { y: cy } : { y: undefined }),
        rotY: cRotY,
      };
    }
    return p;
  });

  let nextWaypoints = scene.waypoints;
  if (linkNodes && Array.isArray(scene.waypoints) && (hasMove || hasRot)) {
    nextWaypoints = scene.waypoints.map((wp) => {
      if (!isWaypointLinkedToProp(wp.id, propId)) return wp;
      let wx = wp.x;
      let wz = wp.z;
      let wy = wp.y ?? 0;
      if (hasRot) {
        const rotated = rotateAroundPivot(wx, wz, oldProp.x, oldProp.z, dRotY);
        wx = rotated.x;
        wz = rotated.z;
      }
      if (hasMove) {
        wx = round3(wx + dx);
        wz = round3(wz + dz);
        wy = round3(Math.max(0, wy + dy));
      }
      return {
        ...wp,
        x: wx,
        z: wz,
        ...(wy !== 0 ? { y: wy } : { y: undefined }),
      };
    });
  }

  let nextLighting = scene.lighting;
  if (linkNodes && scene.lighting?.lights && hasMove) {
    const hasLinkedLight = scene.lighting.lights.some((l) => l.id === propId);
    if (hasLinkedLight) {
      nextLighting = {
        lights: scene.lighting.lights.map((l) =>
          l.id === propId
            ? {
                ...l,
                x: round3(l.x + dx),
                y: round3(Math.max(0, l.y + dy)),
                z: round3(l.z + dz),
              }
            : l
        ),
      };
    }
  }

  return {
    ...scene,
    props: nextProps,
    ...(nextWaypoints !== undefined ? { waypoints: nextWaypoints } : {}),
    ...(nextLighting !== undefined ? { lighting: nextLighting } : {}),
  };
}

/**
 * Duplicates a prop (offset by +0.5 on X/Z) and, when `linkNodes` is true,
 * duplicates its linked `wp_<id>_*` waypoints with renamed IDs.
 */
export function duplicatePropInScene(
  scene: Location3DScene,
  propId: string,
  linkNodes: boolean
): { scene: Location3DScene; newPropId: string } | null {
  const props = scene.props ?? [];
  const source = props.find((p) => p.id === propId);
  if (!source) return null;

  const taken = new Set(props.map((p) => p.id));
  const base = source.id.replace(/_\d+$/, "");
  let n = 1;
  let newPropId = `${base}_${n}`;
  while (taken.has(newPropId)) {
    n++;
    newPropId = `${base}_${n}`;
  }

  const nx = round3(Math.min(5.2, source.x + 0.5));
  const nz = round3(Math.min(5.2, source.z + 0.5));
  const dx = nx - source.x;
  const dz = nz - source.z;

  const copy: Location3DProp = {
    ...(JSON.parse(JSON.stringify(source)) as Location3DProp),
    id: newPropId,
    x: nx,
    z: nz,
  };
  delete copy.surface;

  let nextWaypoints = scene.waypoints;
  if (linkNodes && Array.isArray(scene.waypoints)) {
    const linked = scene.waypoints.filter((wp) => isWaypointLinkedToProp(wp.id, propId));
    if (linked.length > 0) {
      const clonedWps = linked.map((wp, idx) => ({
        ...wp,
        id: `wp_${newPropId}_${idx}`,
        x: round3(wp.x + dx),
        z: round3(wp.z + dz),
      }));
      nextWaypoints = [...scene.waypoints, ...clonedWps];
    }
  }

  return {
    newPropId,
    scene: {
      ...scene,
      props: [...props, copy],
      ...(nextWaypoints !== undefined ? { waypoints: nextWaypoints } : {}),
    },
  };
}

/**
 * Deletes a prop and, when `linkNodes` is true, removes its linked `wp_<id>_*` waypoints.
 */
export function deletePropInScene(
  scene: Location3DScene,
  propId: string,
  linkNodes: boolean
): Location3DScene {
  const nextProps = (scene.props ?? []).filter((p) => p.id !== propId);
  const nextWaypoints =
    linkNodes && Array.isArray(scene.waypoints)
      ? scene.waypoints.filter((wp) => !isWaypointLinkedToProp(wp.id, propId))
      : scene.waypoints;

  return {
    ...scene,
    props: nextProps,
    ...(nextWaypoints !== undefined ? { waypoints: nextWaypoints } : {}),
  };
}

/**
 * Creates a new waypoint linked to a prop (or standalone if prop is null).
 */
export function createWaypointForProp(
  scene: Location3DScene,
  prop: Location3DProp | null,
  anim: "Sit" | "Sleep" | "Relax"
): { scene: Location3DScene; waypoint: Location3DWaypoint } {
  const existing = scene.waypoints ?? [];
  const taken = new Set(existing.map((w) => w.id));

  let id: string;
  if (prop) {
    let idx = 0;
    id = `wp_${prop.id}_${idx}`;
    while (taken.has(id)) {
      idx++;
      id = `wp_${prop.id}_${idx}`;
    }
  } else {
    let idx = 1;
    id = `wp_floor_${idx}`;
    while (taken.has(id)) {
      idx++;
      id = `wp_floor_${idx}`;
    }
  }

  const defaultY = anim === "Sit" ? 0.3 : anim === "Sleep" ? 0.35 : 0;
  const waypoint: Location3DWaypoint = {
    id,
    x: prop ? round3(prop.x) : 0,
    z: prop ? round3(prop.z) : 0,
    ...(defaultY > 0 ? { y: round3((prop?.y ?? 0) + defaultY) } : {}),
    facing: 1,
    anim,
  };

  return {
    waypoint,
    scene: {
      ...scene,
      waypoints: [...existing, waypoint],
    },
  };
}
