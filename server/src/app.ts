import { Hono } from "hono";
import { cors } from "hono/cors";
import { resolve, sep } from "node:path";
import { loadAllGameData } from "./loaders/dataLoader.ts";
import { WorldStateManager, type WorldStateOptions } from "./engine/worldState.ts";
import { ConfigManager } from "./engine/configManager.ts";
import { createWorldRoutes } from "./routes/world.ts";
import { createChatRoutes } from "./routes/chat.ts";
import { createConfigRoutes } from "./routes/config.ts";
import type { LLMProvider } from "./providers/types.ts";
import type { ProviderConfig } from "@vnplayer/shared";

export interface AppOptions {
  dataRoot?: string;
  worldStateOptions?: WorldStateOptions;
  provider?: LLMProvider;
  initialProviderConfig?: ProviderConfig;
}

export function createApp(options: AppOptions = {}) {
  const dataRoot = resolve(options.dataRoot ?? resolve(import.meta.dir, "../..", "data"));
  const worldState = new WorldStateManager(options.worldStateOptions);
  const configManager = new ConfigManager({
    dataRoot,
    initialProviderConfig: options.initialProviderConfig,
    customProviderOverride: options.provider,
  });
  const app = new Hono();

  app.use("/api/*", cors());

  app.get("/api/health", (c) => {
    const activeProvider = configManager.getActiveProvider();
    return c.json({
      ok: true,
      runtime: "bun",
      bunVersion: Bun.version,
      milestone: 4,
      provider: activeProvider.kind,
      model: activeProvider.model,
    });
  });

  app.route("/api/world", createWorldRoutes(dataRoot, worldState));
  app.route("/api/chat", createChatRoutes(dataRoot, worldState, configManager));
  app.route("/api", createConfigRoutes(dataRoot, configManager));

  app.get("/api/characters", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ characters: data.characters });
  });

  app.get("/api/locations", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ locations: data.locations });
  });

  // Serve static .webp assets from data/ safely (preventing path traversal)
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
    if (fullPath.toLowerCase().endsWith(".webp")) {
      headers.set("Content-Type", "image/webp");
    }
    headers.set("Cache-Control", "no-cache");

    return new Response(file, { status: 200, headers });
  });

  return app;
}
