import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  GroupChatSettings,
  PresetConfig,
  ProviderConfig,
  UserPersona,
  WorldRoamingMode,
} from "@vnplayer/shared";
import { loadPersonas, loadPresets } from "../loaders/dataLoader.ts";
import { OpenAICompatibleProvider } from "../providers/openai.ts";
import type { LLMProvider } from "../providers/types.ts";
import type { DatabaseRepository } from "../db/repository.ts";

export interface ConfigManagerOptions {
  dataRoot: string;
  repo?: DatabaseRepository;
  initialProviderConfig?: ProviderConfig;
  customProviderOverride?: LLMProvider;
}

const PROVIDER_SETTING_KEY = "provider_config";
const PRESET_SETTING_KEY = "active_preset_id";
const PERSONA_SETTING_KEY = "user_persona";
const ACTIVE_PERSONA_SETTING_KEY = "active_persona_id";
const GROUP_SETTING_KEY = "group_chat_settings";
const ROAMING_MODE_SETTING_KEY = "world_roaming_mode";

export const DEFAULT_GROUP_CHAT_SETTINGS: GroupChatSettings = {
  mode: "natural",
  maxFollowUps: 3,
};

export const DEFAULT_USER_PERSONA: UserPersona = {
  id: "default",
  name: "Player",
  gender: "",
  species: "Human",
  appearance: "",
  personality: "",
  notes: "",
};

export class ConfigManager {
  private dataRoot: string;
  private repo?: DatabaseRepository;
  private providerConfig: ProviderConfig;
  private userPersona: UserPersona;
  private activePersonaId = "default";
  private groupChatSettings: GroupChatSettings;
  private roamingMode: WorldRoamingMode = "routine";
  private activePresetId = "default_vn";
  private customProviderOverride?: LLMProvider;

  constructor(options: ConfigManagerOptions) {
    this.dataRoot = options.dataRoot;
    this.repo = options.repo;
    this.customProviderOverride = options.customProviderOverride;

    const savedProvider = this.repo?.getSetting<ProviderConfig>(PROVIDER_SETTING_KEY);
    const savedPresetId = this.repo?.getSetting<string>(PRESET_SETTING_KEY);
    const savedPersona = this.repo?.getSetting<Partial<UserPersona>>(PERSONA_SETTING_KEY);
    const savedActivePersonaId = this.repo?.getSetting<string>(ACTIVE_PERSONA_SETTING_KEY);
    const savedGroup = this.repo?.getSetting<GroupChatSettings>(GROUP_SETTING_KEY);
    const savedRoaming = this.repo?.getSetting<WorldRoamingMode>(ROAMING_MODE_SETTING_KEY);

    const normalizedSavedProvider = savedProvider
      ? {
          ...savedProvider,
          kind:
            savedProvider.kind === "custom" ? ("custom" as const) : ("openrouter" as const),
        }
      : null;

    this.providerConfig = options.initialProviderConfig ??
      normalizedSavedProvider ?? {
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "google/gemini-2.5-flash",
        apiKey: process.env.OPENROUTER_API_KEY ?? "",
      };

    this.userPersona = savedPersona
      ? { ...DEFAULT_USER_PERSONA, ...savedPersona, id: savedPersona.id || "default" }
      : { ...DEFAULT_USER_PERSONA };

    if (savedActivePersonaId) {
      this.activePersonaId = savedActivePersonaId;
    }

    this.groupChatSettings = savedGroup
      ? { ...DEFAULT_GROUP_CHAT_SETTINGS, ...savedGroup }
      : { ...DEFAULT_GROUP_CHAT_SETTINGS };

    if (savedRoaming === "routine" || savedRoaming === "random") {
      this.roamingMode = savedRoaming;
    }

    if (savedPresetId) {
      this.activePresetId = savedPresetId;
    }
  }

  getRoamingMode(): WorldRoamingMode {
    return this.roamingMode;
  }

  setRoamingMode(mode: WorldRoamingMode): WorldRoamingMode {
    this.roamingMode = mode === "random" ? "random" : "routine";
    this.repo?.setSetting(ROAMING_MODE_SETTING_KEY, this.roamingMode);
    return this.roamingMode;
  }

  getActivePersonaId(): string {
    return this.activePersonaId;
  }

  async listPersonas(): Promise<UserPersona[]> {
    const onDisk = await loadPersonas(this.dataRoot);
    if (onDisk.length > 0) {
      const active = onDisk.find((p) => p.id === this.activePersonaId);
      if (active) {
        this.userPersona = active;
      } else {
        this.activePersonaId = onDisk[0]!.id;
        this.userPersona = onDisk[0]!;
      }
      return onDisk;
    }
    return [{ ...this.userPersona }];
  }

  async savePersona(persona: Partial<UserPersona> & { id?: string }): Promise<UserPersona> {
    const rawId = persona.id?.trim() || this.activePersonaId || "default";
    const safeId =
      rawId.toLowerCase().replace(/[^a-z0-9_-]/g, "") || `persona_${Date.now()}`;

    const clean: UserPersona = {
      ...DEFAULT_USER_PERSONA,
      ...persona,
      id: safeId,
      name: persona.name?.trim() || "Player",
    };

    const dir = join(this.dataRoot, "personas");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, `${safeId}.json`),
      JSON.stringify(clean, null, 2),
      "utf-8"
    );

    if (safeId === this.activePersonaId) {
      this.userPersona = clean;
      this.repo?.setSetting(PERSONA_SETTING_KEY, clean);
    }
    return clean;
  }

  async setActivePersonaId(personaId: string): Promise<UserPersona> {
    const personas = await this.listPersonas();
    const found = personas.find((p) => p.id === personaId);
    if (!found) {
      throw new Error(`Persona "${personaId}" not found`);
    }
    this.activePersonaId = found.id;
    this.userPersona = found;
    this.repo?.setSetting(ACTIVE_PERSONA_SETTING_KEY, found.id);
    this.repo?.setSetting(PERSONA_SETTING_KEY, found);
    return { ...found };
  }

  async deletePersona(personaId: string): Promise<{ activePersonaId: string }> {
    const safeId = personaId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!safeId) throw new Error("Invalid persona id");
    try {
      await unlink(join(this.dataRoot, "personas", `${safeId}.json`));
    } catch {
      // May not have been persisted on disk yet
    }
    const remaining = await loadPersonas(this.dataRoot);
    if (this.activePersonaId === safeId) {
      if (remaining[0]) {
        this.activePersonaId = remaining[0].id;
        this.userPersona = remaining[0];
      } else {
        this.activePersonaId = "default";
        this.userPersona = { ...DEFAULT_USER_PERSONA };
      }
      this.repo?.setSetting(ACTIVE_PERSONA_SETTING_KEY, this.activePersonaId);
      this.repo?.setSetting(PERSONA_SETTING_KEY, this.userPersona);
    }
    return { activePersonaId: this.activePersonaId };
  }

  getGroupChatSettings(): GroupChatSettings {
    return { ...this.groupChatSettings };
  }

  setGroupChatSettings(next: Partial<GroupChatSettings>): GroupChatSettings {
    this.groupChatSettings = {
      mode: next.mode ?? this.groupChatSettings.mode,
      maxFollowUps:
        typeof next.maxFollowUps === "number"
          ? Math.max(0, Math.min(4, Math.floor(next.maxFollowUps)))
          : this.groupChatSettings.maxFollowUps,
    };
    this.repo?.setSetting(GROUP_SETTING_KEY, this.groupChatSettings);
    return this.getGroupChatSettings();
  }

  getUserPersona(): UserPersona {
    return { ...this.userPersona };
  }

  setUserPersona(next: Partial<UserPersona>): UserPersona {
    this.userPersona = {
      ...this.userPersona,
      ...next,
    };
    this.repo?.setSetting(PERSONA_SETTING_KEY, this.userPersona);
    return this.getUserPersona();
  }

  getProviderConfig(): ProviderConfig {
    return { ...this.providerConfig };
  }

  setProviderConfig(next: Partial<ProviderConfig>): ProviderConfig {
    const nextKind =
      next.kind === "custom"
        ? "custom"
        : next.kind === "openrouter"
          ? "openrouter"
          : this.providerConfig.kind;
    this.providerConfig = {
      ...this.providerConfig,
      ...next,
      kind: nextKind,
    };
    this.customProviderOverride = undefined;
    this.repo?.setSetting(PROVIDER_SETTING_KEY, this.providerConfig);
    return this.getProviderConfig();
  }

  getActiveProvider(): LLMProvider {
    if (this.customProviderOverride) {
      return this.customProviderOverride;
    }
    return new OpenAICompatibleProvider({ config: this.providerConfig });
  }

  getActivePresetId(): string {
    return this.activePresetId;
  }

  setActivePresetId(presetId: string): void {
    this.activePresetId = presetId;
    this.repo?.setSetting(PRESET_SETTING_KEY, presetId);
  }

  async getActivePreset(): Promise<PresetConfig> {
    const presets = await loadPresets(this.dataRoot);
    const match = presets.find((p) => p.id === this.activePresetId);
    if (match) return match;
    if (presets[0]) {
      this.activePresetId = presets[0].id;
      return presets[0];
    }
    throw new Error("No presets found in data/presets/");
  }

  async savePreset(preset: PresetConfig): Promise<PresetConfig> {
    const safeId = preset.id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) {
      throw new Error("Preset id must contain alphanumeric characters, _ or -.");
    }
    const cleanPreset: PresetConfig = { ...preset, id: safeId };
    const presetsDir = join(this.dataRoot, "presets");
    await mkdir(presetsDir, { recursive: true });
    await writeFile(
      join(presetsDir, `${safeId}.json`),
      JSON.stringify(cleanPreset, null, 2),
      "utf-8"
    );
    return cleanPreset;
  }

  async deletePreset(presetId: string): Promise<void> {
    const safeId = presetId.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId || safeId === "default_vn") {
      throw new Error("Cannot delete default_vn preset.");
    }
    await unlink(join(this.dataRoot, "presets", `${safeId}.json`));
    if (this.activePresetId === safeId) {
      this.setActivePresetId("default_vn");
    }
  }
}
