import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { loadAllGameData } from "../loaders/dataLoader.ts";

export type ConflictMode = "skip" | "overwrite" | "rename";

export interface WorldPackManifest {
  formatVersion: 1;
  name: string;
  author: string;
  description: string;
  exportedAt: string;
  characters: string[];
  locations: string[];
  presets: string[];
  lorebooks: string[];
}

export interface ExportWorldPackOptions {
  packName?: string;
  author?: string;
  description?: string;
  characterIds?: string[];
  locationIds?: string[];
  presetIds?: string[];
  lorebookIds?: string[];
}

export interface InspectWorldPackResult {
  manifest: WorldPackManifest;
  fileCount: number;
  conflicts: {
    characters: string[];
    locations: string[];
    presets: string[];
    lorebooks: string[];
  };
}

export interface ImportWorldPackResult {
  imported: {
    characters: string[];
    locations: string[];
    presets: string[];
    lorebooks: string[];
  };
  skipped: {
    characters: string[];
    locations: string[];
    presets: string[];
    lorebooks: string[];
  };
  renamed: Record<string, string>;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function collectDirFiles(
  baseDir: string,
  zipPrefix: string,
  out: Zippable
): Promise<void> {
  if (!(await exists(baseDir))) return;
  const entries = await readdir(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(baseDir, entry.name);
    const zipPath = `${zipPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectDirFiles(full, zipPath, out);
    } else if (entry.isFile()) {
      const buf = await readFile(full);
      // .webp files are already compressed; store at level 0 for speed & size
      const isWebp = entry.name.toLowerCase().endsWith(".webp");
      out[zipPath] = isWebp ? [new Uint8Array(buf), { level: 0 }] : new Uint8Array(buf);
    }
  }
}

function assertSafeZipEntryPath(entryPath: string): string {
  const normalized = entryPath.replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.includes("..") ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new Error(`Unsafe zip entry path rejected: "${entryPath}"`);
  }
  return normalized;
}

function parseUnzippedEntries(zipBytes: Uint8Array): Map<string, Uint8Array> {
  const raw = unzipSync(zipBytes);
  const map = new Map<string, Uint8Array>();
  for (const [key, data] of Object.entries(raw)) {
    const safe = assertSafeZipEntryPath(key);
    if (safe.endsWith("/")) continue; // skip directory entries
    map.set(safe, data);
  }
  return map;
}

function discoverPackIds(entries: Map<string, Uint8Array>): {
  characters: string[];
  locations: string[];
  presets: string[];
  lorebooks: string[];
} {
  const chars = new Set<string>();
  const locs = new Set<string>();
  const presets = new Set<string>();
  const lorebooks = new Set<string>();

  for (const path of entries.keys()) {
    const charMatch = /^characters\/([^/]+)\//.exec(path);
    if (charMatch) chars.add(charMatch[1]!);

    const locMatch = /^locations\/([^/]+)\//.exec(path);
    if (locMatch) locs.add(locMatch[1]!);

    const presetMatch = /^presets\/([^/]+)\.json$/i.exec(path);
    if (presetMatch) presets.add(presetMatch[1]!);

    const loreMatch = /^lorebooks\/([^/]+)\.json$/i.exec(path);
    if (loreMatch) lorebooks.add(loreMatch[1]!);
  }

  return {
    characters: [...chars].sort(),
    locations: [...locs].sort(),
    presets: [...presets].sort(),
    lorebooks: [...lorebooks].sort(),
  };
}

export async function exportWorldPack(
  dataRoot: string,
  options: ExportWorldPackOptions = {}
): Promise<{ zipBytes: Uint8Array; manifest: WorldPackManifest }> {
  const absRoot = resolve(dataRoot);
  const loaded = await loadAllGameData(absRoot);

  const selectedChars = options.characterIds
    ? loaded.characters.filter((c) => options.characterIds!.includes(c.id))
    : loaded.characters;
  const selectedLocs = options.locationIds
    ? loaded.locations.filter((l) => options.locationIds!.includes(l.id))
    : loaded.locations;
  const selectedPresets = options.presetIds
    ? loaded.presets.filter((p) => options.presetIds!.includes(p.id))
    : loaded.presets;
  const selectedLorebooks = options.lorebookIds
    ? loaded.lorebooks.filter((b) => options.lorebookIds!.includes(b.id))
    : loaded.lorebooks;

  const files: Zippable = {};

  for (const char of selectedChars) {
    await collectDirFiles(
      join(absRoot, "characters", char.id),
      `characters/${char.id}`,
      files
    );
  }

  for (const loc of selectedLocs) {
    await collectDirFiles(
      join(absRoot, "locations", loc.id),
      `locations/${loc.id}`,
      files
    );
  }

  for (const preset of selectedPresets) {
    const presetPath = join(absRoot, "presets", `${preset.id}.json`);
    if (await exists(presetPath)) {
      const buf = await readFile(presetPath);
      files[`presets/${preset.id}.json`] = new Uint8Array(buf);
    }
  }

  for (const book of selectedLorebooks) {
    const bookPath = join(absRoot, "lorebooks", `${book.id}.json`);
    if (await exists(bookPath)) {
      const buf = await readFile(bookPath);
      files[`lorebooks/${book.id}.json`] = new Uint8Array(buf);
    }
  }

  const manifest: WorldPackManifest = {
    formatVersion: 1,
    name: options.packName?.trim() || "VNPlayer World Pack",
    author: options.author?.trim() || "Unknown",
    description: options.description?.trim() || "",
    exportedAt: new Date().toISOString(),
    characters: selectedChars.map((c) => c.id),
    locations: selectedLocs.map((l) => l.id),
    presets: selectedPresets.map((p) => p.id),
    lorebooks: selectedLorebooks.map((b) => b.id),
  };

  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));

  const zipBytes = zipSync(files, { level: 6 });
  return { zipBytes, manifest };
}

export async function inspectWorldPack(
  zipBytes: Uint8Array,
  dataRoot: string
): Promise<InspectWorldPackResult> {
  const absRoot = resolve(dataRoot);
  const entries = parseUnzippedEntries(zipBytes);
  const discovered = discoverPackIds(entries);

  let manifest: WorldPackManifest = {
    formatVersion: 1,
    name: "Imported World Pack",
    author: "Unknown",
    description: "",
    exportedAt: new Date().toISOString(),
    ...discovered,
  };

  const manifestBytes = entries.get("manifest.json");
  if (manifestBytes) {
    try {
      const parsed = JSON.parse(strFromU8(manifestBytes)) as Partial<WorldPackManifest>;
      manifest = {
        ...manifest,
        ...parsed,
        characters: discovered.characters,
        locations: discovered.locations,
        presets: discovered.presets,
        lorebooks: discovered.lorebooks,
      };
    } catch {
      // Keep inferred manifest
    }
  }

  const existing = await loadAllGameData(absRoot);
  const existingCharIds = new Set(existing.characters.map((c) => c.id));
  const existingLocIds = new Set(existing.locations.map((l) => l.id));
  const existingPresetIds = new Set(existing.presets.map((p) => p.id));
  const existingLoreIds = new Set(existing.lorebooks.map((b) => b.id));

  return {
    manifest,
    fileCount: entries.size,
    conflicts: {
      characters: discovered.characters.filter((id) => existingCharIds.has(id)),
      locations: discovered.locations.filter((id) => existingLocIds.has(id)),
      presets: discovered.presets.filter((id) => existingPresetIds.has(id)),
      lorebooks: discovered.lorebooks.filter((id) => existingLoreIds.has(id)),
    },
  };
}

function pickRenamedId(baseId: string, taken: Set<string>): string {
  let candidate = `${baseId}_imported`;
  let counter = 2;
  while (taken.has(candidate)) {
    candidate = `${baseId}_${counter++}`;
  }
  taken.add(candidate);
  return candidate;
}

async function writeSafeFile(
  absRoot: string,
  relPath: string,
  bytes: Uint8Array
): Promise<void> {
  const dest = resolve(absRoot, relPath);
  if (!dest.startsWith(absRoot + sep)) {
    throw new Error(`Unsafe write destination: "${relPath}"`);
  }
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}

export async function importWorldPack(
  zipBytes: Uint8Array,
  dataRoot: string,
  conflictMode: ConflictMode = "skip"
): Promise<ImportWorldPackResult> {
  const absRoot = resolve(dataRoot);
  const entries = parseUnzippedEntries(zipBytes);
  const discovered = discoverPackIds(entries);

  const existing = await loadAllGameData(absRoot);
  const existingCharIds = new Set(existing.characters.map((c) => c.id));
  const existingLocIds = new Set(existing.locations.map((l) => l.id));
  const existingPresetIds = new Set(existing.presets.map((p) => p.id));
  const existingLoreIds = new Set(existing.lorebooks.map((b) => b.id));

  const result: ImportWorldPackResult = {
    imported: { characters: [], locations: [], presets: [], lorebooks: [] },
    skipped: { characters: [], locations: [], presets: [], lorebooks: [] },
    renamed: {},
  };

  // Resolve target IDs per category
  const charTargetMap = new Map<string, string | null>();
  for (const id of discovered.characters) {
    if (existingCharIds.has(id)) {
      if (conflictMode === "skip") {
        charTargetMap.set(id, null);
        result.skipped.characters.push(id);
      } else if (conflictMode === "rename") {
        const nextId = pickRenamedId(id, existingCharIds);
        charTargetMap.set(id, nextId);
        result.renamed[`character:${id}`] = nextId;
        result.imported.characters.push(nextId);
      } else {
        charTargetMap.set(id, id);
        result.imported.characters.push(id);
      }
    } else {
      existingCharIds.add(id);
      charTargetMap.set(id, id);
      result.imported.characters.push(id);
    }
  }

  const locTargetMap = new Map<string, string | null>();
  for (const id of discovered.locations) {
    if (existingLocIds.has(id)) {
      if (conflictMode === "skip") {
        locTargetMap.set(id, null);
        result.skipped.locations.push(id);
      } else if (conflictMode === "rename") {
        const nextId = pickRenamedId(id, existingLocIds);
        locTargetMap.set(id, nextId);
        result.renamed[`location:${id}`] = nextId;
        result.imported.locations.push(nextId);
      } else {
        locTargetMap.set(id, id);
        result.imported.locations.push(id);
      }
    } else {
      existingLocIds.add(id);
      locTargetMap.set(id, id);
      result.imported.locations.push(id);
    }
  }

  const presetTargetMap = new Map<string, string | null>();
  for (const id of discovered.presets) {
    if (existingPresetIds.has(id)) {
      if (conflictMode === "skip") {
        presetTargetMap.set(id, null);
        result.skipped.presets.push(id);
      } else if (conflictMode === "rename") {
        const nextId = pickRenamedId(id, existingPresetIds);
        presetTargetMap.set(id, nextId);
        result.renamed[`preset:${id}`] = nextId;
        result.imported.presets.push(nextId);
      } else {
        presetTargetMap.set(id, id);
        result.imported.presets.push(id);
      }
    } else {
      existingPresetIds.add(id);
      presetTargetMap.set(id, id);
      result.imported.presets.push(id);
    }
  }

  const loreTargetMap = new Map<string, string | null>();
  for (const id of discovered.lorebooks) {
    if (existingLoreIds.has(id)) {
      if (conflictMode === "skip") {
        loreTargetMap.set(id, null);
        result.skipped.lorebooks.push(id);
      } else if (conflictMode === "rename") {
        const nextId = pickRenamedId(id, existingLoreIds);
        loreTargetMap.set(id, nextId);
        result.renamed[`lorebook:${id}`] = nextId;
        result.imported.lorebooks.push(nextId);
      } else {
        loreTargetMap.set(id, id);
        result.imported.lorebooks.push(id);
      }
    } else {
      existingLoreIds.add(id);
      loreTargetMap.set(id, id);
      result.imported.lorebooks.push(id);
    }
  }

  // Extract files cleanly into dataRoot
  for (const [entryPath, bytes] of entries.entries()) {
    const charMatch = /^characters\/([^/]+)\/(.+)$/.exec(entryPath);
    if (charMatch) {
      const origId = charMatch[1]!;
      const rest = charMatch[2]!;
      const targetId = charTargetMap.get(origId);
      if (!targetId) continue;

      let outBytes = bytes;
      if (rest === "character.json" && targetId !== origId) {
        try {
          const obj = JSON.parse(strFromU8(bytes)) as { id?: string; name?: string };
          obj.id = targetId;
          outBytes = strToU8(JSON.stringify(obj, null, 2));
        } catch {
          // keep original bytes
        }
      }
      await writeSafeFile(absRoot, `characters/${targetId}/${rest}`, outBytes);
      continue;
    }

    const locMatch = /^locations\/([^/]+)\/(.+)$/.exec(entryPath);
    if (locMatch) {
      const origId = locMatch[1]!;
      const rest = locMatch[2]!;
      const targetId = locTargetMap.get(origId);
      if (!targetId) continue;

      let outBytes = bytes;
      if (rest === "location.json" && targetId !== origId) {
        try {
          const obj = JSON.parse(strFromU8(bytes)) as { id?: string };
          obj.id = targetId;
          outBytes = strToU8(JSON.stringify(obj, null, 2));
        } catch {
          // keep original bytes
        }
      }
      await writeSafeFile(absRoot, `locations/${targetId}/${rest}`, outBytes);
      continue;
    }

    const presetMatch = /^presets\/([^/]+)\.json$/i.exec(entryPath);
    if (presetMatch) {
      const origId = presetMatch[1]!;
      const targetId = presetTargetMap.get(origId);
      if (!targetId) continue;

      let outBytes = bytes;
      if (targetId !== origId) {
        try {
          const obj = JSON.parse(strFromU8(bytes)) as { id?: string; name?: string };
          obj.id = targetId;
          if (obj.name) obj.name = `${obj.name} (Imported)`;
          outBytes = strToU8(JSON.stringify(obj, null, 2));
        } catch {
          // keep original bytes
        }
      }
      await writeSafeFile(absRoot, `presets/${targetId}.json`, outBytes);
      continue;
    }

    const loreMatch = /^lorebooks\/([^/]+)\.json$/i.exec(entryPath);
    if (loreMatch) {
      const origId = loreMatch[1]!;
      const targetId = loreTargetMap.get(origId);
      if (!targetId) continue;

      let outBytes = bytes;
      if (targetId !== origId) {
        try {
          const obj = JSON.parse(strFromU8(bytes)) as { id?: string; name?: string };
          obj.id = targetId;
          if (obj.name) obj.name = `${obj.name} (Imported)`;
          outBytes = strToU8(JSON.stringify(obj, null, 2));
        } catch {
          // keep original bytes
        }
      }
      await writeSafeFile(absRoot, `lorebooks/${targetId}.json`, outBytes);
    }
  }

  return result;
}
