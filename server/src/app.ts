import { Hono } from "hono";
import { Encounters } from "./engine/encounters.ts";
import { minute, Schedule } from "./engine/schedule.ts";
import { imageVersion, imageVersions } from "./assets.ts";
import { cors } from "hono/cors";
import { resolve, sep } from "node:path";
import type { Database } from "bun:sqlite";
import { loadAllGameData } from "./loaders/dataLoader.ts";
import { openDatabase } from "./db/connection.ts";
import { DatabaseRepository } from "./db/repository.ts";
import { WorldStateManager, type WorldStateOptions } from "./engine/worldState.ts";
import { ConfigManager } from "./engine/configManager.ts";
import { createWorldRoutes } from "./routes/world.ts";
import { createChatRoutes } from "./routes/chat.ts";
import { createConfigRoutes } from "./routes/config.ts";
import { createSaveRoutes } from "./routes/saves.ts";
import { createEditorRoutes } from "./routes/editors.ts";
import { createFurnitureRoutes } from "./routes/furniture.ts";
import { createPackRoutes } from "./routes/packs.ts";
import { createLorebookRoutes } from "./routes/lorebooks.ts";
import type { LLMProvider } from "./providers/types.ts";
import type { ProviderConfig } from "@vnplayer/shared";

export interface AppOptions {
  dataRoot?: string;
  dbPath?: string;
  db?: Database;
  worldStateOptions?: WorldStateOptions;
  provider?: LLMProvider;
  initialProviderConfig?: ProviderConfig;
}

export function createApp(options: AppOptions = {}) {
  const dataRoot = resolve(options.dataRoot ?? resolve(import.meta.dir, "../..", "data"));
  const defaultDbPath =
    process.env.NODE_ENV === "test"
      ? ":memory:"
      : resolve(dataRoot, "saves", "vnplayer.sqlite");
  const db = options.db ?? openDatabase(options.dbPath ?? defaultDbPath);
  const repo = new DatabaseRepository(db);
  const schedule = new Schedule(db);

  const configManager = new ConfigManager({
    dataRoot,
    repo,
    initialProviderConfig: options.initialProviderConfig,
    customProviderOverride: options.provider,
  });
  const worldState = new WorldStateManager({
    ...options.worldStateOptions,
    schedule,
    encounters: new Encounters(db, repo, options.worldStateOptions?.rng),
    getLanguage: () => configManager.getResponseLanguage(),
    repo,
    getRoamingMode: () => configManager.getRoamingMode(),
    getDndEnabled: () => configManager.getDndEnabled(),
  });
  const app = new Hono();

  app.use("/api/*", cors());

  app.get("/api/health", (c) => {
    const activeProvider = configManager.getActiveProvider();
    return c.json({
      ok: true,
      runtime: "bun",
      bunVersion: Bun.version,
      milestone: 9,
      provider: activeProvider.kind,
      model: activeProvider.model,
      activeSaveId: worldState.getActiveSaveId(),
    });
  });

  app.route("/api/world", createWorldRoutes(dataRoot, worldState, configManager));
  app.get("/api/memory/reports", (c) => c.json(
    schedule.knowledge.reports(worldState.getActiveSaveId(), minute(worldState.getClock()))
  ));
  app.get("/api/appointments", (c) => {
    const saveId = worldState.getActiveSaveId();
    return c.json({ saveId, appointments: schedule.list(saveId) });
  });
  app.post("/api/appointments/:id/:operation", async (c) => {
    const body = await c.req.json().catch(() => null);
    const data = await loadAllGameData(dataRoot);
    const operation = c.req.param("operation");
    if (body?.saveId !== worldState.getActiveSaveId()) return c.json({ error: "Save changed" }, 409);
    if (operation !== "respond" && operation !== "cancel") return c.json({ error: "Invalid operation" }, 400);
    worldState.getScene(data.characters, data.locations);
    try {
      const item = worldState.respondToMeeting(c.req.param("id"), operation === "cancel" ? "cancel" : body.action);
      return c.json(item);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Meeting unavailable" }, 409);
    }
  });
  app.get("/api/encounters", (c) => c.json(worldState.encounters!.history(worldState.getActiveSaveId())));
  app.post("/api/encounters/:id/ignore", (c) => {
    worldState.encounters!.dismiss(worldState.getActiveSaveId(), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/api/encounters/:id/listen", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const id = c.req.param("id");
    const save = worldState.getActiveSaveId();
    const scene = () => worldState.getScene(data.characters, data.locations);
    const live = worldState.getRelationships();
    try {
      const result = await worldState.encounters!.listen(save, id, scene(), data.characters, live,
        configManager.getActiveProvider(), () => worldState.getActiveSaveId() === save &&
          worldState.getRelationships() === live && scene().operatorEncounter?.id === id);
      return result ? c.json(result) : c.json({ error: "Encounter unavailable" }, 409);
    } catch {
      return c.json({ error: "Conversation unavailable. Retrying may use another request." }, 502);
    }
  });
  app.route("/api/chat", createChatRoutes(dataRoot, worldState, configManager));
  app.route("/api/saves", createSaveRoutes(dataRoot, worldState));
  app.route("/api/packs", createPackRoutes(dataRoot));
  app.route("/api/lorebooks", createLorebookRoutes(dataRoot));
  app.route("/api", createConfigRoutes(dataRoot, configManager));
  app.route("/api", createEditorRoutes(dataRoot));
  app.route("/api", createFurnitureRoutes(dataRoot));

  app.get("/api/characters", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ characters: data.characters });
  });

  app.get("/api/locations", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({
      locations: data.locations.filter((l) => !l.isPrivateRoom),
      defaultRoomBackgroundUrl: data.defaultRoomBackgroundUrl,
    });
  });

  app.get("/api/assets/versions", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await imageVersions(dataRoot));
  });

  app.get("/assets/*", async (c) => {
    const relPath = decodeURIComponent(c.req.path.replace(/^\/assets\//, ""));
    const fullPath = resolve(dataRoot, relPath);

    if (!fullPath.startsWith(dataRoot + sep)) {
      return c.text("Forbidden", 403);
    }

    const file = Bun.file(fullPath);
    if (!(await file.exists())) {
      return c.text("Asset not found", 404);
    }

    const headers = new Headers();
    const lower = fullPath.toLowerCase();
    if (lower.endsWith(".webp")) {
      headers.set("Content-Type", "image/webp");
    } else if (lower.endsWith(".png")) {
      headers.set("Content-Type", "image/png");
    } else if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
      headers.set("Content-Type", "image/jpeg");
    } else if (lower.endsWith(".skel")) {
      headers.set("Content-Type", "application/octet-stream");
    } else if (lower.endsWith(".atlas")) {
      headers.set("Content-Type", "text/plain; charset=utf-8");
    } else if (lower.endsWith(".obj")) {
      headers.set("Content-Type", "text/plain; charset=utf-8");
    }
    headers.set("Cache-Control", "no-cache");
    const version = await imageVersion(fullPath);
    if (version) {
      const tag = `W/"${version}"`;
      headers.set("ETag", tag);
      if (c.req.query("v") === version) {
        headers.set("Cache-Control", "private, max-age=31536000, immutable");
      }
      const tags = c.req.header("If-None-Match")?.split(",") ?? [];
      if (tags.some((t) => t.trim() === "*" || t.trim().replace(/^W\//, "") === tag.slice(2))) {
        return new Response(null, { status: 304, headers });
      }
    }

    return new Response(file, { status: 200, headers });
  });

  return app;
}
