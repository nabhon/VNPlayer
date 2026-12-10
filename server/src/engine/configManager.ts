import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  GroupChatSettings,
  PresetConfig,
  ProviderConfig,
  UserPersona,
} from "@vnplayer/shared";
import { loadPresets } from "../loaders/dataLoader.ts";
import { MockLLMProvider } from "../providers/mock.ts";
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
const GROUP_SETTING_KEY = "group_chat_settings";

export const DEFAULT_GROUP_CHAT_SETTINGS: GroupChatSettings = {
  mode: "natural",
  maxFollowUps: 3,
};

export const DEFAULT_USER_PERSONA: UserPersona = {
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
  private groupChatSettings: GroupChatSettings;
  private activePresetId = "default_vn";
  private customProviderOverride?: LLMProvider;

  constructor(options: ConfigManagerOptions) {
    this.dataRoot = options.dataRoot;
    this.repo = options.repo;
    this.customProviderOverride = options.customProviderOverride;

    const savedProvider = this.repo?.getSetting<ProviderConfig>(PROVIDER_SETTING_KEY);
    const savedPresetId = this.repo?.getSetting<string>(PRESET_SETTING_KEY);
    const savedPersona = this.repo?.getSetting<UserPersona>(PERSONA_SETTING_KEY);
    const savedGroup = this.repo?.getSetting<GroupChatSettings>(GROUP_SETTING_KEY);

    this.providerConfig = options.initialProviderConfig ??
      savedProvider ?? {
        kind: "mock",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "google/gemini-2.5-flash",
        apiKey: process.env.OPENROUTER_API_KEY ?? "",
      };

    this.userPersona = savedPersona
      ? { ...DEFAULT_USER_PERSONA, ...savedPersona }
      : { ...DEFAULT_USER_PERSONA };

    this.groupChatSettings = savedGroup
      ? { ...DEFAULT_GROUP_CHAT_SETTINGS, ...savedGroup }
      : { ...DEFAULT_GROUP_CHAT_SETTINGS };

    if (savedPresetId) {
      this.activePresetId = savedPresetId;
    }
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
    this.providerConfig = {
      ...this.providerConfig,
      ...next,
    };
    this.customProviderOverride = undefined;
    this.repo?.setSetting(PROVIDER_SETTING_KEY, this.providerConfig);
    return this.getProviderConfig();
  }

  getActiveProvider(): LLMProvider {
    if (this.customProviderOverride) {
      return this.customProviderOverride;
    }
    if (this.providerConfig.kind === "mock") {
      return new MockLLMProvider();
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
