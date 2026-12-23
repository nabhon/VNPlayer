import { Hono } from "hono";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatHistoryEntry, LorebookConfig } from "@vnplayer/shared";
import { loadLorebooks } from "../loaders/dataLoader.ts";
import {
  evaluateLorebooks,
  exportSillyTavernLorebook,
  formatTriggeredLoreDebug,
  importSillyTavernLorebook,
} from "../engine/lorebook.ts";

function sanitizeId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

export function createLorebookRoutes(dataRoot: string) {
  const routes = new Hono();

  async function saveLorebook(book: LorebookConfig): Promise<LorebookConfig> {
    const safeId = sanitizeId(book.id);
    if (!safeId) throw new Error("Invalid lorebook id");
    const clean: LorebookConfig = {
      ...book,
      id: safeId,
      name: book.name?.trim() || safeId,
      entries: Array.isArray(book.entries) ? book.entries : [],
    };
    const dir = join(dataRoot, "lorebooks");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, `${safeId}.json`),
      JSON.stringify(clean, null, 2),
      "utf-8"
    );
    return clean;
  }

  routes.get("/", async (c) => {
    const lorebooks = await loadLorebooks(dataRoot);
    return c.json({ lorebooks });
  });

  routes.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as LorebookConfig | null;
    if (!body?.id || !body?.name) {
      return c.json({ error: "Missing lorebook id or name" }, 400);
    }
    try {
      const lorebook = await saveLorebook(body);
      return c.json({ lorebook }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to save lorebook" },
        400
      );
    }
  });

  routes.put("/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as LorebookConfig | null;
    if (!body) return c.json({ error: "Invalid lorebook payload" }, 400);
    try {
      const lorebook = await saveLorebook({ ...body, id });
      return c.json({ lorebook });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update lorebook" },
        400
      );
    }
  });

  routes.delete("/:id", async (c) => {
    const safeId = sanitizeId(c.req.param("id"));
    if (!safeId) return c.json({ error: "Invalid lorebook id" }, 400);
    try {
      await unlink(join(dataRoot, "lorebooks", `${safeId}.json`));
      return c.json({ ok: true });
    } catch {
      return c.json({ error: `Lorebook "${safeId}" not found` }, 404);
    }
  });

  // Import SillyTavern World Info JSON (accepts JSON body or multipart file upload)
  routes.post("/import-st", async (c) => {
    try {
      const contentType = c.req.header("content-type") ?? "";
      let rawJson: unknown;
      let fallbackName = "Imported Lorebook";

      if (contentType.includes("multipart/form-data")) {
        const form = await c.req.formData();
        const file = form.get("file");
        if (!file || !(file instanceof File)) {
          return c.json({ error: 'Missing multipart "file" field' }, 400);
        }
        fallbackName = file.name.replace(/\.json$/i, "") || fallbackName;
        rawJson = JSON.parse(await file.text());
      } else {
        rawJson = await c.req.json();
      }

      const normalized = importSillyTavernLorebook(rawJson, fallbackName);
      const saved = await saveLorebook(normalized);
      return c.json({ lorebook: saved }, 201);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Failed to import SillyTavern lorebook",
        },
        400
      );
    }
  });

  // Live trigger tester for LorebookDrawer (tests either a draft book or all enabled books)
  routes.post("/test", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      message?: string;
      recentMessages?: string[];
      draftBook?: LorebookConfig;
      testAllEnabled?: boolean;
      locationName?: string;
      characterNames?: string[];
    } | null;

    const message = typeof body?.message === "string" ? body.message : "";
    const recentHistory: ChatHistoryEntry[] = Array.isArray(body?.recentMessages)
      ? body.recentMessages
          .filter((m): m is string => typeof m === "string" && Boolean(m.trim()))
          .map((rawText, idx) => ({
            id: idx + 1,
            characterId: "test",
            role: idx % 2 === 0 ? "user" : "assistant",
            rawText,
            day: 1,
            formattedTime: "12:00",
            locationId: "test",
          }))
      : [];

    const books = body?.testAllEnabled
      ? await loadLorebooks(dataRoot)
      : body?.draftBook
        ? [{ ...body.draftBook, enabled: true }]
        : await loadLorebooks(dataRoot);

    const triggered = evaluateLorebooks({
      lorebooks: books,
      playerMessage: message,
      history: recentHistory,
      locationName: body?.locationName ?? "",
      locationDescription: "",
      characterNames: Array.isArray(body?.characterNames) ? body.characterNames : [],
    });

    const debugItems = formatTriggeredLoreDebug(triggered);
    const totalEstimatedTokens = debugItems.reduce(
      (sum, item) => sum + item.estimatedTokens,
      0
    );

    return c.json({
      triggered: debugItems,
      totalEstimatedTokens,
    });
  });

  // Export as SillyTavern World Info JSON
  routes.get("/:id/export-st", async (c) => {
    const id = sanitizeId(c.req.param("id"));
    const books = await loadLorebooks(dataRoot);
    const found = books.find((b) => b.id === id);
    if (!found) {
      return c.json({ error: `Lorebook "${id}" not found` }, 404);
    }
    const stJson = exportSillyTavernLorebook(found);
    return new Response(JSON.stringify(stJson, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${found.id}_st_lorebook.json"`,
      },
    });
  });

  return routes;
}
