import type {
  CharacterRuntimeState,
  ChatHistoryEntry,
  LoadedCharacter,
  LoadedLocation,
  WorldClock,
} from "@vnplayer/shared";

export interface ProviderTurnContext {
  character: LoadedCharacter;
  characterState: CharacterRuntimeState;
  location: LoadedLocation;
  clock: WorldClock;
  playerMessage: string;
  history: readonly ChatHistoryEntry[];
}

export interface ProviderTurnOutput {
  rawText: string;
  toolArgs?: unknown;
}

export interface LLMProvider {
  readonly kind: string;
  generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput>;
}
