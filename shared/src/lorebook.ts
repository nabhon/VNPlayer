/**
 * SillyTavern-compatible Lorebook (World Info) types.
 * Matches ST World Info V2/V3 fields so importing/exporting ST JSON is lossless.
 */

// ST selectiveLogic enum:
// 0 = AND ANY, 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL
export type SelectiveLogic = 0 | 1 | 2 | 3;

// ST position enum (subset used in VNPlayer):
// 0 = Before Character Defs, 1 = After Character Defs, 4 = At Depth in history
export type LorebookPosition = 0 | 1 | 4;

export interface LorebookEntry {
  uid: number;
  key: string[];
  keysecondary: string[];
  comment: string;
  content: string;
  constant: boolean;
  selective: boolean;
  selectiveLogic: SelectiveLogic;
  order: number;
  position: LorebookPosition;
  depth?: number;
  disable: boolean;
  probability?: number; // 0..100, default 100
  caseSensitive?: boolean;
  matchWholeWords?: boolean;
  scanDepth?: number;
}

export interface LorebookConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  scanDepth: number;
  tokenBudget: number;
  recursiveScanning: boolean;
  entries: LorebookEntry[];
}

export interface TriggeredLoreEntry {
  lorebookId: string;
  lorebookName: string;
  entry: LorebookEntry;
}
