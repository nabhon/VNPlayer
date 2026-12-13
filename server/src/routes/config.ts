import { Hono } from "hono";
import type {
  GroupChatSettings,
  PresetConfig,
  ProviderConfig,
  ResponseLanguage,
  UserPersona,
  WorldRoamingMode,
} from "@vnplayer/shared";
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

  // User Persona (legacy single-persona endpoints kept compatible)
  routes.get("/persona", async (c) => {
    await configManager.listPersonas();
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

  // Multi-Persona Entity Management
  routes.get("/personas", async (c) => {
    const personas = await configManager.listPersonas();
    return c.json({
      personas,
      activePersonaId: configManager.getActivePersonaId(),
    });
  });

  routes.put("/personas/active", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      personaId?: string;
    } | null;
    if (!body?.personaId) {
      return c.json({ error: "Missing personaId" }, 400);
    }
    try {
      const persona = await configManager.setActivePersonaId(body.personaId);
      return c.json({ persona, activePersonaId: persona.id });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to switch persona" },
        404
      );
    }
  });

  routes.post("/personas", async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | (Partial<UserPersona> & { activate?: boolean })
      | null;
    if (!body?.name || !body.name.trim()) {
      return c.json({ error: "Persona name is required" }, 400);
    }
    const saved = await configManager.savePersona(body);
    if (body.activate !== false) {
      await configManager.setActivePersonaId(saved.id);
    }
    return c.json(
      { persona: saved, activePersonaId: configManager.getActivePersonaId() },
      201
    );
  });

  routes.put("/personas/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Partial<UserPersona> | null;
    if (!body) return c.json({ error: "Invalid persona payload" }, 400);
    const saved = await configManager.savePersona({ ...body, id });
    return c.json({ persona: saved });
  });

  routes.delete("/personas/:id", async (c) => {
    const id = c.req.param("id");
    try {
      const res = await configManager.deletePersona(id);
      return c.json({ ok: true, activePersonaId: res.activePersonaId });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Delete failed" },
        400
      );
    }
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

  // World Roaming Mode (routine vs random)
  routes.get("/roaming-mode", (c) => {
    return c.json({ roamingMode: configManager.getRoamingMode() });
  });

  routes.put("/roaming-mode", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      roamingMode?: WorldRoamingMode;
    } | null;
    if (body?.roamingMode !== "routine" && body?.roamingMode !== "random") {
      return c.json({ error: 'roamingMode must be "routine" or "random"' }, 400);
    }
    const roamingMode = configManager.setRoamingMode(body.roamingMode);
    return c.json({ roamingMode });
  });

  // Output Response Language (en vs th)
  routes.get("/language", (c) => {
    return c.json({ responseLanguage: configManager.getResponseLanguage() });
  });

  routes.put("/language", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      responseLanguage?: ResponseLanguage;
    } | null;
    if (body?.responseLanguage !== "en" && body?.responseLanguage !== "th") {
      return c.json({ error: 'responseLanguage must be "en" or "th"' }, 400);
    }
    const responseLanguage = configManager.setResponseLanguage(body.responseLanguage);
    return c.json({ responseLanguage });
  });

  // Do Not Disturb toggle for Incoming PRTS Calls
  routes.get("/dnd", (c) => {
    return c.json({ dndEnabled: configManager.getDndEnabled() });
  });

  routes.put("/dnd", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      dndEnabled?: boolean;
    } | null;
    if (typeof body?.dndEnabled !== "boolean") {
      return c.json({ error: "dndEnabled must be a boolean" }, 400);
    }
    const dndEnabled = configManager.setDndEnabled(body.dndEnabled);
    return c.json({ dndEnabled });
  });

  // Single Arknights Preset (locked — no multi-preset creation/switching/deletion)
  routes.get("/presets", async (c) => {
    const active = await configManager.getActivePreset();
    return c.json({
      presets: [active],
      activePresetId: active.id,
      lockedSinglePreset: true,
    });
  });

  routes.put("/presets/active", async (c) => {
    const active = await configManager.getActivePreset();
    return c.json({ activePresetId: active.id, lockedSinglePreset: true });
  });

  routes.post("/presets", (c) => {
    return c.json(
      {
        error:
          "Multiple presets are disabled in Arknights mode. Only the single Rhodes Island preset is active.",
      },
      403
    );
  });

  routes.put("/presets/:id", async (c) => {
    const active = await configManager.getActivePreset();
    const body = (await c.req.json().catch(() => null)) as PresetConfig | null;
    if (!body?.name || !Array.isArray(body?.blocks)) {
      return c.json({ error: "Invalid preset payload" }, 400);
    }
    try {
      const saved = await configManager.savePreset({ ...body, id: active.id });
      return c.json({ preset: saved });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update preset" },
        400
      );
    }
  });

  routes.delete("/presets/:id", (c) => {
    return c.json(
      {
        error:
          "Cannot delete the locked Arknights preset.",
      },
      403
    );
  });

  return routes;
}
