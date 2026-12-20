import type {
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatMessagePayload,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
  WorldClock,
} from "@vnplayer/shared";

export interface ProviderTurnContext {
  listenerIds?: string[];
  character: LoadedCharacter;
  characterState: CharacterRuntimeState;
  location: LoadedLocation;
  allLocations?: readonly LoadedLocation[];
  clock: WorldClock;
  playerMessage: string;
  history: readonly ChatHistoryEntry[];
  preset: PresetConfig;
  messages: readonly ChatMessagePayload[];
  isRemoteCall?: boolean;
  characterLocationId?: string | null;
}

export interface ProviderTurnOutput {
  rawText: string;
  toolArgs?: unknown;
}

export interface LLMProvider {
  readonly kind: string;
  readonly model: string;
  generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput>;
  summarize(
    messages: readonly ChatMessagePayload[],
    maxTokens?: number,
    temperature?: number
  ): Promise<string>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}
