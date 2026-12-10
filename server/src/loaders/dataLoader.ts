import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  isBaseKey,
  isFaceKey,
  getLocationBackgroundUrl,
  type BaseKey,
  type FaceKey,
  type CharacterConfig,
  type LoadedCharacter,
  type LocationConfig,
  type LoadedLocation,
  type LorebookConfig,
  type PresetConfig,
  type UserPersona,
} from "@vnplayer/shared";

export interface LoadedGameData {
  characters: LoadedCharacter[];
  locations: LoadedLocation[];
  presets: PresetConfig[];
  lorebooks: LorebookConfig[];
  personas: UserPersona[];
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function scanSpriteKeys<T extends string>(
  dirPath: string,
  guard: (key: string) => key is T
): Promise<T[]> {
  if (!(await pathExists(dirPath))) return [];
  const entries = await readdir(dirPath);
  const found: T[] = [];
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith(".webp")) continue;
    const key = entry.slice(0, -5);
    if (guard(key)) {
      found.push(key);
    }
  }
  return found;
}

function assertValidCharacter(raw: unknown, sourcePath: string): CharacterConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Invalid character JSON at ${sourcePath}: expected object`);
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) {
    throw new Error(`Invalid character JSON at ${sourcePath}: missing "id"`);
  }
  if (typeof obj.name !== "string" || !obj.name.trim()) {
    throw new Error(`Invalid character JSON at ${sourcePath}: missing "name"`);
  }
  if (!obj.attributes || typeof obj.attributes !== "object") {
    throw new Error(
      `Invalid character JSON at ${sourcePath}: missing "attributes"`
    );
  }
  if (!Array.isArray(obj.routine)) {
    throw new Error(
      `Invalid character JSON at ${sourcePath}: "routine" must be an array`
    );
  }
  // Normalize legacy affection -> trust and species -> race for seamless loading
  const char = raw as CharacterConfig & {
    defaultMood?: { trust?: number; affection?: number; mood?: string; energy?: number; note?: string };
  };
  const dm = char.defaultMood ?? { mood: "neutral", energy: 80, trust: 10, note: "" };
  const resolvedTrust =
    typeof dm.trust === "number"
      ? dm.trust
      : typeof dm.affection === "number"
        ? dm.affection
        : 10;
  char.defaultMood = {
    mood: dm.mood ?? "neutral",
    energy: typeof dm.energy === "number" ? dm.energy : 80,
    trust: resolvedTrust,
    note: dm.note ?? "",
  };
  if (!char.attributes.race && char.attributes.species) {
    char.attributes.race = char.attributes.species;
  }
  return char as CharacterConfig;
}

function assertValidLocation(raw: unknown, sourcePath: string): LocationConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Invalid location JSON at ${sourcePath}: expected object`);
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) {
    throw new Error(`Invalid location JSON at ${sourcePath}: missing "id"`);
  }
  if (typeof obj.name !== "string" || !obj.name.trim()) {
    throw new Error(`Invalid location JSON at ${sourcePath}: missing "name"`);
  }
  if (typeof obj.background !== "string" || !obj.background.trim()) {
    throw new Error(
      `Invalid location JSON at ${sourcePath}: missing "background"`
    );
  }
  if (!Array.isArray(obj.slots)) {
    throw new Error(
      `Invalid location JSON at ${sourcePath}: "slots" must be an array`
    );
  }
  return raw as LocationConfig;
}

export async function loadCharacters(dataRoot: string): Promise<LoadedCharacter[]> {
  const charsDir = join(dataRoot, "characters");
  if (!(await pathExists(charsDir))) return [];

  const dirs = await readdir(charsDir, { withFileTypes: true });
  const results: LoadedCharacter[] = [];

  for (const dirent of dirs) {
    if (!dirent.isDirectory()) continue;
    const charDir = join(charsDir, dirent.name);
    const jsonPath = join(charDir, "character.json");
    if (!(await pathExists(jsonPath))) continue;

    const raw = JSON.parse(await readFile(jsonPath, "utf-8"));
    const config = assertValidCharacter(raw, jsonPath);

    const availableBases = await scanSpriteKeys<BaseKey>(
      join(charDir, "sprites", "base"),
      isBaseKey
    );
    const availableFaces = await scanSpriteKeys<FaceKey>(
      join(charDir, "sprites", "face"),
      isFaceKey
    );

    results.push({
      ...config,
      availableBases,
      availableFaces,
    });
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadLocations(dataRoot: string): Promise<LoadedLocation[]> {
  const locsDir = join(dataRoot, "locations");
  if (!(await pathExists(locsDir))) return [];

  const dirs = await readdir(locsDir, { withFileTypes: true });
  const results: LoadedLocation[] = [];

  for (const dirent of dirs) {
    if (!dirent.isDirectory()) continue;
    const locDir = join(locsDir, dirent.name);
    const jsonPath = join(locDir, "location.json");
    if (!(await pathExists(jsonPath))) continue;

    const raw = JSON.parse(await readFile(jsonPath, "utf-8"));
    const config = assertValidLocation(raw, jsonPath);

    results.push({
      ...config,
      backgroundUrl: getLocationBackgroundUrl(config.id, config.background),
    });
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadPresets(dataRoot: string): Promise<PresetConfig[]> {
  const presetsDir = join(dataRoot, "presets");
  if (!(await pathExists(presetsDir))) return [];

  const files = await readdir(presetsDir);
  const results: PresetConfig[] = [];

  for (const file of files) {
    if (!file.toLowerCase().endsWith(".json")) continue;
    const filePath = join(presetsDir, file);
    const raw = JSON.parse(await readFile(filePath, "utf-8")) as PresetConfig;
    if (raw && typeof raw.id === "string") {
      results.push(raw);
    }
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadLorebooks(dataRoot: string): Promise<LorebookConfig[]> {
  const dir = join(dataRoot, "lorebooks");
  if (!(await pathExists(dir))) return [];

  const files = await readdir(dir);
  const results: LorebookConfig[] = [];

  for (const file of files) {
    if (!file.toLowerCase().endsWith(".json")) continue;
    const filePath = join(dir, file);
    try {
      const raw = JSON.parse(await readFile(filePath, "utf-8")) as LorebookConfig;
      if (raw && typeof raw.id === "string" && Array.isArray(raw.entries)) {
        results.push(raw);
      }
    } catch {
      // Skip malformed json files gracefully
    }
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadPersonas(dataRoot: string): Promise<UserPersona[]> {
  const dir = join(dataRoot, "personas");
  if (!(await pathExists(dir))) return [];

  const files = await readdir(dir);
  const results: UserPersona[] = [];

  for (const file of files) {
    if (!file.toLowerCase().endsWith(".json")) continue;
    const filePath = join(dir, file);
    try {
      const raw = JSON.parse(await readFile(filePath, "utf-8")) as UserPersona;
      if (raw && typeof raw.id === "string" && typeof raw.name === "string") {
        results.push(raw);
      }
    } catch {
      // Skip malformed json
    }
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadAllGameData(dataRoot: string): Promise<LoadedGameData> {
  const absRoot = resolve(dataRoot);
  const [characters, locations, presets, lorebooks, personas] = await Promise.all([
    loadCharacters(absRoot),
    loadLocations(absRoot),
    loadPresets(absRoot),
    loadLorebooks(absRoot),
    loadPersonas(absRoot),
  ]);
  return { characters, locations, presets, lorebooks, personas };
}
