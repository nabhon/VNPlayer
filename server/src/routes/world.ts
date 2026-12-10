import { Hono } from "hono";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import type { WorldStateManager } from "../engine/worldState.ts";
import type { ConfigManager } from "../engine/configManager.ts";

export function createWorldRoutes(
  dataRoot: string,
  worldState: WorldStateManager,
  configManager?: ConfigManager
) {
  const world = new Hono();

  world.get("/scene", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.getScene(data.characters, data.locations);
    return c.json(scene);
  });

  world.get("/characters", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const roamingMode = configManager?.getRoamingMode() ?? "routine";
    const characters = worldState.getCharacterDirectory(
      data.characters,
      data.locations,
      roamingMode
    );
    return c.json({
      clock: worldState.getClock(),
      roamingMode,
      characters,
    });
  });

  world.post("/shuffle", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const roamingMode = configManager?.getRoamingMode() ?? "routine";
    const scene = worldState.shuffleNpcLocations(
      data.characters,
      data.locations,
      roamingMode
    );
    return c.json(scene);
  });

  world.post("/move", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      targetLocationId?: string;
      travelMinutes?: number;
      companionCharacterId?: string;
      companionCharacterIds?: string[];
    } | null;

    if (!body?.targetLocationId || typeof body.targetLocationId !== "string") {
      return c.json({ error: "Missing targetLocationId" }, 400);
    }

    const companionIds = Array.isArray(body.companionCharacterIds)
      ? body.companionCharacterIds.filter((id): id is string => typeof id === "string")
      : typeof body.companionCharacterId === "string"
        ? [body.companionCharacterId]
        : undefined;

    const data = await loadAllGameData(dataRoot);
    try {
      const scene = worldState.moveTo(
        body.targetLocationId,
        data.characters,
        data.locations,
        typeof body.travelMinutes === "number" ? body.travelMinutes : 10,
        companionIds
      );
      return c.json(scene);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to move" },
        404
      );
    }
  });

  world.post("/wait", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      minutes?: number;
    } | null;

    const minutes = typeof body?.minutes === "number" ? body.minutes : 30;
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.wait(minutes, data.characters, data.locations);
    return c.json(scene);
  });

  world.post("/sleep", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.sleep(data.characters, data.locations);
    return c.json(scene);
  });

  return world;
}
