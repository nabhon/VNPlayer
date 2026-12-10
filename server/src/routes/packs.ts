import { Hono } from "hono";
import {
  exportWorldPack,
  importWorldPack,
  inspectWorldPack,
  type ConflictMode,
  type ExportWorldPackOptions,
} from "../engine/worldPack.ts";

export function createPackRoutes(dataRoot: string) {
  const packs = new Hono();

  packs.post("/export", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as ExportWorldPackOptions;
    try {
      const { zipBytes, manifest } = await exportWorldPack(dataRoot, body);
      const slug =
        manifest.name
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "_")
          .replace(/^_+|_+$/g, "") || "vnplayer_world_pack";

      return new Response(Buffer.from(zipBytes), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${slug}.zip"`,
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Export failed" },
        500
      );
    }
  });

  packs.post("/inspect", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const preview = await inspectWorldPack(bytes, dataRoot);
      return c.json(preview);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Invalid zip file" },
        400
      );
    }
  });

  packs.post("/import", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    const rawMode = String(form?.get("conflictMode") ?? "skip");
    const conflictMode: ConflictMode =
      rawMode === "overwrite" || rawMode === "rename" ? rawMode : "skip";

    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing multipart "file" field' }, 400);
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await importWorldPack(bytes, dataRoot, conflictMode);
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Import failed" },
        400
      );
    }
  });

  return packs;
}
