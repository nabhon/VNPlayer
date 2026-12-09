import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PresetConfig, ProviderConfig } from "@vnplayer/shared";
import { loadPresets } from "../loaders/dataLoader.ts";
import { MockLLMProvider } from "../providers/mock.ts";
import { OpenAICompatibleProvider } from "../providers/openai.ts";
import type { LLMProvider } from "../providers/types.ts";

export interface ConfigManagerOptions {
  dataRoot: string;
  initialProviderConfig?: ProviderConfig;
  customProviderOverride?: LLMProvider;
}

export class ConfigManager {
  private dataRoot: string;
  private providerConfig: ProviderConfig;
  private activePresetId = "default_vn";
  private customProviderOverride?: LLMProvider;

  constructor(options: ConfigManagerOptions) {
    this.dataRoot = options.dataRoot;
    this.customProviderOverride = options.customProviderOverride;
    this.providerConfig = options.initialProviderConfig ?? {
      kind: "mock",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "google/gemini-2.5-flash",
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
    };
  }

  getProviderConfig(): ProviderConfig {
    return {
      ...this.providerConfig,
      // Keep apiKey present for editing; mask flag can be handled by UI
    };
  }

  setProviderConfig(next: Partial<ProviderConfig>): ProviderConfig {
    this.providerConfig = {
      ...this.providerConfig,
      ...next,
    };
    this.customProviderOverride = undefined;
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
      this.activePresetId = "default_vn";
    }
  }
}
