import { environmentFor } from "../environment";
import { createLighting, lightingFor } from "../renderer3d/environmentLighting";
import { RoomBackdrop } from "./RoomBackdrop";
import { roomFloor } from "../renderer3d/roomFloor";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { furnitureLoader } from "../renderer3d/furniture";
import type { Location3DWaypoint, PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { SpineThreeMesh } from "../renderer3d/spineThreeMesh.ts";
import { useAssetUrl } from "../hooks/useAssetPreloader.ts";

export interface Roam3DStageProps {
  scene: RoamSceneState;
  onSelectNpc: (npc: PresentNpc) => void;
}

interface HoveredTag {
  npc: PresentNpc;
  x: number;
  y: number;
  animName: string | null;
}

interface ActorHandle {
  npc: PresentNpc;
  root: THREE.Group;
  hitbox: THREE.Mesh;
  spine: SpineThreeMesh | null;
  fallbackMesh: THREE.Mesh | null;
  state: "idle" | "walk" | "interact";
  timer: number;
  path: Array<{ x: number; y: number; z: number }>;
  targetX: number;
  targetY: number;
  targetZ: number;
  facing: 1 | -1;
  waypointId?: string;
  targetWaypoint?: Location3DWaypoint;
}

interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const GRID_STEP = 0.5;
const GRID_MIN = -5.2;
const GRID_MAX = 5.2;
const GRID_N = Math.round((GRID_MAX - GRID_MIN) / GRID_STEP) + 1;

function isBlockedCell(gx: number, gz: number, obstacles: readonly ObstacleBox[]): boolean {
  const wx = GRID_MIN + gx * GRID_STEP;
  const wz = GRID_MIN + gz * GRID_STEP;
  for (const b of obstacles) {
    if (wx >= b.minX && wx <= b.maxX && wz >= b.minZ && wz <= b.maxZ) return true;
  }
  return false;
}

function findFloorPath(
  sx: number,
  sz: number,
  tx: number,
  tz: number,
  ty: number,
  obstacles: readonly ObstacleBox[]
): Array<{ x: number; y: number; z: number }> {
  if (obstacles.length === 0) return [{ x: tx, y: ty, z: tz }];

  const toGrid = (v: number) =>
    Math.max(0, Math.min(GRID_N - 1, Math.round((v - GRID_MIN) / GRID_STEP)));
  const startGx = toGrid(sx);
  const startGz = toGrid(sz);
  const goalGx = toGrid(tx);
  const goalGz = toGrid(tz);

  if (startGx === goalGx && startGz === goalGz) return [{ x: tx, y: ty, z: tz }];

  // BFS on 8-connected grid (tiny 21x21 grid -> <0.1ms)
  const total = GRID_N * GRID_N;
  const visited = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue: number[] = [];

  const startIdx = startGz * GRID_N + startGx;
  const goalIdx = goalGz * GRID_N + goalGx;
  visited[startIdx] = 1;
  queue.push(startIdx);

  const dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];

  let found = false;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const cx = cur % GRID_N;
    const cz = (cur - cx) / GRID_N;
    for (const [dx, dz] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= GRID_N || nz < 0 || nz >= GRID_N) continue;
      const nIdx = nz * GRID_N + nx;
      if (visited[nIdx]) continue;
      // Allow stepping into start/goal cells even if adjacent to furniture (e.g. sofa sit)
      if (nIdx !== goalIdx && isBlockedCell(nx, nz, obstacles)) continue;
      visited[nIdx] = 1;
      parent[nIdx] = cur;
      queue.push(nIdx);
    }
  }

  if (!found) return [{ x: tx, y: ty, z: tz }];

  const result: Array<{ x: number; y: number; z: number }> = [];
  let trace = parent[goalIdx];
  while (trace !== -1 && trace !== startIdx) {
    const gx = trace % GRID_N;
    const gz = (trace - gx) / GRID_N;
    result.push({ x: GRID_MIN + gx * GRID_STEP, y: 0, z: GRID_MIN + gz * GRID_STEP });
    trace = parent[trace];
  }
  result.reverse();
  result.push({ x: tx, y: ty, z: tz });
  return result;
}

const ROOM_HALF_W = 4.7;
const ROOM_HALF_D = 4.7;

function createFloorGridTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#141922";
  ctx.fillRect(0, 0, size, size);

  // Subtle metallic floor panels
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.lineWidth = 2;
  const step = 64;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  // Rhodes Island cyan accent crosshairs at intersections
  ctx.fillStyle = "rgba(34, 211, 238, 0.25)";
  for (let x = 0; x <= size; x += step * 2) {
    for (let y = 0; y <= size; y += step * 2) {
      ctx.fillRect(x - 3, y - 1, 6, 2);
      ctx.fillRect(x - 1, y - 3, 2, 6);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 2.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.62)");
  grad.addColorStop(0.55, "rgba(0, 0, 0, 0.28)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function Roam3DStage({ scene, onSelectNpc }: Roam3DStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onSelectNpcRef = useRef(onSelectNpc);
  onSelectNpcRef.current = onSelectNpc;
  const assetUrl = useAssetUrl();
  const assetUrlRef = useRef(assetUrl);
  assetUrlRef.current = assetUrl;

  const [hovered, setHovered] = useState<HoveredTag | null>(null);
  const [loadedCount, setLoadedCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const profile = environmentFor(scene.location);
  const period = scene.clock.period;
  const target = useMemo(() => lightingFor(profile, period), [profile, period]);
  const lightingRef = useRef(target);
  lightingRef.current = target;

  const npcSignature = scene.presentNpcs
    .map((n) => `${n.characterId}:${n.resting ? 1 : 0}:${n.sdSpine?.skelUrl ?? "2d"}`)
    .join("|");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    setLoadedCount(0);
    setLoadError(null);
    setHovered(null);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0, 0);
    container.appendChild(renderer.domElement);

    const threeScene = new THREE.Scene();

    // Locked 45-degree orthographic isometric camera -> crisp 90-deg diamond floor
    const frustumSize = 9.6;
    const aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
    const camera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.1,
      60
    );
    camera.position.set(11, 6.2, 11);
    camera.lookAt(0, 0.4, 0);

    const lighting = createLighting(threeScene, lightingRef.current);

    // --- Locked 45-deg Isometric Diamond Floor Slab (No Walls) ---
    const scene3d = scene.location.scene3d;
    const texLoader = new THREE.TextureLoader();
    const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

    const defaultFloorTex = createFloorGridTexture();
    defaultFloorTex.repeat.set(5, 5);
    disposables.push(defaultFloorTex);

    const SLAB_W = 11.4;
    const SLAB_D = 11.4;
    const SLAB_H = 0.36;

    const floorTopMat = new THREE.MeshStandardMaterial({
      map: defaultFloorTex,
      color: scene3d?.floorColor ?? "#ffffff",
      roughness: 0.78,
      metalness: 0.18,
    });
    const slabSideMat = new THREE.MeshStandardMaterial({
      color: "#111824",
      roughness: 0.85,
      metalness: 0.25,
    });
    const slabGeom = new THREE.BoxGeometry(SLAB_W, SLAB_H, SLAB_D);
    const floorMesh = new THREE.Mesh(slabGeom, [
      slabSideMat,
      slabSideMat,
      floorTopMat,
      slabSideMat,
      slabSideMat,
      slabSideMat,
    ]);
    floorMesh.position.set(0, -SLAB_H / 2, 0);
    threeScene.add(floorMesh);
    disposables.push(slabGeom, floorTopMat, slabSideMat);

    if (scene3d?.floorTexture) {
      texLoader.load(assetUrlRef.current(scene3d.floorTexture), (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        const floor = roomFloor(tex, scene3d.floorTexture!);
        floorTopMat.map = floor;
        floorTopMat.needsUpdate = true;
        disposables.push(floor);
      });
    }

    // Subtle cyan perimeter trim around the diamond slab
    const trimLongGeom = new THREE.BoxGeometry(SLAB_W + 0.06, 0.03, 0.04);
    const trimShortGeom = new THREE.BoxGeometry(0.04, 0.03, SLAB_D + 0.06);
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.5 });
    const backTrim = new THREE.Mesh(trimLongGeom, trimMat);
    backTrim.position.set(0, 0.005, -SLAB_D / 2);
    threeScene.add(backTrim);
    const frontTrim = new THREE.Mesh(trimLongGeom, trimMat);
    frontTrim.position.set(0, 0.005, SLAB_D / 2);
    threeScene.add(frontTrim);
    const leftTrim = new THREE.Mesh(trimShortGeom, trimMat);
    leftTrim.position.set(-SLAB_W / 2, 0.005, 0);
    threeScene.add(leftTrim);
    const rightTrim = new THREE.Mesh(trimShortGeom, trimMat);
    rightTrim.position.set(SLAB_W / 2, 0.005, 0);
    threeScene.add(rightTrim);
    disposables.push(trimLongGeom, trimShortGeom, trimMat);

    // --- Actors ---
    const shadowTex = createShadowTexture();
    const shadowGeom = new THREE.PlaneGeometry(1.15, 0.42);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    const hitboxGeom = new THREE.PlaneGeometry(1.05, 1.65);
    const hitboxMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.push(shadowTex, shadowGeom, shadowMat, hitboxGeom, hitboxMat);

    const actors: ActorHandle[] = [];
    const hitboxes: THREE.Mesh[] = [];
    const obstacles: ObstacleBox[] = [];

    // --- Room Furniture Props (from location.scene3d.props) ---
    if (scene3d?.props && scene3d.props.length > 0) {
      const contactPlane = new THREE.PlaneGeometry(1, 1);
      const contactMaterial = new THREE.MeshBasicMaterial({
        map: shadowTex, transparent: true, depthWrite: false,
      });
      disposables.push(contactPlane, contactMaterial);
      const loadProp = furnitureLoader(path => assetUrlRef.current(path), resource => {
        if (cancelled) resource.dispose();
        else disposables.push(resource);
      });

      for (const prop of scene3d.props) {
        loadProp(prop).then(pivot => {
          if (cancelled) return;
          threeScene.add(pivot);
          // Register solid floor props as pathfinding obstacles (ignore flat carpets & high wall props)
          const worldBox = new THREE.Box3().setFromObject(pivot);
          const height = worldBox.max.y - worldBox.min.y;
          if (height >= 0.08 && (prop.y ?? 0) < 0.6) {
            const contact = new THREE.Mesh(contactPlane, contactMaterial);
            contact.rotation.x = -Math.PI / 2;
            contact.position.set(prop.x, 0.018, prop.z);
            contact.scale.set(
              Math.min(worldBox.max.x - worldBox.min.x + 0.9, SLAB_W - 2 * Math.abs(prop.x)),
              Math.min(worldBox.max.z - worldBox.min.z + 0.9, SLAB_D - 2 * Math.abs(prop.z)), 1);
            threeScene.add(contact);
            const pad = 0.25;
            obstacles.push({
              minX: worldBox.min.x - pad,
              maxX: worldBox.max.x + pad,
              minZ: worldBox.min.z - pad,
              maxZ: worldBox.max.z + pad,
            });
          }
        }).catch(error => {
          if (!cancelled) console.warn("Failed to load furniture", prop.id, error);
        });
      }
    }

    const waypoints = scene3d?.waypoints ?? [];
    const usedWpIds = new Set<string>();

    scene.presentNpcs.forEach((npc, idx) => {
      const root = new THREE.Group();
      const count = Math.max(1, scene.presentNpcs.length);
      const hasUniqueWp = idx < waypoints.length;
      const assignedWp = hasUniqueWp ? waypoints[idx] : undefined;
      if (assignedWp) usedWpIds.add(assignedWp.id);

      const slotX = ((npc.slot.xPercent - 50) / 50) * (ROOM_HALF_W - 0.8);
      const spreadX =
        count > 1 ? ((idx / (count - 1)) - 0.5) * Math.min(7.2, count * 2.1) : 0;
      let startX: number;
      let startY: number;
      let startZ: number;
      if (assignedWp) {
        startX = assignedWp.x;
        startY = assignedWp.y ?? 0;
        startZ = assignedWp.z;
      } else if (waypoints.length > 0) {
        // Overflow beyond defined waypoints: ring-offset on the floor near a waypoint so chibis never stack
        const anchor = waypoints[idx % waypoints.length]!;
        const overflowIdx = idx - waypoints.length;
        const angle = overflowIdx * 2.39996; // golden angle in radians
        const radius = 0.85 + Math.floor(overflowIdx / waypoints.length) * 0.55;
        startX = THREE.MathUtils.clamp(
          anchor.x + Math.cos(angle) * radius,
          -ROOM_HALF_W + 0.6,
          ROOM_HALF_W - 0.6
        );
        startY = 0;
        startZ = THREE.MathUtils.clamp(
          anchor.z + Math.sin(angle) * radius,
          -ROOM_HALF_D + 0.6,
          ROOM_HALF_D - 0.6
        );
      } else {
        startX = THREE.MathUtils.clamp(slotX * 0.65 + spreadX * 0.35, -ROOM_HALF_W + 0.6, ROOM_HALF_W - 0.6);
        startY = 0;
        startZ = THREE.MathUtils.clamp(
          -ROOM_HALF_D + 1.0 + ((idx % 3) / 2) * (ROOM_HALF_D * 1.4),
          -ROOM_HALF_D + 0.6,
          ROOM_HALF_D - 0.6
        );
      }
      root.position.set(startX, startY, startZ);

      // Soft ground shadow disc
      const shadow = new THREE.Mesh(shadowGeom, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.015;
      root.add(shadow);

      // Invisible click/hover hitbox
      const hitbox = new THREE.Mesh(hitboxGeom, hitboxMat);
      hitbox.position.set(0, 0.85, 0.12);
      hitbox.userData.characterId = npc.characterId;
      root.add(hitbox);
      hitboxes.push(hitbox);

      threeScene.add(root);

      const initialFacing: 1 | -1 = assignedWp?.facing ?? (startX >= 0 ? -1 : 1);
      const handle: ActorHandle = {
        npc,
        root,
        hitbox,
        spine: null,
        fallbackMesh: null,
        state: "idle",
        timer: 3.0 + Math.random() * 5.0,
        path: [],
        targetX: startX,
        targetY: startY,
        targetZ: startZ,
        facing: initialFacing,
        waypointId: assignedWp?.id,
      };
      actors.push(handle);

      if (npc.sdSpine) {
        SpineThreeMesh.load(npc.sdSpine.skelUrl, npc.sdSpine.atlasUrl, {
          scale: 0.0046,
          defaultMix: 0.22,
        })
          .then((spineMesh) => {
            if (cancelled) {
              spineMesh.dispose();
              return;
            }
            spineMesh.setEnvironmentTint(lighting.tint);
            spineMesh.setFacing(handle.facing);
            if (npc.resting) {
              spineMesh.playPreferred(["Sleep", "Sit", "Relax", "Default"], true);
            } else if (assignedWp?.anim) {
              spineMesh.playPreferred([assignedWp.anim, "Relax", "Idle", "Default"], true);
            } else {
              spineMesh.playPreferred(["Relax", "Idle", "Default"], true);
            }
            spineMesh.update(0);
            root.add(spineMesh);
            handle.spine = spineMesh;
            setLoadedCount((c) => c + 1);
          })
          .catch((err) => {
            if (cancelled) return;
            console.error(`[Roam3D] Failed to load Spine SD for ${npc.characterId}:`, err);
            setLoadError(`SD load failed for ${npc.name}: ${err instanceof Error ? err.message : String(err)}`);
          });
      } else {
        // Fallback 2D billboard for characters without a Building SD
        const fallbackUrl = assetUrlRef.current(
          `/assets/characters/${encodeURIComponent(npc.characterId)}/sprites/base/${encodeURIComponent(npc.base)}.webp`
        );
        texLoader.load(fallbackUrl, (tex) => {
          if (cancelled) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          const geom = new THREE.PlaneGeometry(2.0, 2.0);
          const mat = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          mat.color = lighting.tint;
          const plane = new THREE.Mesh(geom, mat);
          plane.position.set(0, 1.0, 0);
          root.add(plane);
          handle.fallbackMesh = plane;
          disposables.push(geom, mat, tex);
          setLoadedCount((c) => c + 1);
        });
      }
    });

    // --- Pointer Raycasting, Drag-Pan & Touch Poke (Locked Isometric Camera) ---
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    const projVec = new THREE.Vector3();

    const SLAB_HALF_SPAN = 8.8; // 11.4 * sqrt(2) / 2 ≈ 8.06 + margin
    let currentAspect = aspect;
    let panX = 0;

    const maxPanX = () => Math.max(0, SLAB_HALF_SPAN - (frustumSize * currentAspect) / 2);

    const applyCameraPan = () => {
      const halfW = (frustumSize * currentAspect) / 2;
      const limit = Math.max(0, SLAB_HALF_SPAN - halfW);
      panX = Math.max(-limit, Math.min(limit, panX));
      camera.left = -halfW + panX;
      camera.right = halfW + panX;
      camera.top = frustumSize / 2;
      camera.bottom = -frustumSize / 2;
      camera.updateProjectionMatrix();
    };

    let hoveredActor: ActorHandle | null = null;
    let activePointerId: number | null = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartPanX = 0;
    let dragMoved = false;
    let longPressed = false;
    let longPressTimer: number | null = null;

    const clearLongPress = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const pokeActor = (hit: ActorHandle) => {
      if (!hit.spine) return;
      hit.state = "interact";
      hit.timer = 2.2;
      hit.spine.playOnceThen(["Interact", "Special", "Sit"], ["Relax", "Idle", "Default"]);
    };

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickActor = (): ActorHandle | null => {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitboxes, false);
      if (hits.length === 0) return null;
      const charId = hits[0].object.userData.characterId as string;
      return actors.find((a) => a.npc.characterId === charId) ?? null;
    };

    const restCursor = () => (hoveredActor ? "pointer" : maxPanX() > 0 ? "grab" : "default");

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && e.button !== 0) return;
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartPanX = panX;
      dragMoved = false;
      longPressed = false;
      clearLongPress();

      updatePointer(e.clientX, e.clientY);
      const hit = pickActor();
      if (hit?.spine) {
        longPressTimer = window.setTimeout(() => {
          longPressTimer = null;
          if (!dragMoved && activePointerId === e.pointerId) {
            longPressed = true;
            pokeActor(hit);
          }
        }, 450);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId === e.pointerId) {
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        if (!dragMoved && Math.hypot(dx, dy) > 8) {
          dragMoved = true;
          clearLongPress();
        }
        if (dragMoved && maxPanX() > 0) {
          const rect = renderer.domElement.getBoundingClientRect();
          const worldDx = (dx / Math.max(1, rect.width)) * (frustumSize * currentAspect);
          panX = dragStartPanX - worldDx;
          applyCameraPan();
          renderer.domElement.style.cursor = "grabbing";
          return;
        }
      }

      if (e.pointerType === "touch") return;
      updatePointer(e.clientX, e.clientY);
      hoveredActor = pickActor();
      renderer.domElement.style.cursor = restCursor();
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      clearLongPress();
      const shouldSelect = e.type === "pointerup" && !dragMoved && !longPressed;
      activePointerId = null;

      if (shouldSelect) {
        updatePointer(e.clientX, e.clientY);
        const hit = pickActor();
        if (hit) {
          hit.spine?.playOnceThen(["Interact", "Special"], ["Relax", "Idle", "Default"]);
          onSelectNpcRef.current(hit.npc);
        }
      }
      renderer.domElement.style.cursor = restCursor();
    };

    const onContextMenu = (e: MouseEvent) => {
      updatePointer(e.clientX, e.clientY);
      const hit = pickActor();
      if (hit?.spine) {
        e.preventDefault();
        pokeActor(hit);
      }
    };

    const dom = renderer.domElement;
    dom.style.touchAction = "none";
    dom.style.cursor = restCursor();
    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    dom.addEventListener("contextmenu", onContextMenu);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      currentAspect = w / h;
      applyCameraPan();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    // --- Main Animation Loop ---
    const clock = new THREE.Clock();
    let rafId = 0;
    let lastTagUpdate = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      lighting.update(lightingRef.current, performance.now());

      // Update each chibi's AI wander + Spine skeleton + Y-axis billboard toward camera
      for (const actor of actors) {
        if (actor.spine && !actor.npc.resting) {
          actor.timer -= dt;
          if (actor.state === "walk") {
            const nextNode = actor.path[0] ?? {
              x: actor.targetX,
              y: actor.targetY,
              z: actor.targetZ,
            };
            const dx = nextNode.x - actor.root.position.x;
            const dz = nextNode.z - actor.root.position.z;
            const dist = Math.hypot(dx, dz);
            const speed = 0.78;
            if (dist < 0.08) {
              actor.root.position.set(nextNode.x, nextNode.y, nextNode.z);
              actor.path.shift();
              if (actor.path.length === 0) {
                actor.state = "idle";
                actor.timer = 5.0 + Math.random() * 6.0;
                if (actor.targetWaypoint?.facing) {
                  actor.facing = actor.targetWaypoint.facing;
                  actor.spine.setFacing(actor.facing);
                }
                const idleAnim = actor.targetWaypoint?.anim ?? "Relax";
                actor.spine.playPreferred([idleAnim, "Relax", "Idle", "Default"], true);
              }
            } else if (actor.timer <= 0) {
              actor.state = "idle";
              actor.path = [];
              actor.timer = 4.0 + Math.random() * 4.0;
              actor.spine.playPreferred(["Relax", "Idle", "Default"], true);
            } else {
              actor.root.position.y = THREE.MathUtils.lerp(actor.root.position.y, nextNode.y, Math.min(1, dt * 8));
              const step = Math.min(dist, speed * dt);
              actor.root.position.x += (dx / dist) * step;
              actor.root.position.z += (dz / dist) * step;
              const desiredFacing: 1 | -1 = dx >= 0 ? 1 : -1;
              if (desiredFacing !== actor.facing) {
                actor.facing = desiredFacing;
                actor.spine.setFacing(desiredFacing);
              }
            }
          } else if (actor.timer <= 0) {
            if (waypoints.length > 1) {
              const free = waypoints.filter(
                (wp) => wp.id !== actor.waypointId && !actors.some((a) => a !== actor && (a.waypointId === wp.id || a.targetWaypoint?.id === wp.id))
              );
              const nextWp = free.length > 0 ? free[Math.floor(Math.random() * free.length)] : null;
              if (nextWp) {
                actor.waypointId = nextWp.id;
                actor.targetWaypoint = nextWp;
                actor.targetX = nextWp.x;
                actor.targetY = nextWp.y ?? 0;
                actor.targetZ = nextWp.z;
                actor.path = findFloorPath(
                  actor.root.position.x,
                  actor.root.position.z,
                  nextWp.x,
                  nextWp.z,
                  nextWp.y ?? 0,
                  obstacles
                );
                actor.state = "walk";
                actor.timer = 14.0;
                actor.spine.playPreferred(["Move", "Walk", "Relax", "Idle"], true);
              } else {
                // All waypoints occupied: wander to a nearby open floor spot instead of stalling
                const tx = THREE.MathUtils.clamp(
                  actor.root.position.x + (Math.random() * 2 - 1) * 1.8,
                  -ROOM_HALF_W + 0.6,
                  ROOM_HALF_W - 0.6
                );
                const tz = THREE.MathUtils.clamp(
                  actor.root.position.z + (Math.random() * 2 - 1) * 1.8,
                  -ROOM_HALF_D + 0.6,
                  ROOM_HALF_D - 0.6
                );
                actor.waypointId = undefined;
                actor.targetWaypoint = undefined;
                actor.targetX = tx;
                actor.targetY = 0;
                actor.targetZ = tz;
                actor.path = findFloorPath(actor.root.position.x, actor.root.position.z, tx, tz, 0, obstacles);
                actor.state = "walk";
                actor.timer = 8.0;
                actor.spine.playPreferred(["Move", "Walk", "Relax", "Idle"], true);
              }
            } else {
              // Free-floor wander when no waypoints are defined
              const tx = THREE.MathUtils.clamp(
                actor.root.position.x + (Math.random() * 2 - 1) * 2.0,
                -ROOM_HALF_W + 0.6,
                ROOM_HALF_W - 0.6
              );
              const tz = THREE.MathUtils.clamp(
                actor.root.position.z + (Math.random() * 2 - 1) * 2.0,
                -ROOM_HALF_D + 0.6,
                ROOM_HALF_D - 0.6
              );
              actor.targetX = tx;
              actor.targetY = 0;
              actor.targetZ = tz;
              actor.path = findFloorPath(actor.root.position.x, actor.root.position.z, tx, tz, 0, obstacles);
              actor.state = "walk";
              actor.timer = 8.0;
              actor.spine.playPreferred(["Move", "Walk", "Relax", "Idle"], true);
            }
          }
        }

        // Billboard toward the isometric camera on Y-axis so 2D chibis never skew sideways
        actor.root.rotation.y = Math.atan2(
          camera.position.x - actor.root.position.x,
          camera.position.z - actor.root.position.z
        );
        // Depth-sort transparent chibis by distance from camera
        const camDistSq = camera.position.distanceToSquared(actor.root.position);
        actor.root.renderOrder = Math.round(10000 - camDistSq * 10);
        actor.spine?.update(dt);
      }

      renderer.render(threeScene, camera);

      // Project hovered actor nameplate at ~30fps to avoid excessive React re-renders
      const now = performance.now();
      if (now - lastTagUpdate > 33) {
        lastTagUpdate = now;
        if (hoveredActor) {
          projVec.set(
            hoveredActor.root.position.x,
            hoveredActor.root.position.y + 1.85,
            hoveredActor.root.position.z
          );
          projVec.project(camera);
          const rect = renderer.domElement.getBoundingClientRect();
          const sx = (projVec.x * 0.5 + 0.5) * rect.width;
          const sy = (-projVec.y * 0.5 + 0.5) * rect.height;
          setHovered({
            npc: hoveredActor.npc,
            x: sx,
            y: sy,
            animName: hoveredActor.spine?.getCurrentAnimation() ?? null,
          });
        } else {
          setHovered((prev) => (prev ? null : prev));
        }
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelled = true;
      clearLongPress();
      cancelAnimationFrame(rafId);
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      dom.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("resize", onResize);

      for (const actor of actors) {
        actor.spine?.dispose();
      }
      for (const d of disposables) {
        d.dispose();
      }
      renderer.dispose();
      if (dom.parentElement === container) {
        container.removeChild(dom);
      }
    };
  }, [scene.location.id, npcSignature]);

  return (
    <div className="relative h-full w-full overflow-hidden select-none">
      <RoomBackdrop location={scene.location} period={period} src={assetUrl(scene.location.backgroundUrl)} />
      <div ref={containerRef} className="relative h-full w-full" />

      {/* Floating 3D Projected Operator Tooltip on Hover */}
      {hovered && (
        <div
          style={{
            left: `${hovered.x}px`,
            top: `${hovered.y}px`,
            transform: "translate(-50%, -100%)",
          }}
          className="pointer-events-none fixed z-30 border border-cyan-400/50 bg-black/85 px-3 py-1.5 text-center shadow-[0_8px_24px_rgba(0,0,0,0.8)] backdrop-blur-md"
        >
          <div className="font-mono text-xs font-bold tracking-wider text-white uppercase">
            {hovered.npc.name}
          </div>
          {hovered.npc.activity && (
            <div className="mt-0.5 text-[10px] text-cyan-200/90">{hovered.npc.activity}</div>
          )}
          <div className="mt-0.5 font-mono text-[9px] tracking-widest text-neutral-400 uppercase">
            L-CLICK TALK · R-CLICK POKE{hovered.animName ? ` · ${hovered.animName}` : ""}
          </div>
        </div>
      )}

      {loadError && (
        <div className="pointer-events-none fixed top-20 left-1/2 z-30 -translate-x-1/2 border border-red-400/50 bg-black/85 px-4 py-2 font-mono text-xs text-red-200 backdrop-blur-md">
          {loadError}
        </div>
      )}
    </div>
  );
}
