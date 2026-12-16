import { Hono } from "hono";
import { AUTONOMY_MODES, type TimePeriod } from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import type { WorldStateManager } from "../engine/worldState.ts";
import type { ConfigManager } from "../engine/configManager.ts";

export function createWorldRoutes(
  dataRoot: string,
  worldState: WorldStateManager,
  configManager?: ConfigManager
) {
  const world = new Hono();

  world.on(["GET", "PUT"], "/autonomy", async (c) => {
    const body = c.req.method === "PUT" ? await c.req.json().catch(() => null) : null;
    const data = await loadAllGameData(dataRoot);
    const schedule = worldState.schedule!;
    const save = worldState.getActiveSaveId();
    if (c.req.method === "PUT") {
      if (body?.saveId !== save) return c.json({ error: "Save changed" }, 409);
      const mode = AUTONOMY_MODES.find((m) => m === body.mode);
      if (!mode) return c.json({ error: "Unknown autonomy mode" }, 400);
      schedule.autonomy.setMode(save, mode);
      worldState.invalidateSceneCache();
    }
    worldState.getScene(data.characters, data.locations);
    return c.json(schedule.autonomy.preview(worldState.scheduleContext(), schedule.list(save, true)));
  });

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
      restLocations: data.locations
        .filter((l) => l.isRestLocation)
        .map((l) => ({ id: l.id, name: l.name })),
    });
  });

  world.get("/relationships", async (c) => {
    const data = await loadAllGameData(dataRoot);
    return c.json({
      relationships: worldState.getAllRelationshipsList(data.characters),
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
      inConversation?: boolean;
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
        typeof body.travelMinutes === "number" ? body.travelMinutes : undefined,
        companionIds,
        body.inConversation === true
      );
      return c.json(scene);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to move";
      const status = msg.startsWith("Unknown location") ? 404 : 400;
      return c.json({ error: msg }, status);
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

  world.post("/scenario/start", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      targetTime?: string;
      locationId?: string;
      characterIds?: string[];
      prompt?: string;
      mode?: "participant" | "narrator";
    } | null;
    if (
      !body?.targetTime ||
      !body?.locationId ||
      !Array.isArray(body?.characterIds) ||
      !body?.prompt?.trim()
    ) {
      return c.json(
        { error: "Missing targetTime, locationId, characterIds, or prompt" },
        400
      );
    }
    const data = await loadAllGameData(dataRoot);
    try {
      const scene = worldState.startScenario(
        {
          targetTime: body.targetTime,
          locationId: body.locationId,
          characterIds: body.characterIds,
          prompt: body.prompt,
          mode: body.mode,
        },
        data.characters,
        data.locations
      );
      return c.json(scene);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to start scenario" },
        400
      );
    }
  });

  world.post("/scenario/end", async (c) => {
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.endScenario(data.characters, data.locations);
    return c.json(scene);
  });

  world.post("/incoming/decline", async (c) => {
    worldState.clearIncomingCall();
    const data = await loadAllGameData(dataRoot);
    return c.json(worldState.getScene(data.characters, data.locations));
  });

  world.post("/incoming/answer", async (c) => {
    const pending = worldState.getIncomingCall();
    if (!pending) {
      return c.json({ error: "No incoming call pending" }, 404);
    }
    worldState.clearIncomingCall();
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.getScene(data.characters, data.locations);
    return c.json({ incomingCall: pending, scene });
  });

  world.post("/skip-period", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      period?: TimePeriod;
    } | null;
    const valid: TimePeriod[] = ["morning", "afternoon", "evening", "night"];
    if (!body?.period || !valid.includes(body.period)) {
      return c.json(
        { error: 'period must be "morning", "afternoon", "evening", or "night"' },
        400
      );
    }
    const data = await loadAllGameData(dataRoot);
    const scene = worldState.skipToPeriod(body.period, data.characters, data.locations);
    return c.json(scene);
  });

  world.post("/summon", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      travelMinutes?: number;
    } | null;
    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    const data = await loadAllGameData(dataRoot);
    try {
      const scene = worldState.summonCharacterToCurrentLocation(
        body.characterId,
        data.characters,
        data.locations,
        typeof body.travelMinutes === "number" ? body.travelMinutes : 10
      );
      return c.json(scene);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to summon operator";
      const status = msg.startsWith("Unknown operator") ? 404 : 400;
      return c.json({ error: msg }, status);
    }
  });

  world.post("/visit-room", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
    } | null;
    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    const data = await loadAllGameData(dataRoot);
    const roamingMode = configManager?.getRoamingMode() ?? "routine";
    try {
      const result = worldState.visitCharacterRoom(
        body.characterId,
        data.characters,
        data.locations,
        roamingMode
      );
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to visit operator";
      const status = msg.startsWith("Unknown operator") ? 404 : 400;
      return c.json({ error: msg }, status);
    }
  });

  world.post("/rest-assign", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      locationId?: string | null;
    } | null;
    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    const data = await loadAllGameData(dataRoot);
    try {
      const scene = worldState.assignCharacterRest(
        body.characterId,
        body.locationId,
        data.characters,
        data.locations
      );
      return c.json(scene);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update rest assignment" },
        400
      );
    }
  });

  return world;
}
