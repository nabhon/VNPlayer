export type ControlMode = "tags" | "tools";

export interface SamplerSettings {
  temperature: number;
  top_p: number;
  min_p: number;
  frequency_penalty: number;
  presence_penalty: number;
  max_tokens: number;
}

export type PromptBlockRole = "system" | "user" | "assistant" | "history";

export interface PromptBlock {
  id: string;
  name: string;
  role: PromptBlockRole;
  enabled: boolean;
  content: string;
}

export interface ContextSettings {
  maxContextTokens: number;
  maxHistoryMessages: number;
  autoSummarize: boolean;
  summarizeThreshold: number;
  keepRecentMessages: number;
  enableMemoryRecall?: boolean;
  maxRecalledMemories?: number;
}

export interface ChatMessagePayload {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface PresetConfig {
  timingHints?: boolean;
  id: string;
  name: string;
  controlMode: ControlMode;
  maxBeats: number;
  sampler: SamplerSettings;
  context?: ContextSettings;
  blocks: PromptBlock[];
}

export type ProviderKind = "openrouter" | "custom";

export interface ProviderConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
}
