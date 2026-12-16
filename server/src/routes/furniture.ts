import { Hono } from "hono";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import type {
  FurnitureCatalogItem,
  FurnitureCatalogPart,
  Location3DMesh,
  Location3DProp,
  LocationConfig,
} from "@vnplayer/shared";

const SKIP_OBJ_RE =
  /(^shadow\d*$|[_\-]shadow\d*$|[_\-]light(_\d+)?$|[_\-]glow(_\d+)?$|[_\-]fx(_\d+)?$|^light\d*$|^plane\d*$)/i;

const SKIP_TEX_RE = /(^TX_Light|^TX_Shadow|^grid_|_mask$|_alpha$|LightLut|_floor_|_room_)/i;

const CATEGORY_RULES: Array<[string, RegExp]> = [
  ["bed", /(bed|bunk|hammock|cot|futon)/i],
  ["seating", /(chair|sofa|couch|stool|bench|throne|seat|ottoman|beanbag)/i],
  ["table", /(table|desk|counter|bar|barcounter|stand|nightstand|tea)/i],
  ["storage", /(cabinet|bookcase|bookshelf|shelf|rack|locker|closet|wardrobe|chest|box|crate|fridge|drawer)/i],
  ["carpet", /(carpet|rug|mat)/i],
  ["lighting", /(lamp|chandelier|lantern|neon|candle|spotlight)/i],
  ["plant", /(plant|tree|flower|bonsai|cactus|pot|bush)/i],
  ["tech", /(tv|monitor|computer|console|screen|terminal|arcade|speaker|radio|machine|server|device|instrument)/i],
  ["partition", /(partition|pillar|column|arch|screenwall|fence|rail|door|window|curtain|divider)/i],
  ["wall_decor", /(poster|painting|picture|clock|board|banner|sign|plaque|frame|flag|trophy|mirror|calendar|tapestry|wall)/i],
];

const ALLOWED_PREVIEW_EXTS = new Set([".obj", ".png", ".webp", ".jpg", ".jpeg"]);

function sanitizeId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

function inferCategory(name: string): string {
  for (const [cat, re] of CATEGORY_RULES) {
    if (re.test(name)) return cat;
  }
  return "misc";
}

function cleanDisplayName(fileOrId: string): string {
  const stem = basename(fileOrId, extname(fileOrId))
    .replace(/^_+/, "")
    .replace(/^furni_/i, "");
  return stem
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

function inferTheme(stem: string, fallback?: string): string | undefined {
  const m = /^_?furni_([^_]+)_/i.exec(stem);
  if (m?.[1]) return m[1];
  return fallback;
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function makePreviewUrl(rootId: string, relPath: string): string {
  return `/api/furniture/preview?rootId=${encodeURIComponent(rootId)}&relPath=${encodeURIComponent(relPath)}`;
}

function rootHash(absPath: string): string {
  return createHash("sha256").update(absPath.toLowerCase()).digest("hex").slice(0, 16);
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(targetPath);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + sep);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

async function dirExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function walkFiles(rootDir: string, maxFiles = 20000): Promise<string[]> {
  const results: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length > 0 && results.length < maxFiles) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        results.push(full);
        if (results.length >= maxFiles) break;
      }
    }
  }
  return results;
}

function pickBestTexture(
  objStem: string,
  textures: Array<{ stem: string; rel: string }>
): { stem: string; rel: string } | undefined {
  if (textures.length === 0) return undefined;
  const theme = inferTheme(objStem)?.toLowerCase();
  if (theme) {
    const themeMatch = textures.find(
      (t) =>
        t.stem.toLowerCase().includes(theme) &&
        !t.stem.toLowerCase().startsWith("detail_")
    );
    if (themeMatch) return themeMatch;
    const anyTheme = textures.find((t) => t.stem.toLowerCase().includes(theme));
    if (anyTheme) return anyTheme;
  }
  const nonDetail = textures.find((t) => !t.stem.toLowerCase().startsWith("detail_"));
  return nonDetail ?? textures[0];
}

interface RawCatalogProp {
  id?: string;
  theme?: string;
  category?: string;
  objPath?: string;
  textures?: string[];
  defaultScale?: number;
}

interface RawCatalogFile {
  sourceRoot?: string;
  defaultScale?: number;
  props?: RawCatalogProp[];
}

async function scanDirectoryForFurniture(
  rootDir: string,
  source: "builtin" | "folder",
  sourceLabel: string,
  rootId: string | undefined,
  urlBuilder: (relPath: string) => string
): Promise<FurnitureCatalogItem[]> {
  const items: FurnitureCatalogItem[] = [];

  // Mode 1: Check for furniture_catalog.json inside rootDir
  const catalogPath = join(rootDir, "furniture_catalog.json");
  if (await fileExists(catalogPath)) {
    try {
      const parsed = JSON.parse(await readFile(catalogPath, "utf-8")) as RawCatalogFile;
      if (Array.isArray(parsed.props) && parsed.props.length > 0) {
        for (const p of parsed.props) {
          if (!p.objPath || !Array.isArray(p.textures) || p.textures.length === 0) continue;
          const objRel = p.objPath.replace(/^\/+/, "");
          const texRel = p.textures[0]!.replace(/^\/+/, "");
          const stem = basename(objRel, extname(objRel));
          const avail = p.textures.map((t) => {
            const rel = t.replace(/^\/+/, "");
            return { label: basename(rel), url: urlBuilder(rel), relPath: rel };
          });
          items.push({
            key: `${source}:${rootId ?? sourceLabel}:${objRel}`,
            name: cleanDisplayName(p.id || stem),
            category: p.category || inferCategory(stem),
            theme: p.theme || inferTheme(stem),
            source,
            sourceLabel,
            ...(rootId ? { rootId } : {}),
            defaultScale: 0.34,
            objUrl: urlBuilder(objRel),
            textureUrl: urlBuilder(texRel),
            objRelPath: objRel,
            textureRelPath: texRel,
            availableTextures: avail.length > 1 ? avail : undefined,
          });
        }
        return items;
      }
    } catch {
      // fall through to raw directory scan
    }
  }

  // Mode 2: Raw .obj + .png/.webp scan grouped by folder
  const files = await walkFiles(rootDir);
  const byDir = new Map<
    string,
    {
      objs: Array<{ full: string; rel: string; stem: string }>;
      texs: Array<{ full: string; rel: string; stem: string }>;
    }
  >();

  const allTexs: Array<{ full: string; rel: string; stem: string }> = [];

  for (const full of files) {
    const ext = extname(full).toLowerCase();
    const stem = basename(full, ext);
    const dir = dirname(full);
    const rel = toPosix(relative(rootDir, full));
    if (!byDir.has(dir)) byDir.set(dir, { objs: [], texs: [] });
    const bucket = byDir.get(dir)!;
    if (ext === ".obj") {
      if (!SKIP_OBJ_RE.test(stem)) {
        bucket.objs.push({ full, rel, stem });
      }
    } else if (ext === ".png" || ext === ".webp" || ext === ".jpg" || ext === ".jpeg") {
      if (!SKIP_TEX_RE.test(stem)) {
        const entry = { full, rel, stem };
        bucket.texs.push(entry);
        allTexs.push(entry);
      }
    }
  }

  for (const [dir, bucket] of byDir.entries()) {
    if (bucket.objs.length === 0) continue;
    const folderName = basename(dir);
    // Prefer textures in the same folder; fallback to parent or global textures
    const localTexs = bucket.texs.length > 0 ? bucket.texs : allTexs;
    if (localTexs.length === 0) continue;

    for (const obj of bucket.objs.sort((a, b) => a.stem.localeCompare(b.stem))) {
      const bestTex = pickBestTexture(obj.stem, localTexs);
      if (!bestTex) continue;

      const availableTextures = localTexs.slice(0, 40).map((t) => ({
        label: basename(t.rel),
        url: urlBuilder(t.rel),
        relPath: t.rel,
      }));

      items.push({
        key: `${source}:${rootId ?? sourceLabel}:${obj.rel}`,
        name: cleanDisplayName(obj.stem),
        category: inferCategory(obj.stem),
        theme: inferTheme(obj.stem, folderName),
        source,
        sourceLabel,
        ...(rootId ? { rootId } : {}),
        defaultScale: 0.34,
        objUrl: urlBuilder(obj.rel),
        textureUrl: urlBuilder(bestTex.rel),
        objRelPath: obj.rel,
        textureRelPath: bestTex.rel,
        availableTextures: availableTextures.length > 1 ? availableTextures : undefined,
      });
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return items;
}

export function createFurnitureRoutes(dataRoot: string) {
  const routes = new Hono();
  const registeredRoots = new Map<string, string>();

  // 1. Always-loaded Built-in Furniture Library (existing locations + optional data/furniture/)
  routes.get("/furniture/library", async (c) => {
    const items: FurnitureCatalogItem[] = [];
    const seenKeys = new Set<string>();

    const locationsRoot = join(dataRoot, "locations");
    if (await dirExists(locationsRoot)) {
      const locDirs = await readdir(locationsRoot, { withFileTypes: true }).catch(() => []);
      for (const entry of locDirs) {
        if (!entry.isDirectory()) continue;
        const locId = entry.name;
        const locJsonPath = join(locationsRoot, locId, "location.json");
        try {
          const loc = JSON.parse(await readFile(locJsonPath, "utf-8")) as LocationConfig;
          const props = loc.scene3d?.props ?? [];
          for (const prop of props) {
            const objFile = basename(prop.objUrl);
            const texFile = basename(prop.textureUrl);
            const partsSig = (prop.parts ?? [])
              .map((p) => `${basename(p.objUrl)}:${basename(p.textureUrl)}`)
              .join("+");
            const dedupeKey = `${objFile}|${texFile}|${partsSig}`;
            if (seenKeys.has(dedupeKey)) continue;
            seenKeys.add(dedupeKey);

            const stem = basename(objFile, extname(objFile));
            const parts: FurnitureCatalogPart[] | undefined = prop.parts?.map((p) => ({
              objUrl: p.objUrl,
              textureUrl: p.textureUrl,
              ...(p.matrix ? { matrix: p.matrix } : {}),
              ...(p.cutout ? { cutout: p.cutout } : {}),
            }));

            items.push({
              key: `builtin:${locId}:${dedupeKey}`,
              name: cleanDisplayName(stem),
              category: inferCategory(stem),
              theme: inferTheme(stem, locId),
              source: "builtin",
              sourceLabel: loc.name || locId,
              defaultScale: prop.scale > 0 ? prop.scale : 0.34,
              objUrl: prop.objUrl,
              textureUrl: prop.textureUrl,
              ...(prop.matrix ? { matrix: prop.matrix } : {}),
              ...(prop.cutout ? { cutout: prop.cutout } : {}),
              ...(parts && parts.length > 0 ? { parts } : {}),
            });
          }
        } catch {
          // skip locations without valid location.json
        }
      }
    }

    // Also scan optional project-local data/furniture/ directory
    const projectFurnitureDir = join(dataRoot, "furniture");
    if (await dirExists(projectFurnitureDir)) {
      const extra = await scanDirectoryForFurniture(
        projectFurnitureDir,
        "builtin",
        "data/furniture",
        undefined,
        (rel) => `/assets/furniture/${rel.split("/").map(encodeURIComponent).join("/")}`
      );
      for (const item of extra) {
        const dedupeKey = `${basename(item.objUrl)}|${basename(item.textureUrl)}|`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          items.push(item);
        }
      }
    }

    items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    return c.json({ items });
  });

  // 2. Native OS Folder Picker (Windows PowerShell FolderBrowserDialog)
  routes.post("/furniture/pick-folder", async (c) => {
    if (process.platform !== "win32") {
      return c.json(
        { error: "Native folder picker is only supported on Windows. Please enter a folder path manually." },
        501
      );
    }

    const body = (await c.req.json().catch(() => null)) as { initialPath?: string } | null;
    const initialPath =
      typeof body?.initialPath === "string" && body.initialPath.trim()
        ? body.initialPath.trim()
        : "";

    const script = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "$owner = New-Object System.Windows.Forms.Form",
      "$owner.TopMost = $true",
      "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
      "$dialog.Description = 'Select Furniture Folder (.obj + textures or furniture_catalog.json)'",
      "$dialog.ShowNewFolderButton = $false",
      initialPath
        ? `$init = '${initialPath.replace(/'/g, "''")}'; if (Test-Path $init) { $dialog.SelectedPath = $init }`
        : "",
      "$result = $dialog.ShowDialog($owner)",
      "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }",
      "$owner.Dispose()",
    ]
      .filter(Boolean)
      .join("; ");

    try {
      const proc = Bun.spawn(["powershell", "-NoProfile", "-STA", "-Command", script], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      const selected = stdout.trim();
      if (!selected) {
        return c.json({ path: null, cancelled: true });
      }
      return c.json({ path: selected, cancelled: false });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to open folder picker" },
        500
      );
    }
  });

  // 3. Scan a user-selected external folder
  routes.post("/furniture/scan", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { folderPath?: string } | null;
    const rawPath = body?.folderPath?.trim();
    if (!rawPath) {
      return c.json({ error: "Missing folderPath" }, 400);
    }

    const resolvedDir = resolve(rawPath);
    if (!(await dirExists(resolvedDir))) {
      return c.json({
        exists: false,
        folderPath: resolvedDir,
        items: [],
      });
    }

    const rootId = rootHash(resolvedDir);
    registeredRoots.set(rootId, resolvedDir);

    const items = await scanDirectoryForFurniture(
      resolvedDir,
      "folder",
      basename(resolvedDir) || resolvedDir,
      rootId,
      (rel) => makePreviewUrl(rootId, rel)
    );

    return c.json({
      exists: true,
      rootId,
      folderPath: resolvedDir,
      items,
    });
  });

  // 4. Stream preview assets from a registered scanned folder
  routes.get("/furniture/preview", async (c) => {
    const rootId = c.req.query("rootId");
    const relPath = c.req.query("relPath");
    if (!rootId || !relPath) return c.text("Missing rootId or relPath", 400);

    const rootDir = registeredRoots.get(rootId);
    if (!rootDir) return c.text("Folder root not registered", 404);

    const fullPath = resolve(rootDir, relPath);
    if (!isInsideDir(rootDir, fullPath)) {
      return c.text("Forbidden", 403);
    }

    const ext = extname(fullPath).toLowerCase();
    if (!ALLOWED_PREVIEW_EXTS.has(ext)) {
      return c.text("Unsupported file type", 403);
    }

    const file = Bun.file(fullPath);
    if (!(await file.exists())) {
      return c.text("File not found", 404);
    }

    const headers = new Headers();
    if (ext === ".obj") headers.set("Content-Type", "text/plain; charset=utf-8");
    else if (ext === ".png") headers.set("Content-Type", "image/png");
    else if (ext === ".webp") headers.set("Content-Type", "image/webp");
    else headers.set("Content-Type", "image/jpeg");
    headers.set("Cache-Control", "no-cache");

    return new Response(file, { status: 200, headers });
  });

  // 5. Import a catalog item into a location's props/ folder
  routes.post("/locations/:id/props/import", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid location id" }, 400);

    const body = (await c.req.json().catch(() => null)) as {
      item?: FurnitureCatalogItem;
      textureOverrideUrl?: string;
      textureOverrideRelPath?: string;
      existingIds?: string[];
      x?: number;
      z?: number;
    } | null;

    const item = body?.item;
    if (!item || !item.objUrl || !item.textureUrl) {
      return c.json({ error: "Invalid furniture item payload" }, 400);
    }

    const propsDir = join(dataRoot, "locations", safeId, "props");
    await mkdir(propsDir, { recursive: true });

    const resolveSourceFile = (url: string, relPath?: string): string => {
      if (item.source === "folder") {
        if (!item.rootId || !relPath) {
          throw new Error("Missing external folder rootId or relative path");
        }
        const rootDir = registeredRoots.get(item.rootId);
        if (!rootDir) {
          throw new Error("External folder session expired — please scan the folder again");
        }
        const full = resolve(rootDir, relPath);
        if (!isInsideDir(rootDir, full)) {
          throw new Error("Forbidden path outside scanned folder");
        }
        return full;
      }

      // Built-in asset under /assets/...
      if (!url.startsWith("/assets/")) {
        throw new Error(`Unsupported asset URL: ${url}`);
      }
      const rel = decodeURIComponent(url.replace(/^\/assets\//, ""));
      const full = resolve(dataRoot, rel);
      if (!isInsideDir(dataRoot, full)) {
        throw new Error("Forbidden path outside data root");
      }
      return full;
    };

    const copyAsset = async (url: string, relPath?: string): Promise<string> => {
      const srcPath = resolveSourceFile(url, relPath);
      if (!(await fileExists(srcPath))) {
        throw new Error(`Source file not found: ${basename(srcPath)}`);
      }
      const filename = basename(srcPath);
      const destPath = join(propsDir, filename);
      if (resolve(srcPath) !== resolve(destPath)) {
        await copyFile(srcPath, destPath);
      }
      return `/assets/locations/${encodeURIComponent(safeId)}/props/${encodeURIComponent(filename)}`;
    };

    try {
      const mainObjUrl = await copyAsset(item.objUrl, item.objRelPath);
      const mainTexUrl = await copyAsset(
        body.textureOverrideUrl || item.textureUrl,
        body.textureOverrideRelPath || item.textureRelPath
      );

      let importedParts: Location3DMesh[] | undefined;
      if (Array.isArray(item.parts) && item.parts.length > 0) {
        importedParts = [];
        for (const part of item.parts) {
          const pObj = await copyAsset(part.objUrl, part.objRelPath);
          const pTex = await copyAsset(part.textureUrl, part.textureRelPath);
          importedParts.push({
            objUrl: pObj,
            textureUrl: pTex,
            ...(part.matrix ? { matrix: part.matrix } : {}),
            ...(part.cutout ? { cutout: part.cutout } : {}),
          });
        }
      }

      const taken = new Set<string>(body.existingIds ?? []);
      const baseSlug =
        item.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 24) || "prop";
      let idx = 1;
      let propId = `${baseSlug}_${idx}`;
      while (taken.has(propId)) {
        idx++;
        propId = `${baseSlug}_${idx}`;
      }

      const prop: Location3DProp = {
        id: propId,
        objUrl: mainObjUrl,
        textureUrl: mainTexUrl,
        ...(item.matrix ? { matrix: item.matrix } : {}),
        ...(item.cutout ? { cutout: item.cutout } : {}),
        ...(importedParts && importedParts.length > 0 ? { parts: importedParts } : {}),
        x: typeof body.x === "number" && Number.isFinite(body.x) ? body.x : 0,
        z: typeof body.z === "number" && Number.isFinite(body.z) ? body.z : 0,
        scale: item.defaultScale > 0 ? item.defaultScale : 0.34,
        rotY: 0,
      };

      return c.json({ prop });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to import furniture" },
        400
      );
    }
  });

  return routes;
}
