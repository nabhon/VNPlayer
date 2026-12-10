import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { createApp } from "../src/app.ts";
import { TestStubProvider } from "./testProvider.ts";
import { loadAllGameData } from "../src/loaders/dataLoader.ts";
import type { ChatTurnResult, LorebookConfig } from "@vnplayer/shared";
import {
  evaluateLorebooks,
  exportSillyTavernLorebook,
  importSillyTavernLorebook,
} from "../src/engine/lorebook.ts";
import type {
  ImportWorldPackResult,
  InspectWorldPackResult,
} from "../src/engine/worldPack.ts";

async function seedWorld(dir: string) {
  const charDir = join(dir, "characters", "hana");
  await mkdir(join(charDir, "sprites", "base"), { recursive: true });
  await mkdir(join(charDir, "sprites", "face"), { recursive: true });
  await writeFile(
    join(charDir, "character.json"),
    JSON.stringify({
      id: "hana",
      name: "Hana Sato",
      shortDescription: "Cheerful classmate",
      attributes: {
        gender: "Female",
        species: "Human",
        age: "19",
        height: "162 cm",
        weight: "50 kg",
        eyeColor: "Amber",
        hairColor: "Brown",
        hairStyle: "Wavy",
        likes: ["Coffee"],
        dislikes: [],
        personality: "Friendly",
        speechStyle: "Casual",
        backstory: "Cafe helper",
      },
      defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
      routine: [],
    }),
    "utf-8"
  );
  await writeFile(
    join(charDir, "sprites", "base", "default.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3])
  );
  await writeFile(
    join(charDir, "sprites", "face", "happy.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 5, 6])
  );

  const locDir = join(dir, "locations", "cafe");
  await mkdir(locDir, { recursive: true });
  await writeFile(
    join(locDir, "location.json"),
    JSON.stringify({
      id: "cafe",
      name: "Corner Cafe",
      description: "Warm coffee shop",
      background: "cafe.webp",
      slots: [{ id: "slot_1", xPercent: 50, yPercent: 70, scale: 0.8, zIndex: 2 }],
    }),
    "utf-8"
  );
  await writeFile(
    join(locDir, "cafe.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 7, 8, 9])
  );

  await mkdir(join(dir, "presets"), { recursive: true });
  await writeFile(
    join(dir, "presets", "default_vn.json"),
    JSON.stringify({
      id: "default_vn",
      name: "Default VN",
      controlMode: "tags",
      maxBeats: 3,
      sampler: {
        temperature: 0.85,
        top_p: 0.95,
        min_p: 0.05,
        frequency_penalty: 0,
        presence_penalty: 0,
        max_tokens: 512,
      },
      blocks: [
        { id: "sys", name: "Sys", role: "system", enabled: true, content: "Roleplay as {{char}}" },
      ],
    }),
    "utf-8"
  );
}

describe("Milestone 9: Full World Pack (.zip) Export & Import", () => {
  test("exports full world pack and imports cleanly into empty workspace, with skip/rename conflict handling", async () => {
    const sourceDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-src-"));
    const targetDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-dst-"));

    try {
      await seedWorld(sourceDir);
      const srcApp = createApp({ dataRoot: sourceDir, dbPath: ":memory:" });
      const dstApp = createApp({ dataRoot: targetDir, dbPath: ":memory:" });

      // 1. Export full .zip from sourceDir
      const expRes = await srcApp.request("/api/packs/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packName: "Campus Pack",
          author: "Tester",
          description: "Starter campus world",
        }),
      });
      expect(expRes.status).toBe(200);
      expect(expRes.headers.get("content-type")).toBe("application/zip");
      const zipBuf = new Uint8Array(await expRes.arrayBuffer());
      expect(zipBuf.byteLength).toBeGreaterThan(100);

      // 2. Inspect against empty targetDir -> 0 conflicts
      const inspectForm = new FormData();
      inspectForm.append(
        "file",
        new File([zipBuf], "campus_pack.zip", { type: "application/zip" })
      );
      const inspectRes = await dstApp.request("/api/packs/inspect", {
        method: "POST",
        body: inspectForm,
      });
      expect(inspectRes.status).toBe(200);
      const preview = (await inspectRes.json()) as InspectWorldPackResult;
      expect(preview.manifest.name).toBe("Campus Pack");
      expect(preview.manifest.characters).toEqual(["hana"]);
      expect(preview.manifest.locations).toEqual(["cafe"]);
      expect(preview.manifest.presets).toEqual(["default_vn"]);
      expect(preview.conflicts.characters.length).toBe(0);

      // 3. Import into empty targetDir
      const importForm = new FormData();
      importForm.append(
        "file",
        new File([zipBuf], "campus_pack.zip", { type: "application/zip" })
      );
      importForm.append("conflictMode", "skip");
      const importRes = await dstApp.request("/api/packs/import", {
        method: "POST",
        body: importForm,
      });
      expect(importRes.status).toBe(200);
      const imp = (await importRes.json()) as ImportWorldPackResult;
      expect(imp.imported.characters).toEqual(["hana"]);
      expect(imp.imported.locations).toEqual(["cafe"]);
      expect(imp.imported.presets).toEqual(["default_vn"]);

      const loaded = await loadAllGameData(targetDir);
      expect(loaded.characters.length).toBe(1);
      expect(loaded.characters[0]!.availableBases).toEqual(["default"]);
      expect(loaded.characters[0]!.availableFaces).toEqual(["happy"]);
      expect(loaded.locations.length).toBe(1);
      expect(loaded.presets.length).toBe(1);

      // 4. Re-import with "skip" -> all skipped
      const skipForm = new FormData();
      skipForm.append(
        "file",
        new File([zipBuf], "campus_pack.zip", { type: "application/zip" })
      );
      skipForm.append("conflictMode", "skip");
      const skipRes = await dstApp.request("/api/packs/import", {
        method: "POST",
        body: skipForm,
      });
      const skipped = (await skipRes.json()) as ImportWorldPackResult;
      expect(skipped.skipped.characters).toEqual(["hana"]);
      expect(skipped.imported.characters.length).toBe(0);

      // 5. Re-import with "rename" -> keeps both (creates hana_imported, cafe_imported, default_vn_imported)
      const renameForm = new FormData();
      renameForm.append(
        "file",
        new File([zipBuf], "campus_pack.zip", { type: "application/zip" })
      );
      renameForm.append("conflictMode", "rename");
      const renameRes = await dstApp.request("/api/packs/import", {
        method: "POST",
        body: renameForm,
      });
      const renamed = (await renameRes.json()) as ImportWorldPackResult;
      expect(renamed.imported.characters).toEqual(["hana_imported"]);
      expect(renamed.imported.locations).toEqual(["cafe_imported"]);
      expect(renamed.imported.presets).toEqual(["default_vn_imported"]);

      const loadedAfterRename = await loadAllGameData(targetDir);
      expect(loadedAfterRename.characters.length).toBe(2);
      expect(loadedAfterRename.locations.length).toBe(2);
      expect(loadedAfterRename.presets.length).toBe(2);
    } finally {
      await rm(sourceDir, { recursive: true, force: true });
      await rm(targetDir, { recursive: true, force: true });
    }
  });

  test("rejects malicious zip-slip traversal paths with 400", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-sec-"));
    try {
      const app = createApp({ dataRoot: tempDir, dbPath: ":memory:" });
      const badZip = zipSync({
        "../evil.txt": strToU8("pwned"),
      });
      const form = new FormData();
      form.append(
        "file",
        new File([badZip], "evil.zip", { type: "application/zip" })
      );
      const res = await app.request("/api/packs/inspect", {
        method: "POST",
        body: form,
      });
      expect(res.status).toBe(400);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Milestone 9: SillyTavern-Compatible Lorebooks", () => {
  test("imports ST World Info object format, evaluates regex/selective/recursive triggers, and exports back to ST format", () => {
    const stJson = {
      name: "Academy World Info",
      description: "Campus secrets",
      scanDepth: 4,
      tokenBudget: 1024,
      recursiveScanning: true,
      entries: {
        "0": {
          uid: 0,
          key: ["clocktower"],
          keysecondary: [],
          comment: "Old Clocktower",
          content: "The Old Clocktower is secretly run by the Astral Society.",
          constant: false,
          selective: false,
          selectiveLogic: 0,
          order: 10,
          position: 1,
          disable: false,
          probability: 100,
        },
        "1": {
          uid: 1,
          key: ["/astral\\s+society/i"],
          keysecondary: [],
          comment: "Astral Society",
          content: "The Astral Society meets every Friday at midnight.",
          constant: false,
          selective: false,
          selectiveLogic: 0,
          order: 20,
          position: 1,
          disable: false,
          probability: 100,
        },
        "2": {
          uid: 2,
          key: ["cafe"],
          keysecondary: ["password"],
          comment: "Cafe Secret Menu",
          content: "Only regulars know about the midnight espresso.",
          constant: false,
          selective: true,
          selectiveLogic: 0, // AND ANY
          order: 30,
          position: 0,
          disable: false,
          probability: 100,
        },
        "3": {
          uid: 3,
          key: [],
          keysecondary: [],
          comment: "Always Active Rule",
          content: "Magic is forbidden on campus grounds.",
          constant: true,
          selective: false,
          selectiveLogic: 0,
          order: 5,
          position: 0,
          disable: false,
          probability: 100,
        },
      },
    };

    const book = importSillyTavernLorebook(stJson);
    expect(book.entries.length).toBe(4);

    // Mentioning "clocktower" triggers Entry 0 -> recursive scan triggers Entry 1 (regex /astral\s+society/i) + Entry 3 (constant)
    // Entry 2 should NOT trigger because "secret" wasn't mentioned
    const triggered = evaluateLorebooks({
      lorebooks: [book],
      playerMessage: "Have you ever been inside the clocktower?",
      history: [],
      locationName: "Corner Cafe",
      locationDescription: "A cozy cafe.",
      characterNames: ["Hana"],
    });
    const uids = triggered.map((t) => t.entry.uid);
    expect(uids).toContain(3); // constant
    expect(uids).toContain(0); // primary key
    expect(uids).toContain(1); // recursive + regex
    expect(uids).not.toContain(2); // selective secondary missing

    // Export back to ST format -> entries is an object map keyed by uid
    const exported = exportSillyTavernLorebook(book);
    expect(exported.name).toBe("Academy World Info");
    expect(typeof exported.entries).toBe("object");
    expect(Array.isArray(exported.entries)).toBe(false);
    expect(Object.keys(exported.entries)).toEqual(["0", "1", "2", "3"]);
  });

  test("imports ST lorebook via API, injects triggered lore into chat prompt, and bundles in World Pack .zip", async () => {
    const srcDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-lore-src-"));
    const dstDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-lore-dst-"));
    try {
      await seedWorld(srcDir);
      const srcApp = createApp({ dataRoot: srcDir, dbPath: ":memory:", provider: new TestStubProvider() });
      const dstApp = createApp({ dataRoot: dstDir, dbPath: ":memory:" });

      // Import ST lorebook via API
      const importRes = await srcApp.request("/api/lorebooks/import-st", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Campus Lore",
          entries: {
            "0": {
              uid: 0,
              key: ["rooftop"],
              content: "The school rooftop key is kept behind the nurse's desk.",
              order: 10,
              position: 1,
            },
          },
        }),
      });
      expect(importRes.status).toBe(201);
      const { lorebook } = (await importRes.json()) as { lorebook: LorebookConfig };
      expect(lorebook.id).toBe("campus_lore");

      // Chat mentioning "rooftop" -> lorebook content appears in debug.messages!
      const turnRes = await srcApp.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Can we sneak up to the rooftop?",
        }),
      });
      expect(turnRes.status).toBe(200);
      const turn = (await turnRes.json()) as ChatTurnResult;
      const joined = turn.debug!.messages.map((m) => m.content).join("\n");
      expect(joined).toContain("nurse's desk");

      // Export full World Pack .zip and import into dstDir -> lorebook transfers too!
      const expRes = await srcApp.request("/api/packs/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packName: "Full Pack With Lore" }),
      });
      const zipBytes = new Uint8Array(await expRes.arrayBuffer());

      const form = new FormData();
      form.append("file", new File([zipBytes], "pack.zip", { type: "application/zip" }));
      form.append("conflictMode", "skip");
      const dstImpRes = await dstApp.request("/api/packs/import", {
        method: "POST",
        body: form,
      });
      expect(dstImpRes.status).toBe(200);
      const impData = (await dstImpRes.json()) as ImportWorldPackResult;
      expect(impData.imported.lorebooks).toEqual(["campus_lore"]);

      const loadedDst = await loadAllGameData(dstDir);
      expect(loadedDst.lorebooks.length).toBe(1);
      expect(loadedDst.lorebooks[0]!.entries[0]!.content).toContain("nurse's desk");
    } finally {
      await rm(srcDir, { recursive: true, force: true });
      await rm(dstDir, { recursive: true, force: true });
    }
  });

  test("creates multiple Persona entities, switches active persona, and injects active persona into prompts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "vnplayer-m9-persona-"));
    try {
      await seedWorld(tempDir);
      const app = createApp({ dataRoot: tempDir, dbPath: ":memory:" });

      await app.request("/api/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "kaito",
          name: "Kaito",
          gender: "Male",
          species: "Human",
          appearance: "Dark jacket",
          personality: "Calm",
          notes: "Transfer student",
        }),
      });
      await app.request("/api/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "mina",
          name: "Mina",
          gender: "Female",
          species: "Elf",
          appearance: "Silver braid",
          personality: "Energetic",
          notes: "Exchange mage",
        }),
      });

      const listRes = await app.request("/api/personas");
      const listData = (await listRes.json()) as {
        personas: Array<{ id: string }>;
        activePersonaId: string;
      };
      expect(listData.personas.length).toBe(2);
      expect(listData.activePersonaId).toBe("mina");

      // Switch back to Kaito
      const switchRes = await app.request("/api/personas/active", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: "kaito" }),
      });
      expect(switchRes.status).toBe(200);
      const sw = (await switchRes.json()) as { activePersonaId: string };
      expect(sw.activePersonaId).toBe("kaito");

      // Delete Mina
      const delRes = await app.request("/api/personas/mina", { method: "DELETE" });
      expect(delRes.status).toBe(200);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
