import { Hono } from "hono";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isBaseKey,
  ENVIRONMENTS,
  isFaceKey,
  type CharacterConfig,
  type Location3DMesh,
  type Location3DProp,
  type Location3DScene,
  type LocationConfig,
} from "@vnplayer/shared";
import { findDefaultRoomBackgroundUrl, loadCharacters, loadLocations } from "../loaders/dataLoader.ts";

function sanitizeId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

export function createEditorRoutes(dataRoot: string) {
  const routes = new Hono();

  // ---- Characters CRUD & Sprite Upload ----

  async function saveCharacterJson(id: string, body: CharacterConfig) {
    const safeId = sanitizeId(id);
    if (!safeId) throw new Error("Invalid character id");
    if (!body.name || !body.name.trim()) {
      throw new Error("Character name is required");
    }

    const clean: CharacterConfig = {
      id: safeId,
      name: body.name.trim(),
      shortDescription: body.shortDescription ?? "",
      ...(Array.isArray(body.aliases) && body.aliases.length > 0
        ? { aliases: body.aliases }
        : {}),
      attributes: body.attributes,
      ...(body.spriteLabels ? { spriteLabels: body.spriteLabels } : {}),
      ...(typeof body.spriteScale === "number" ? { spriteScale: body.spriteScale } : {}),
      ...(typeof body.spriteOffsetX === "number" ? { spriteOffsetX: body.spriteOffsetX } : {}),
      ...(typeof body.spriteOffsetY === "number" ? { spriteOffsetY: body.spriteOffsetY } : {}),
      ...(body.relationships && Object.keys(body.relationships).length > 0
        ? { relationships: body.relationships }
        : {}),
      defaultMood: body.defaultMood ?? {
        mood: "neutral",
        energy: 80,
        trust: 10,
        note: "",
      },
      routine: Array.isArray(body.routine) ? body.routine : [],
      ...(body.preferredRestTime?.from?.trim() && body.preferredRestTime?.to?.trim()
        ? {
            preferredRestTime: {
              from: body.preferredRestTime.from.trim(),
              to: body.preferredRestTime.to.trim(),
            },
          }
        : {}),
      ...(body.roomBackground?.trim()
        ? { roomBackground: body.roomBackground.trim() }
        : {}),
    };

    const charDir = join(dataRoot, "characters", safeId);
    await mkdir(join(charDir, "sprites", "base"), { recursive: true });
    await mkdir(join(charDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(charDir, "character.json"),
      JSON.stringify(clean, null, 2),
      "utf-8"
    );

    const all = await loadCharacters(dataRoot);
    return all.find((c) => c.id === safeId)!;
  }

  routes.post("/characters", async (c) => {
    const body = (await c.req.json().catch(() => null)) as CharacterConfig | null;
    if (!body?.id) return c.json({ error: "Missing character id" }, 400);
    try {
      const character = await saveCharacterJson(body.id, body);
      return c.json({ character }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to create character" },
        400
      );
    }
  });

  routes.put("/characters/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as CharacterConfig | null;
    if (!body) return c.json({ error: "Invalid character payload" }, 400);
    try {
      const character = await saveCharacterJson(id, body);
      return c.json({ character });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update character" },
        400
      );
    }
  });

  routes.delete("/characters/:id", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid character id" }, 400);
    await rm(join(dataRoot, "characters", safeId), {
      recursive: true,
      force: true,
    });
    return c.json({ ok: true });
  });

  routes.post("/characters/:id/sprites/:layer/:key", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    const layer = c.req.param("layer");
    const key = c.req.param("key");

    if (!safeId) return c.json({ error: "Invalid character id" }, 400);
    if (layer !== "base" && layer !== "face") {
      return c.json({ error: 'Layer must be "base" or "face"' }, 400);
    }
    if (layer === "base" && !isBaseKey(key)) {
      return c.json({ error: `Invalid base key "${key}"` }, 400);
    }
    if (layer === "face" && !isFaceKey(key)) {
      return c.json({ error: `Invalid face key "${key}"` }, 400);
    }

    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    const targetDir = join(dataRoot, "characters", safeId, "sprites", layer);
    await mkdir(targetDir, { recursive: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(join(targetDir, `${key}.webp`), bytes);

    const all = await loadCharacters(dataRoot);
    const character = all.find((ch) => ch.id === safeId);
    return c.json({ ok: true, character });
  });

  // Upload or reset per-character private room background
  routes.post("/characters/:id/room-background", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid character id" }, 400);

    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    const charDir = join(dataRoot, "characters", safeId);
    await mkdir(charDir, { recursive: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(join(charDir, "room.webp"), bytes);

    const all = await loadCharacters(dataRoot);
    const character = all.find((ch) => ch.id === safeId);
    return c.json({ ok: true, character });
  });

  routes.delete("/characters/:id/room-background", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid character id" }, 400);

    const charDir = join(dataRoot, "characters", safeId);
    for (const file of ["room.webp", "room.png", "room.jpg", "room.jpeg"]) {
      await rm(join(charDir, file), { force: true });
    }
    const all = await loadCharacters(dataRoot);
    const character = all.find((ch) => ch.id === safeId);
    return c.json({ ok: true, character });
  });

  // Upload or reset global default private room background
  routes.post("/defaults/room-background", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    const defaultsDir = join(dataRoot, "defaults");
    await mkdir(defaultsDir, { recursive: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(join(defaultsDir, "private_room.webp"), bytes);
    return c.json({
      ok: true,
      defaultRoomBackgroundUrl: "/assets/defaults/private_room.webp",
    });
  });

  routes.delete("/defaults/room-background", async (c) => {
    const defaultsDir = join(dataRoot, "defaults");
    for (const file of [
      "private_room.webp",
      "private_room.png",
      "private_room.jpg",
      "private_room.jpeg",
    ]) {
      await rm(join(defaultsDir, file), { force: true });
    }
    return c.json({ ok: true, defaultRoomBackgroundUrl: await findDefaultRoomBackgroundUrl(dataRoot) });
  });

  // ---- Locations CRUD & Background Upload ----

  function sanitizeMesh(mesh: Location3DMesh): Location3DMesh | null {
    if (!mesh || typeof mesh.objUrl !== "string" || !mesh.objUrl.trim()) return null;
    if (typeof mesh.textureUrl !== "string" || !mesh.textureUrl.trim()) return null;
    const clean: Location3DMesh = {
      objUrl: mesh.objUrl.trim(),
      textureUrl: mesh.textureUrl.trim(),
    };
    if (Array.isArray(mesh.matrix) && mesh.matrix.length === 16 && mesh.matrix.every((n) => typeof n === "number" && Number.isFinite(n))) {
      clean.matrix = mesh.matrix;
    }
    if (mesh.cutout === true) {
      clean.cutout = true;
    }
    return clean;
  }

  function sanitizeScene3d(scene: Location3DScene): Location3DScene {
    const clean: Location3DScene = {
      style: scene.style === "outdoor" ? "outdoor" : "indoor",
    };
    if (scene.floorTexture?.trim()) clean.floorTexture = scene.floorTexture.trim();
    if (scene.wallTexture?.trim()) clean.wallTexture = scene.wallTexture.trim();
    if (scene.floorColor?.trim()) clean.floorColor = scene.floorColor.trim();
    if (scene.wallColor?.trim()) clean.wallColor = scene.wallColor.trim();
    if (scene.lighting && Array.isArray(scene.lighting.lights)) {
      clean.lighting = { lights: scene.lighting.lights };
    }
    if (Array.isArray(scene.props)) {
      const cleanProps: Location3DProp[] = [];
      for (const raw of scene.props) {
        if (!raw || typeof raw.id !== "string" || !raw.id.trim()) continue;
        const base = sanitizeMesh(raw);
        if (!base) continue;
        const prop: Location3DProp = {
          id: raw.id.trim(),
          ...base,
          x: typeof raw.x === "number" && Number.isFinite(raw.x) ? Number(raw.x.toFixed(4)) : 0,
          ...(typeof raw.y === "number" && Number.isFinite(raw.y) && raw.y !== 0 ? { y: Number(raw.y.toFixed(4)) } : {}),
          z: typeof raw.z === "number" && Number.isFinite(raw.z) ? Number(raw.z.toFixed(4)) : 0,
          scale: typeof raw.scale === "number" && Number.isFinite(raw.scale) && raw.scale > 0 ? Number(raw.scale.toFixed(4)) : 0.34,
          ...(typeof raw.rotY === "number" && Number.isFinite(raw.rotY) ? { rotY: Number(raw.rotY.toFixed(4)) } : {}),
        };
        if (raw.surface && typeof raw.surface.parentId === "string" && raw.surface.parentId.trim()) {
          prop.surface = {
            parentId: raw.surface.parentId.trim(),
            offsetX: typeof raw.surface.offsetX === "number" && Number.isFinite(raw.surface.offsetX) ? raw.surface.offsetX : 0,
            offsetZ: typeof raw.surface.offsetZ === "number" && Number.isFinite(raw.surface.offsetZ) ? raw.surface.offsetZ : 0,
          };
        }
        if (Array.isArray(raw.parts) && raw.parts.length > 0) {
          const parts = raw.parts.map(sanitizeMesh).filter((p): p is Location3DMesh => p !== null);
          if (parts.length > 0) prop.parts = parts;
        }
        cleanProps.push(prop);
      }
      clean.props = cleanProps;
    }
    if (Array.isArray(scene.waypoints)) {
      clean.waypoints = scene.waypoints;
    }
    return clean;
  }

  async function saveLocationJson(id: string, body: LocationConfig) {
    const safeId = sanitizeId(id);
    if (!safeId) throw new Error("Invalid location id");
    if (!body.name || !body.name.trim()) {
      throw new Error("Location name is required");
    }

    const locDir = join(dataRoot, "locations", safeId);
    let existingScene3d: Location3DScene | undefined;
    if (body.scene3d === undefined) {
      try {
        const existing = JSON.parse(await readFile(join(locDir, "location.json"), "utf-8")) as LocationConfig;
        existingScene3d = existing.scene3d;
      } catch {
        // new location or unreadable
      }
    }

    const resolvedScene3d = body.scene3d ? sanitizeScene3d(body.scene3d) : existingScene3d;

    const clean: LocationConfig = {
      id: safeId,
      name: body.name.trim(),
      description: body.description ?? "",
      background: body.background?.trim() || `${safeId}.webp`,
      ...(body.environment && ENVIRONMENTS.includes(body.environment) ? { environment: body.environment } : {}),
      ...(body.sector?.trim() ? { sector: body.sector.trim() } : {}),
      ...(Array.isArray(body.connectedLocationIds) && body.connectedLocationIds.length > 0
        ? { connectedLocationIds: body.connectedLocationIds.map((s) => s.trim()).filter(Boolean) }
        : {}),
      ...(typeof body.travelMinutes === "number" && body.travelMinutes > 0
        ? { travelMinutes: Math.floor(body.travelMinutes) }
        : {}),
      ...(body.accessHours?.from && body.accessHours?.to
        ? { accessHours: { from: body.accessHours.from.trim(), to: body.accessHours.to.trim() } }
        : {}),
      ...(body.restrictedReason?.trim()
        ? { restrictedReason: body.restrictedReason.trim() }
        : {}),
      ...(typeof body.isRestLocation === "boolean"
        ? { isRestLocation: body.isRestLocation }
        : {}),
      slots: Array.isArray(body.slots) ? body.slots : [],
      ...(resolvedScene3d ? { scene3d: resolvedScene3d } : {}),
    };

    await mkdir(locDir, { recursive: true });
    await writeFile(
      join(locDir, "location.json"),
      JSON.stringify(clean, null, 2),
      "utf-8"
    );

    const all = await loadLocations(dataRoot);
    return all.find((l) => l.id === safeId)!;
  }

  routes.post("/locations", async (c) => {
    const body = (await c.req.json().catch(() => null)) as LocationConfig | null;
    if (!body?.id) return c.json({ error: "Missing location id" }, 400);
    try {
      const location = await saveLocationJson(body.id, body);
      return c.json({ location }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to create location" },
        400
      );
    }
  });

  routes.put("/locations/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as LocationConfig | null;
    if (!body) return c.json({ error: "Invalid location payload" }, 400);
    try {
      const location = await saveLocationJson(id, body);
      return c.json({ location });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update location" },
        400
      );
    }
  });

  routes.put("/locations/:id/scene3d", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid location id" }, 400);
    const body = (await c.req.json().catch(() => null)) as { scene3d?: Location3DScene } | null;
    if (!body?.scene3d) return c.json({ error: "Missing scene3d payload" }, 400);

    const jsonPath = join(dataRoot, "locations", safeId, "location.json");
    try {
      const existing = JSON.parse(await readFile(jsonPath, "utf-8")) as LocationConfig;
      existing.scene3d = sanitizeScene3d(body.scene3d);
      await writeFile(jsonPath, JSON.stringify(existing, null, 2), "utf-8");
      const all = await loadLocations(dataRoot);
      const location = all.find((l) => l.id === safeId);
      return c.json({ location });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to save scene3d" },
        400
      );
    }
  });

  routes.delete("/locations/:id", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid location id" }, 400);
    await rm(join(dataRoot, "locations", safeId), {
      recursive: true,
      force: true,
    });
    return c.json({ ok: true });
  });

  routes.post("/locations/:id/background", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid location id" }, 400);

    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    const locDir = join(dataRoot, "locations", safeId);
    await mkdir(locDir, { recursive: true });
    const bgFilename = `${safeId}.webp`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(join(locDir, bgFilename), bytes);

    // Ensure location.json references the uploaded filename
    const jsonPath = join(locDir, "location.json");
    try {
      const existing = JSON.parse(
        await readFile(jsonPath, "utf-8")
      ) as LocationConfig;
      existing.background = bgFilename;
      await writeFile(jsonPath, JSON.stringify(existing, null, 2), "utf-8");
    } catch {
      // location.json may be saved right after
    }

    const all = await loadLocations(dataRoot);
    const location = all.find((l) => l.id === safeId);
    return c.json({ ok: true, location });
  });

  return routes;
}
