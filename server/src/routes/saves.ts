import { Hono } from "hono";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import type { WorldStateManager } from "../engine/worldState.ts";

export function createSaveRoutes(
  dataRoot: string,
  worldState: WorldStateManager
) {
  const saves = new Hono();

  saves.get("/", (c) => {
    return c.json({
      saves: worldState.listSaves(),
      activeSaveId: worldState.getActiveSaveId(),
    });
  });

  saves.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      playerName?: string;
      startingLocationId?: string;
    } | null;

    const data = await loadAllGameData(dataRoot);
    try {
      const result = worldState.createSave(
        body?.name ?? "New Playthrough",
        body?.playerName ?? "Player",
        body?.startingLocationId ?? data.locations[0]?.id ?? "classroom",
        data.characters,
        data.locations
      );
      return c.json(result, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to create save" },
        400
      );
    }
  });

  saves.post("/checkpoint", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
    } | null;
    try {
      const save = worldState.createCheckpoint(body?.name);
      return c.json(
        {
          save,
          activeSaveId: worldState.getActiveSaveId(),
        },
        201
      );
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error ? err.message : "Failed to create checkpoint",
        },
        400
      );
    }
  });

  saves.post("/:id/load", async (c) => {
    const id = c.req.param("id");
    const data = await loadAllGameData(dataRoot);
    try {
      const result = worldState.loadSave(id, data.characters, data.locations);
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to load save" },
        404
      );
    }
  });

  saves.delete("/:id", async (c) => {
    const id = c.req.param("id");
    const data = await loadAllGameData(dataRoot);
    try {
      const result = worldState.deleteSave(id, data.characters, data.locations);
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to delete save" },
        404
      );
    }
  });

  return saves;
}
