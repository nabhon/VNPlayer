import { describe, expect, test } from "bun:test";
import {
  BASE_KEYS,
  FACE_KEYS,
  resolveBaseSprite,
  resolveFaceSprite,
} from "@vnplayer/shared";
import { loadAllGameData } from "../src/loaders/dataLoader.ts";
import { createApp } from "../src/app.ts";
import { legacyWorld } from "./legacyWorld.ts";

const DATA_ROOT = await legacyWorld();

describe("Milestone 1: Universal Sprite Resolver", () => {
  test("returns requested face when available", () => {
    const available = ["neutral", "happy", "blush"];
    expect(resolveFaceSprite(available, "happy")).toBe("happy");
    expect(resolveFaceSprite(available, "blush")).toBe("blush");
  });

  test("falls back to neutral when face is missing or invalid", () => {
    const available = ["neutral", "happy"];
    expect(resolveFaceSprite(available, "cry")).toBe("neutral");
    expect(resolveFaceSprite(available, "unknown_face")).toBe("neutral");
    expect(resolveFaceSprite(available, null)).toBe("neutral");
  });

  test("returns requested base when available, otherwise falls back to default", () => {
    const available = ["default", "alternate"];
    expect(resolveBaseSprite(available, "alternate")).toBe("alternate");
    expect(resolveBaseSprite(available, "off")).toBe("default");
    expect(resolveBaseSprite(available, "invalid")).toBe("default");
  });

  test("exports constant BASE_KEYS and FACE_KEYS", () => {
    expect(BASE_KEYS).toEqual(["default", "alternate", "off"]);
    expect(FACE_KEYS).toEqual([
      "neutral",
      "happy",
      "blush",
      "surprise",
      "annoy",
      "mad",
      "cry",
    ]);
  });
});

describe("Milestone 1: Data Loader", () => {
  test("loads starter character, locations, presets, and discovered WebP sprites", async () => {
    const data = await loadAllGameData(DATA_ROOT);

    expect(data.characters.length).toBeGreaterThanOrEqual(1);
    const hana = data.characters.find(
      (c) => c.id === "hana" && c.availableBases.length > 0
    );
    expect(hana).toBeDefined();
    expect(hana!.attributes.gender).toBe("Female");
    expect(hana!.attributes.species).toBe("Human");
    expect(hana!.availableBases).toContain("default");
    expect(hana!.availableBases).toContain("alternate");
    expect(hana!.availableFaces).toContain("neutral");
    expect(hana!.availableFaces).toContain("happy");
    expect(hana!.availableFaces).not.toContain("cry");

    const locIds = data.locations.map((l) => l.id);
    expect(locIds).toContain("cafe");
    expect(locIds).toContain("classroom");
    expect(data.presets.some((p) => p.id === "default_vn")).toBe(true);
  });
});

describe("Milestone 1: Server API & Static WebP Assets", () => {
  const app = createApp({ dataRoot: DATA_ROOT });

  test("GET /api/health returns ok and Bun runtime info", async () => {
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; runtime: string };
    expect(body.ok).toBe(true);
    expect(body.runtime).toBe("bun");
  });

  test("GET /api/characters and /api/locations return starter data", async () => {
    const charRes = await app.request("/api/characters");
    expect(charRes.status).toBe(200);
    const { characters } = (await charRes.json()) as { characters: Array<{ id: string }> };
    expect(characters.some((c) => c.id === "hana")).toBe(true);

    const locRes = await app.request("/api/locations");
    expect(locRes.status).toBe(200);
    const { locations } = (await locRes.json()) as { locations: Array<{ id: string }> };
    expect(locations.length).toBeGreaterThanOrEqual(2);
  });

  test("GET /assets/* serves WebP files with image/webp header", async () => {
    const res = await app.request(
      "/assets/characters/hana/sprites/base/default.webp"
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    const bytes = await res.arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(100);
  });

  test("GET /assets/* returns 404 for missing asset", async () => {
    const res = await app.request(
      "/assets/characters/hana/sprites/face/cry.webp"
    );
    expect(res.status).toBe(404);
  });
});
