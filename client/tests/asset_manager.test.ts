import { expect, test } from "bun:test";
import { AssetManager, spriteUrls } from "../src/services/assetManager.ts";

function fixture() {
  const started: string[] = [];
  const decodes: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const manager = new AssetManager(8, 1, () => ({
    naturalWidth: 1, naturalHeight: 1,
    set src(url: string) { started.push(url); },
    decode() {
      const deferred = Promise.withResolvers<void>();
      decodes.push(deferred);
      return deferred.promise;
    },
  } as HTMLImageElement));
  return { manager, started, decodes };
}

test("join pending decodes, promote visible work and retry failures", async () => {
  const { manager, started, decodes } = fixture();
  const a = manager.load("a");
  const b = manager.load("b", "idle");
  const c = manager.load("c", "idle");
  expect(manager.load("c")).toBe(c);
  expect(started).toEqual(["a"]);
  decodes[0].resolve();
  await a;
  expect(started).toEqual(["a", "c"]);
  decodes[1].reject(new Error("bad image"));
  expect(await c).toBeNull();
  decodes[2].resolve();
  await b;
  const retry = manager.load("c");
  decodes[3].resolve();
  expect(await retry).toBeTruthy();
  expect(manager.snapshot().failures).toBe(1);
});

test("LRU retains recent images within the decoded byte budget", async () => {
  const { manager, started, decodes } = fixture();
  for (const url of ["a", "b", "a", "c", "a", "b"]) {
    const pending = manager.load(url);
    decodes.at(-1)!.resolve();
    await pending;
  }
  expect(started).toEqual(["a", "b", "c", "b"]);
  expect(manager.snapshot()).toMatchObject({ bytes: 8, evictions: 2, hits: 2 });
});

test("invalidating assets discards queued and in-flight results", async () => {
  const { manager, decodes } = fixture();
  const old = manager.load("a");
  const queued = manager.load("b");
  manager.clear();
  const fresh = manager.load("a");
  decodes[0].resolve();
  expect(await old).toBeNull();
  expect(await queued).toBeNull();
  decodes[1].resolve();
  expect(await fresh).toBeTruthy();
  expect(manager.snapshot().bytes).toBe(4);
});

test("preloads use the same fallback keys and versions as visible sprites", () => {
  const sprite = spriteUrls((url) => url + "?v=2", {
    characterId: "test npc", availableBases: [], availableFaces: ["neutral"], face: "cry",
  });
  expect(sprite.bodyUrl).toBe("");
  expect(sprite.faceUrl).toBe("/assets/characters/test%20npc/sprites/face/neutral.webp?v=2");
});
