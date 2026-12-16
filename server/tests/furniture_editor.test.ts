import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type { FurnitureCatalogItem, LocationConfig } from "@vnplayer/shared";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function setupFixture() {
  const dataRoot = await makeTempDir("vnplayer-furni-data-");
  const locDir = join(dataRoot, "locations", "bar");
  const propsDir = join(locDir, "props");
  await mkdir(propsDir, { recursive: true });
  await mkdir(join(dataRoot, "characters"), { recursive: true });

  await writeFile(join(propsDir, "furni_artdeco_barstool_01.obj"), "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  await writeFile(join(propsDir, "TX_artdeco_furni_01.png"), "fake-png-bytes");

  const barConfig: LocationConfig = {
    id: "bar",
    name: "Operator Bar",
    description: "Test bar",
    background: "bar.png",
    slots: [],
    scene3d: {
      style: "indoor",
      props: [
        {
          id: "stool_1",
          objUrl: "/assets/locations/bar/props/furni_artdeco_barstool_01.obj",
          textureUrl: "/assets/locations/bar/props/TX_artdeco_furni_01.png",
          x: 1,
          z: -2,
          scale: 0.34,
          rotY: 0,
        },
      ],
      waypoints: [{ id: "wp_1", x: 0, z: 0 }],
    },
  };
  await writeFile(join(locDir, "location.json"), JSON.stringify(barConfig, null, 2));

  // Optional project-local data/furniture/
  const extraFurniDir = join(dataRoot, "furniture", "extra_theme");
  await mkdir(extraFurniDir, { recursive: true });
  await writeFile(join(extraFurniDir, "furni_extra_lamp_01.obj"), "v 0 0 0\nv 0 1 0\nv 1 1 0\nf 1 2 3\n");
  await writeFile(join(extraFurniDir, "TX_extra_furni_01.png"), "fake-lamp-png");

  const app = createApp({ dataRoot, dbPath: ":memory:" });
  return { app, dataRoot, barConfig };
}

describe("3D Furniture Editor APIs", () => {
  test("PUT /api/locations/:id preserves existing scene3d when omitted", async () => {
    const { app, dataRoot } = await setupFixture();
    const res = await app.request("/api/locations/bar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "bar",
        name: "Operator Bar Renamed",
        description: "Updated desc",
        background: "bar.png",
        slots: [],
      }),
    });
    expect(res.status).toBe(200);
    const saved = JSON.parse(
      await readFile(join(dataRoot, "locations", "bar", "location.json"), "utf-8")
    ) as LocationConfig;
    expect(saved.name).toBe("Operator Bar Renamed");
    expect(saved.scene3d?.props?.length).toBe(1);
    expect(saved.scene3d?.props?.[0]?.id).toBe("stool_1");
  });

  test("PUT /api/locations/:id/scene3d persists updated transforms", async () => {
    const { app, dataRoot } = await setupFixture();
    const res = await app.request("/api/locations/bar/scene3d", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scene3d: {
          style: "indoor",
          props: [
            {
              id: "stool_1",
              objUrl: "/assets/locations/bar/props/furni_artdeco_barstool_01.obj",
              textureUrl: "/assets/locations/bar/props/TX_artdeco_furni_01.png",
              x: 2.5,
              y: 0.2,
              z: -1.25,
              scale: 0.5,
              rotY: 1.5708,
            },
          ],
        },
      }),
    });
    expect(res.status).toBe(200);
    const saved = JSON.parse(
      await readFile(join(dataRoot, "locations", "bar", "location.json"), "utf-8")
    ) as LocationConfig;
    const prop = saved.scene3d?.props?.[0];
    expect(prop?.x).toBe(2.5);
    expect(prop?.y).toBe(0.2);
    expect(prop?.z).toBe(-1.25);
    expect(prop?.scale).toBe(0.5);
    expect(prop?.rotY).toBe(1.5708);
  });

  test("GET /api/furniture/library always loads existing locations and data/furniture", async () => {
    const { app } = await setupFixture();
    const res = await app.request("/api/furniture/library");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: FurnitureCatalogItem[] };
    expect(body.items.length).toBe(2);
    expect(body.items.some((i) => i.objUrl.includes("furni_artdeco_barstool_01.obj"))).toBe(true);
    expect(body.items.some((i) => i.objUrl.includes("furni_extra_lamp_01.obj"))).toBe(true);
  });

  test("External folder scan, preview security, and prop import work end-to-end", async () => {
    const { app, dataRoot } = await setupFixture();

    // Missing folder returns exists: false gracefully
    const missingRes = await app.request("/api/furniture/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: join(dataRoot, "does_not_exist_12345") }),
    });
    expect(missingRes.status).toBe(200);
    const missingBody = (await missingRes.json()) as { exists: boolean; items: unknown[] };
    expect(missingBody.exists).toBe(false);
    expect(missingBody.items).toEqual([]);

    // Synthetic external furniture folder
    const extDir = await makeTempDir("vnplayer-ext-furni-");
    const themeDir = join(extDir, "furni_cafe");
    await mkdir(themeDir, { recursive: true });
    await writeFile(join(themeDir, "furni_cafe_table_01.obj"), "v 0 0 0\nv 2 0 0\nv 0 2 0\nf 1 2 3\n");
    await writeFile(join(themeDir, "TX_cafe_furni_01.png"), "cafe-tex-bytes");
    await writeFile(join(themeDir, "shadow.obj"), "v 0 0 0\n"); // should be skipped

    const scanRes = await app.request("/api/furniture/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: extDir }),
    });
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as {
      exists: boolean;
      rootId: string;
      items: FurnitureCatalogItem[];
    };
    expect(scanBody.exists).toBe(true);
    expect(scanBody.items.length).toBe(1);
    const tableItem = scanBody.items[0]!;
    expect(tableItem.category).toBe("table");

    // Preview valid file
    const previewOk = await app.request(tableItem.objUrl);
    expect(previewOk.status).toBe(200);
    expect(await previewOk.text()).toContain("v 2 0 0");

    // Path traversal rejected
    const previewBad = await app.request(
      `/api/furniture/preview?rootId=${encodeURIComponent(scanBody.rootId)}&relPath=${encodeURIComponent("../secret.txt")}`
    );
    expect(previewBad.status).toBe(403);

    // Import into bar location
    const importRes = await app.request("/api/locations/bar/props/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        item: tableItem,
        existingIds: ["stool_1"],
        x: 0.5,
        z: 1.5,
      }),
    });
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as { prop: { id: string; objUrl: string; textureUrl: string } };
    expect(importBody.prop.objUrl).toBe("/assets/locations/bar/props/furni_cafe_table_01.obj");
    expect(importBody.prop.textureUrl).toBe("/assets/locations/bar/props/TX_cafe_furni_01.png");

    // Verify files were actually copied into data/locations/bar/props/
    const copiedObj = await readFile(
      join(dataRoot, "locations", "bar", "props", "furni_cafe_table_01.obj"),
      "utf-8"
    );
    expect(copiedObj).toContain("v 2 0 0");
  });
});
