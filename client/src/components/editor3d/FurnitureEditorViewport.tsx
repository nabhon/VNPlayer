import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  LoadedLocation,
  Location3DProp,
  Location3DScene,
  Location3DWaypoint,
} from "@vnplayer/shared";
import { environmentFor } from "../../environment.ts";
import { createLighting, lightingFor } from "../../renderer3d/environmentLighting.ts";
import { furnitureLoader } from "../../renderer3d/furniture.ts";
import { roomFloor } from "../../renderer3d/roomFloor.ts";
import { addFoundation } from "../../renderer3d/roomFoundation.ts";
import { SpineThreeMesh } from "../../renderer3d/spineThreeMesh.ts";

export interface TestSdConfig {
  skelUrl: string;
  atlasUrl: string;
  x: number;
  y: number;
  z: number;
  facing: 1 | -1;
  anim: "Sit" | "Sleep" | "Relax";
}

export interface FurnitureEditorViewportProps {
  location: LoadedLocation;
  scene3d: Location3DScene;
  selectedPropId: string | null;
  selectedWaypointId: string | null;
  onSelectProp: (id: string | null) => void;
  onSelectWaypoint: (id: string | null) => void;
  onMoveProp: (id: string, x: number, z: number, commit: boolean) => void;
  onMoveWaypoint: (id: string, x: number, z: number, commit: boolean) => void;
  gridSnap: number;
  showGrid: boolean;
  showWaypoints: boolean;
  testSd: TestSdConfig | null;
  resetCameraSignal: number;
}

const SLAB_LIMIT = 5.4;
const ISO_CAM_POS = new THREE.Vector3(11, 6.2, 11);
const ISO_CAM_TARGET = new THREE.Vector3(0, 0.4, 0);

function meshSignature(prop: Location3DProp): string {
  const parts = (prop.parts ?? [])
    .map((p) => `${p.objUrl}|${p.textureUrl}|${p.cutout ? 1 : 0}|${(p.matrix ?? []).join(",")}`)
    .join(";");
  return `${prop.objUrl}|${prop.textureUrl}|${prop.cutout ? 1 : 0}|${(prop.matrix ?? []).join(",")}|${parts}`;
}

function waypointColor(anim?: Location3DWaypoint["anim"]): number {
  if (anim === "Sit") return 0x38bdf8; // sky/cyan
  if (anim === "Sleep") return 0xa78bfa; // violet
  return 0xf59e0b; // amber (Relax)
}

function createFloorGridTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#141922";
  ctx.fillRect(0, 0, size, size);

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

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface PropEntry {
  pivot: THREE.Group;
  sig: string;
}

export function FurnitureEditorViewport({
  location,
  scene3d,
  selectedPropId,
  selectedWaypointId,
  onSelectProp,
  onSelectWaypoint,
  onMoveProp,
  onMoveWaypoint,
  gridSnap,
  showGrid,
  showWaypoints,
  testSd,
  resetCameraSignal,
}: FurnitureEditorViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadingCount, setLoadingCount] = useState(0);

  // Latest callbacks & state refs for event listeners
  const onSelectPropRef = useRef(onSelectProp);
  onSelectPropRef.current = onSelectProp;
  const onSelectWaypointRef = useRef(onSelectWaypoint);
  onSelectWaypointRef.current = onSelectWaypoint;
  const onMovePropRef = useRef(onMoveProp);
  onMovePropRef.current = onMoveProp;
  const onMoveWaypointRef = useRef(onMoveWaypoint);
  onMoveWaypointRef.current = onMoveWaypoint;

  const selectedPropIdRef = useRef(selectedPropId);
  selectedPropIdRef.current = selectedPropId;
  const selectedWaypointIdRef = useRef(selectedWaypointId);
  selectedWaypointIdRef.current = selectedWaypointId;
  const showWaypointsRef = useRef(showWaypoints);
  showWaypointsRef.current = showWaypoints;
  const gridSnapRef = useRef(gridSnap);
  gridSnapRef.current = gridSnap;
  const propsDataRef = useRef<Location3DProp[]>(scene3d.props ?? []);
  propsDataRef.current = scene3d.props ?? [];
  const waypointsDataRef = useRef<Location3DWaypoint[]>(scene3d.waypoints ?? []);
  waypointsDataRef.current = scene3d.waypoints ?? [];
  const testSdRef = useRef<TestSdConfig | null>(testSd);
  testSdRef.current = testSd;

  const sceneRef = useRef<{
    threeScene: THREE.Scene;
    camera: THREE.OrthographicCamera;
    controls: OrbitControls;
    loadProp: (prop: Location3DProp) => Promise<THREE.Group>;
    refreshShadows: () => void;
    tint: THREE.Color;
    propEntries: Map<string, PropEntry>;
    selectionBox: THREE.Box3Helper;
    gridHelper: THREE.GridHelper;
    waypointGroup: THREE.Group;
    propGroup: THREE.Group;
    sdRoot: THREE.Group;
    sdSpine: SpineThreeMesh | null;
    sdLoadedKey: string | null;
    sdLastAnim: string | null;
    sdLastFacing: 1 | -1 | null;
    wpShared: {
      ringGeom: THREE.RingGeometry;
      selRingGeom: THREE.RingGeometry;
      pinGeom: THREE.CylinderGeometry;
      hitGeom: THREE.CylinderGeometry;
      arrowGeom: THREE.ConeGeometry;
      hitMat: THREE.MeshBasicMaterial;
      selMat: THREE.MeshBasicMaterial;
      mats: Record<string, THREE.MeshBasicMaterial>;
    };
    cancelled: boolean;
  } | null>(null);

  const updateSelectionHighlight = () => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const id = selectedPropIdRef.current;
    const entry = id ? ctx.propEntries.get(id) : undefined;
    if (entry) {
      entry.pivot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(entry.pivot);
      if (!box.isEmpty()) {
        ctx.selectionBox.box.copy(box);
        ctx.selectionBox.visible = true;
        return;
      }
    }
    ctx.selectionBox.visible = false;
  };

  // Initialize Three.js scene when location or floor styling changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x0b1019, 1);
    container.appendChild(renderer.domElement);

    const threeScene = new THREE.Scene();

    const frustumSize = 10.6;
    const aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
    const camera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.1,
      100
    );
    camera.position.copy(ISO_CAM_POS);
    camera.lookAt(ISO_CAM_TARGET);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(ISO_CAM_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.minPolarAngle = 0.12;
    controls.minZoom = 0.45;
    controls.maxZoom = 4.0;
    controls.update();

    const profile = environmentFor(location);
    const lighting = createLighting(
      threeScene,
      lightingFor(profile, "morning"),
      undefined,
      scene3d.lighting,
      renderer
    );

    const defaultFloorTex = createFloorGridTexture();
    disposables.push(defaultFloorTex);

    const floorTopMat = new THREE.MeshStandardMaterial({
      map: defaultFloorTex,
      color: scene3d.floorColor ?? "#ffffff",
      roughness: 0.78,
      metalness: 0.18,
    });
    addFoundation(threeScene, floorTopMat, disposables);

    if (scene3d.floorTexture) {
      const texLoader = new THREE.TextureLoader();
      texLoader.load(scene3d.floorTexture, (tex) => {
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

    const gridHelper = new THREE.GridHelper(11, 22, 0x22d3ee, 0x334155);
    gridHelper.position.y = 0.02;
    gridHelper.visible = showGrid;
    threeScene.add(gridHelper);

    const propGroup = new THREE.Group();
    threeScene.add(propGroup);

    const waypointGroup = new THREE.Group();
    waypointGroup.visible = showWaypoints;
    threeScene.add(waypointGroup);

    const sdRoot = new THREE.Group();
    sdRoot.visible = false;
    threeScene.add(sdRoot);

    // Shared geometries/materials for reactive waypoint markers
    const ringGeom = new THREE.RingGeometry(0.16, 0.27, 24);
    const selRingGeom = new THREE.RingGeometry(0.28, 0.37, 24);
    const pinGeom = new THREE.CylinderGeometry(0.03, 0.03, 0.55, 8);
    const hitGeom = new THREE.CylinderGeometry(0.35, 0.35, 0.75, 12);
    const arrowGeom = new THREE.ConeGeometry(0.08, 0.22, 8);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const selMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });
    const mats: Record<string, THREE.MeshBasicMaterial> = {
      Sit: new THREE.MeshBasicMaterial({
        color: waypointColor("Sit"),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
      Sleep: new THREE.MeshBasicMaterial({
        color: waypointColor("Sleep"),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
      Relax: new THREE.MeshBasicMaterial({
        color: waypointColor("Relax"),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
    };
    disposables.push(
      ringGeom,
      selRingGeom,
      pinGeom,
      hitGeom,
      arrowGeom,
      hitMat,
      selMat,
      mats.Sit,
      mats.Sleep,
      mats.Relax
    );

    const selectionBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0x22d3ee));
    selectionBox.visible = false;
    threeScene.add(selectionBox);

    const loadProp = furnitureLoader(
      (path) => path,
      (resource) => {
        if (cancelled) resource.dispose();
        else disposables.push(resource);
      }
    );

    const propEntries = new Map<string, PropEntry>();

    sceneRef.current = {
      threeScene,
      camera,
      controls,
      loadProp,
      refreshShadows: () => lighting.refreshShadows(),
      tint: lighting.tint,
      propEntries,
      selectionBox,
      gridHelper,
      waypointGroup,
      propGroup,
      sdRoot,
      sdSpine: null,
      sdLoadedKey: null,
      sdLastAnim: null,
      sdLastFacing: null,
      wpShared: { ringGeom, selRingGeom, pinGeom, hitGeom, arrowGeom, hitMat, selMat, mats },
      cancelled: false,
    };

    // Raycasting & floor-plane drag (supports both waypoints & props)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    let dragState: {
      kind: "prop" | "waypoint";
      id: string;
      offsetX: number;
      offsetZ: number;
      moved: boolean;
    } | null = null;
    let pointerDownPos: { x: number; y: number } | null = null;

    const setPointerFromEvent = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickTargetAtPointer = (): { kind: "waypoint" | "prop"; id: string } | null => {
      raycaster.setFromCamera(pointerNdc, camera);
      if (showWaypointsRef.current) {
        const wpHits = raycaster.intersectObjects(waypointGroup.children, true);
        for (const hit of wpHits) {
          let obj: THREE.Object3D | null = hit.object;
          while (obj) {
            if (typeof obj.userData?.waypointId === "string") {
              return { kind: "waypoint", id: obj.userData.waypointId };
            }
            obj = obj.parent;
          }
        }
      }
      const propHits = raycaster.intersectObjects(propGroup.children, true);
      for (const hit of propHits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          if (typeof obj.userData?.propId === "string") {
            return { kind: "prop", id: obj.userData.propId };
          }
          obj = obj.parent;
        }
      }
      return null;
    };

    const handlePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
      setPointerFromEvent(ev);
      const hit = pickTargetAtPointer();
      if (!hit) return;

      if (hit.kind === "waypoint" && hit.id === selectedWaypointIdRef.current) {
        const wp = waypointsDataRef.current.find((w) => w.id === hit.id);
        if (wp) {
          dragPlane.constant = -(wp.y ?? 0);
          raycaster.setFromCamera(pointerNdc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
            dragState = {
              kind: "waypoint",
              id: hit.id,
              offsetX: wp.x - hitPoint.x,
              offsetZ: wp.z - hitPoint.z,
              moved: false,
            };
            controls.enabled = false;
            renderer.domElement.setPointerCapture(ev.pointerId);
          }
        }
      } else if (hit.kind === "prop" && hit.id === selectedPropIdRef.current) {
        const propData = propsDataRef.current.find((p) => p.id === hit.id);
        if (propData) {
          dragPlane.constant = -(propData.y ?? 0);
          raycaster.setFromCamera(pointerNdc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
            dragState = {
              kind: "prop",
              id: hit.id,
              offsetX: propData.x - hitPoint.x,
              offsetZ: propData.z - hitPoint.z,
              moved: false,
            };
            controls.enabled = false;
            renderer.domElement.setPointerCapture(ev.pointerId);
          }
        }
      }
    };

    const handlePointerMove = (ev: PointerEvent) => {
      if (!dragState) return;
      setPointerFromEvent(ev);
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
        let nx = hitPoint.x + dragState.offsetX;
        let nz = hitPoint.z + dragState.offsetZ;
        const snap = ev.shiftKey ? 0 : gridSnapRef.current;
        if (snap > 0) {
          nx = Math.round(nx / snap) * snap;
          nz = Math.round(nz / snap) * snap;
        }
        nx = Number(THREE.MathUtils.clamp(nx, -SLAB_LIMIT, SLAB_LIMIT).toFixed(3));
        nz = Number(THREE.MathUtils.clamp(nz, -SLAB_LIMIT, SLAB_LIMIT).toFixed(3));
        dragState.moved = true;
        if (dragState.kind === "waypoint") {
          onMoveWaypointRef.current(dragState.id, nx, nz, false);
        } else {
          onMovePropRef.current(dragState.id, nx, nz, false);
        }
      }
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (dragState) {
        const finished = dragState;
        dragState = null;
        controls.enabled = true;
        try {
          renderer.domElement.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        if (finished.moved) {
          if (finished.kind === "waypoint") {
            const wp = waypointsDataRef.current.find((w) => w.id === finished.id);
            if (wp) onMoveWaypointRef.current(finished.id, wp.x, wp.z, true);
          } else {
            const propData = propsDataRef.current.find((p) => p.id === finished.id);
            if (propData) onMovePropRef.current(finished.id, propData.x, propData.z, true);
          }
        }
        pointerDownPos = null;
        return;
      }

      if (ev.button === 0 && pointerDownPos) {
        const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
        if (dist < 6) {
          setPointerFromEvent(ev);
          const hit = pickTargetAtPointer();
          if (hit?.kind === "waypoint") {
            onSelectWaypointRef.current(hit.id);
          } else if (hit?.kind === "prop") {
            onSelectPropRef.current(hit.id);
          } else {
            onSelectPropRef.current(null);
            onSelectWaypointRef.current(null);
          }
        }
      }
      pointerDownPos = null;
    };

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (!container || cancelled) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const nextAspect = w / h;
      camera.left = (-frustumSize * nextAspect) / 2;
      camera.right = (frustumSize * nextAspect) / 2;
      camera.top = frustumSize / 2;
      camera.bottom = -frustumSize / 2;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    const animate = () => {
      if (cancelled) return;
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      controls.update();

      const ctx = sceneRef.current;
      if (ctx?.sdSpine && ctx.sdRoot.visible) {
        ctx.sdRoot.rotation.y = Math.atan2(
          camera.position.x - ctx.sdRoot.position.x,
          camera.position.z - ctx.sdRoot.position.z
        );
        ctx.sdSpine.update(dt);
      }

      renderer.render(threeScene, camera);
    };
    animate();

    return () => {
      cancelled = true;
      if (sceneRef.current) {
        sceneRef.current.cancelled = true;
        sceneRef.current.sdSpine?.dispose();
      }
      sceneRef.current = null;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [location.id, scene3d.floorTexture, scene3d.floorColor, scene3d.style]);

  // Reconcile props without tearing down WebGL context
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const props = scene3d.props ?? [];
    const activeIds = new Set(props.map((p) => p.id));

    for (const [id, entry] of ctx.propEntries.entries()) {
      if (!activeIds.has(id)) {
        ctx.propGroup.remove(entry.pivot);
        ctx.propEntries.delete(id);
      }
    }

    for (const prop of props) {
      const sig = meshSignature(prop);
      const existing = ctx.propEntries.get(prop.id);

      if (existing && existing.sig === sig) {
        existing.pivot.position.set(prop.x, prop.y ?? 0, prop.z);
        existing.pivot.rotation.y = prop.rotY ?? 0;
        existing.pivot.scale.setScalar(prop.scale);
        existing.pivot.updateMatrixWorld(true);
      } else {
        if (existing) {
          ctx.propGroup.remove(existing.pivot);
          ctx.propEntries.delete(prop.id);
        }
        setLoadingCount((c) => c + 1);
        ctx
          .loadProp(prop)
          .then((pivot) => {
            if (ctx.cancelled) return;
            const latest = propsDataRef.current.find((p) => p.id === prop.id);
            if (!latest || meshSignature(latest) !== sig) return;
            pivot.position.set(latest.x, latest.y ?? 0, latest.z);
            pivot.rotation.y = latest.rotY ?? 0;
            pivot.scale.setScalar(latest.scale);
            pivot.traverse((obj) => {
              obj.userData.propId = prop.id;
            });
            pivot.updateMatrixWorld(true);
            ctx.propGroup.add(pivot);
            ctx.propEntries.set(prop.id, { pivot, sig });
            ctx.refreshShadows();
            updateSelectionHighlight();
          })
          .catch((err) => {
            if (!ctx.cancelled) console.warn("[RoomEditor] Failed to load prop", prop.id, err);
          })
          .finally(() => {
            setLoadingCount((c) => Math.max(0, c - 1));
          });
      }
    }

    ctx.refreshShadows();
    updateSelectionHighlight();
  }, [scene3d.props, location.id, scene3d.floorTexture, scene3d.floorColor, scene3d.style]);

  // Reconcile interactive waypoint markers
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    ctx.waypointGroup.clear();
    const { ringGeom, selRingGeom, pinGeom, hitGeom, arrowGeom, hitMat, selMat, mats } =
      ctx.wpShared;

    for (const wp of scene3d.waypoints ?? []) {
      const mat = mats[wp.anim ?? "Relax"] ?? mats.Relax;
      const isSelected = wp.id === selectedWaypointId;

      const marker = new THREE.Group();
      marker.userData.waypointId = wp.id;

      const ring = new THREE.Mesh(ringGeom, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;

      const pin = new THREE.Mesh(pinGeom, mat);
      pin.position.y = 0.28;

      const arrow = new THREE.Mesh(arrowGeom, mat);
      arrow.position.set((wp.facing ?? 1) * 0.22, 0.28, 0);
      arrow.rotation.z = (wp.facing ?? 1) === 1 ? -Math.PI / 2 : Math.PI / 2;

      const hitbox = new THREE.Mesh(hitGeom, hitMat);
      hitbox.position.y = 0.35;

      marker.add(ring, pin, arrow, hitbox);

      if (isSelected) {
        const selRing = new THREE.Mesh(selRingGeom, selMat);
        selRing.rotation.x = -Math.PI / 2;
        selRing.position.y = 0.04;
        marker.add(selRing);
      }

      marker.position.set(wp.x, wp.y ?? 0, wp.z);
      ctx.waypointGroup.add(marker);
    }
  }, [scene3d.waypoints, selectedWaypointId, location.id, scene3d.floorTexture, scene3d.floorColor, scene3d.style]);

  // Sync Test SD Spine chibi (load only when operator changes; update pos/facing/anim at 60 FPS)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (!testSd) {
      ctx.sdRoot.visible = false;
      if (ctx.sdSpine) {
        ctx.sdRoot.remove(ctx.sdSpine);
        ctx.sdSpine.dispose();
        ctx.sdSpine = null;
        ctx.sdLoadedKey = null;
        ctx.sdLastAnim = null;
        ctx.sdLastFacing = null;
      }
      return;
    }

    ctx.sdRoot.position.set(testSd.x, testSd.y, testSd.z);
    ctx.sdRoot.visible = true;

    const loadKey = `${testSd.skelUrl}|${testSd.atlasUrl}`;
    if (ctx.sdLoadedKey === loadKey && ctx.sdSpine) {
      if (ctx.sdLastFacing !== testSd.facing) {
        ctx.sdSpine.setFacing(testSd.facing);
        ctx.sdLastFacing = testSd.facing;
      }
      if (ctx.sdLastAnim !== testSd.anim) {
        ctx.sdSpine.playPreferred([testSd.anim, "Relax", "Idle", "Default"], true);
        ctx.sdLastAnim = testSd.anim;
      }
      return;
    }

    // Dispose previous SD if switching operators
    if (ctx.sdSpine) {
      ctx.sdRoot.remove(ctx.sdSpine);
      ctx.sdSpine.dispose();
      ctx.sdSpine = null;
    }
    ctx.sdLoadedKey = loadKey;
    ctx.sdLastAnim = null;
    ctx.sdLastFacing = null;

    let aborted = false;
    SpineThreeMesh.load(testSd.skelUrl, testSd.atlasUrl, {
      scale: 0.0046,
      defaultMix: 0.22,
    })
      .then((spineMesh) => {
        if (aborted || ctx.cancelled || ctx.sdLoadedKey !== loadKey) {
          spineMesh.dispose();
          return;
        }
        const latest = testSdRef.current;
        if (!latest) {
          spineMesh.dispose();
          return;
        }
        spineMesh.setEnvironmentTint(ctx.tint);
        spineMesh.setFacing(latest.facing);
        spineMesh.playPreferred([latest.anim, "Relax", "Idle", "Default"], true);
        spineMesh.update(0);
        spineMesh.renderOrder = 999999;
        ctx.sdRoot.position.set(latest.x, latest.y, latest.z);
        ctx.sdRoot.add(spineMesh);
        ctx.sdSpine = spineMesh;
        ctx.sdLastAnim = latest.anim;
        ctx.sdLastFacing = latest.facing;
      })
      .catch((err) => {
        if (!aborted && !ctx.cancelled) {
          console.warn("[RoomEditor] Failed to load Test SD", err);
        }
      });

    return () => {
      aborted = true;
    };
  }, [testSd, location.id, scene3d.floorTexture, scene3d.floorColor, scene3d.style]);

  useEffect(() => {
    updateSelectionHighlight();
  }, [selectedPropId]);

  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.gridHelper.visible = showGrid;
    }
  }, [showGrid]);

  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.waypointGroup.visible = showWaypoints;
    }
  }, [showWaypoints]);

  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || resetCameraSignal === 0) return;
    ctx.camera.position.copy(ISO_CAM_POS);
    ctx.camera.zoom = 1;
    ctx.camera.updateProjectionMatrix();
    ctx.controls.target.copy(ISO_CAM_TARGET);
    ctx.controls.update();
  }, [resetCameraSignal]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-950">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-950/80 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur">
        <span>Click item/waypoint to select</span>
        <span className="text-slate-600">•</span>
        <span>Drag selected to move (Shift = free)</span>
        <span className="text-slate-600">•</span>
        <span>Drag empty space / right-drag to orbit & zoom</span>
      </div>
      {loadingCount > 0 && (
        <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-cyan-500/40 bg-slate-950/85 px-3 py-1.5 text-xs text-cyan-300">
          Loading {loadingCount} mesh{loadingCount > 1 ? "es" : ""}…
        </div>
      )}
    </div>
  );
}
