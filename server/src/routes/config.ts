import { Hono } from "hono";
import type {
  GroupChatSettings,
  PresetConfig,
  ProviderConfig,
  UserPersona,
} from "@vnplayer/shared";
import { loadPresets } from "../loaders/dataLoader.ts";
import type { ConfigManager } from "../engine/configManager.ts";

export function createConfigRoutes(
  dataRoot: string,
  configManager: ConfigManager
) {
  const routes = new Hono();

  // Provider configuration
  routes.get("/provider", (c) => {
    return c.json({ provider: configManager.getProviderConfig() });
  });

  routes.put("/provider", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<ProviderConfig> | null;
    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid provider config payload" }, 400);
    }
    const updated = configManager.setProviderConfig(body);
    return c.json({ provider: updated });
  });

  routes.post("/provider/test", async (c) => {
    const provider = configManager.getActiveProvider();
    const result = await provider.testConnection();
    return c.json(result, result.ok ? 200 : 400);
  });

  // User Persona
  routes.get("/persona", (c) => {
    return c.json({ persona: configManager.getUserPersona() });
  });

  routes.put("/persona", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<UserPersona> | null;
    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid persona payload" }, 400);
    }
    const persona = configManager.setUserPersona(body);
    return c.json({ persona });
  });

  // Group Chat Settings
  routes.get("/group-settings", (c) => {
    return c.json({ groupSettings: configManager.getGroupChatSettings() });
  });

  routes.put("/group-settings", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<GroupChatSettings> | null;
    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid group settings payload" }, 400);
    }
    const groupSettings = configManager.setGroupChatSettings(body);
    return c.json({ groupSettings });
  });

  // Presets CRUD
  routes.get("/presets", async (c) => {
    const presets = await loadPresets(dataRoot);
    return c.json({
      presets,
      activePresetId: configManager.getActivePresetId(),
    });
  });

  routes.put("/presets/active", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      presetId?: string;
    } | null;
    if (!body?.presetId) {
      return c.json({ error: "Missing presetId" }, 400);
    }
    const presets = await loadPresets(dataRoot);
    if (!presets.some((p) => p.id === body.presetId)) {
      return c.json({ error: `Preset "${body.presetId}" not found` }, 404);
    }
    configManager.setActivePresetId(body.presetId);
    return c.json({ activePresetId: body.presetId });
  });

  routes.post("/presets", async (c) => {
    const body = (await c.req.json().catch(() => null)) as PresetConfig | null;
    if (!body?.id || !body?.name || !Array.isArray(body?.blocks)) {
      return c.json({ error: "Invalid preset payload" }, 400);
    }
    try {
      const saved = await configManager.savePreset(body);
      return c.json({ preset: saved }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to save preset" },
        400
      );
    }
  });

  routes.put("/presets/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as PresetConfig | null;
    if (!body?.name || !Array.isArray(body?.blocks)) {
      return c.json({ error: "Invalid preset payload" }, 400);
    }
    try {
      const saved = await configManager.savePreset({ ...body, id });
      return c.json({ preset: saved });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update preset" },
        400
      );
    }
  });

  routes.delete("/presets/:id", async (c) => {
    const id = c.req.param("id");
    try {
      await configManager.deletePreset(id);
      return c.json({ ok: true, activePresetId: configManager.getActivePresetId() });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to delete preset" },
        400
      );
    }
  });

  return routes;
}
