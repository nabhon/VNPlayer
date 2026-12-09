import { Hono } from "hono";
import { cors } from "hono/cors";
import { resolve, sep } from "node:path";
import { loadAllGameData } from "./loaders/dataLoader.ts";
import { WorldStateManager, type WorldStateOptions } from "./engine/worldState.ts";
import { createWorldRoutes } from "./routes/world.ts";
import { createChatRoutes } from "./routes/chat.ts";
import { MockLLMProvider } from "./providers/mock.ts";
import type { LLMProvider } from "./providers/types.ts";

export interface AppOptions {
  dataRoot?: string;
  worldStateOptions?: WorldStateOptions;
  provider?: LLMProvider;
}

export function createApp(options: AppOptions = {}) {
  const dataRoot = resolve(options.dataRoot ?? resolve(import.meta.dir, "../..", "data"));
  const worldState = new WorldStateManager(options.worldStateOptions);
  const provider = options.provider ?? new MockLLMProvider();
  const app = new Hono();

  app.use("/api/*", cors());

  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      runtime: "bun",
      bunVersion: Bun.version,
      milestone: 3,
      provider: provider.kind,
    });
  });

  app.route("/api/world", createWorldRoutes(dataRoot, worldState));
  app.route("/api/chat", createChatRoutes(dataRoot, worldState, provider));

  app.get("/api/characters", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ characters: data.characters });
  });

  app.get("/api/locations", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ locations: data.locations });
  });

  app.get("/api/presets", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({ presets: data.presets });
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
