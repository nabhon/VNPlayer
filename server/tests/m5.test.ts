import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { seedWorld } from "./seedWorld.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterMemory,
  ChatTurnResult,
  RoamSceneState,
  SaveSlotSummary,
} from "@vnplayer/shared";
import { openDatabase } from "../src/db/connection.ts";
import { DatabaseRepository } from "../src/db/repository.ts";
import { createApp } from "../src/app.ts";
import { TestStubProvider } from "./testProvider.ts";
import { loadAllGameData } from "../src/loaders/dataLoader.ts";

describe("Milestone 5: SQLite Persistence & Save Slots", () => {
  test("persists clock, location, mood, chat history, memory, and provider settings across server restarts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "vnplayer-m5-db-"));
    const dbPath = join(tempDir, "test.sqlite");
    let db: ReturnType<typeof openDatabase> | undefined;

    try {
      await seedWorld(tempDir);
      const classroom = join(tempDir, "locations", "classroom");
      await mkdir(classroom);
      await writeFile(join(classroom, "location.json"), JSON.stringify({
        id: "classroom", name: "Classroom", description: "Starting room",
        background: "classroom.webp", slots: [],
      }));
      // Session 1: Create save, advance time, chat, edit memory, configure provider
      db = openDatabase(dbPath);
      const app1 = createApp({ db, dataRoot: tempDir, provider: new TestStubProvider() });

      const createSaveRes = await app1.request("/api/saves", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Cafe Run",
          playerName: "Ren",
          startingLocationId: "classroom",
        }),
      });
      expect(createSaveRes.status).toBe(201);
      const { save } = (await createSaveRes.json()) as { save: SaveSlotSummary };

      // Move to cafe (+10m -> 08:40)
      const moveRes = await app1.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLocationId: "cafe" }),
      });
      expect(moveRes.status).toBe(200);

      // Chat turn (+5m -> 08:45)
      const chatRes = await app1.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", message: "Morning Hana!" }),
      });
      expect(chatRes.status).toBe(200);
      const turn = (await chatRes.json()) as ChatTurnResult;
      expect(turn.clock.formattedTime).toBe("08:45");

      // Edit memory
      await app1.request("/api/chat/memory/hana", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ summary: "- Day 1: Met at Cafe." }),
      });

      // Save provider config
      await app1.request("/api/provider", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "openrouter",
          model: "anthropic/claude-3.5-sonnet",
        }),
      });
      db.close();

      // Session 2: Brand-new app instance pointing to the same SQLite file
      db = openDatabase(dbPath);
      const app2 = createApp({ db, dataRoot: tempDir, provider: new TestStubProvider() });

      const sceneRes = await app2.request("/api/world/scene");
      const scene = (await sceneRes.json()) as RoamSceneState;
      expect(scene.location.id).toBe("cafe");
      expect(scene.clock.formattedTime).toBe("08:45");

      const histRes = await app2.request("/api/chat/history/hana");
      const histData = (await histRes.json()) as {
        history: Array<{ rawText: string }>;
        memory: CharacterMemory;
        characterState: { mood: string; trust: number };
      };
      expect(histData.history.length).toBe(2);
      expect(histData.history[0]!.rawText).toBe("Morning Hana!");
      expect(histData.memory.summary).toBe("- Day 1: Met at Cafe.");
      expect(histData.characterState.mood).toBe("happy");
      expect(histData.characterState.trust).toBe(11);

      const provRes = await app2.request("/api/provider");
      const provData = (await provRes.json()) as {
        provider: { kind: string; model: string };
      };
      expect(provData.provider.kind).toBe("openrouter");
      expect(provData.provider.model).toBe("anthropic/claude-3.5-sonnet");

      // Delete save and verify cascade cleanup
      const delRes = await app2.request(`/api/saves/${save.id}`, {
        method: "DELETE",
      });
      expect(delRes.status).toBe(200);
      db.close();

      db = openDatabase(dbPath);
      const repoCheck = new DatabaseRepository(db);
      expect(repoCheck.getSave(save.id)).toBeNull();
      expect(repoCheck.getChatHistory(save.id, "hana").length).toBe(0);
      expect(repoCheck.getCharacterState(save.id, "hana")).toBeNull();
    } finally {
      db?.close();
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Milestone 5: Content Editor API (Characters, Locations & WebP Uploads)", () => {
  test("creates character & location and uploads .webp sprites and background", async () => {
    const tempData = await mkdtemp(join(tmpdir(), "vnplayer-m5-data-"));
    try {
      const app = createApp({ dataRoot: tempData, dbPath: ":memory:" });

      // Create character
      const createCharRes = await app.request("/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "yuki",
          name: "Yuki",
          shortDescription: "Quiet librarian",
          attributes: {
            gender: "Female",
            species: "Human",
            age: "20",
            height: "158 cm",
            weight: "48 kg",
            eyeColor: "Blue",
            hairColor: "Silver",
            hairStyle: "Long straight",
            likes: ["Books"],
            dislikes: ["Noise"],
            personality: "Calm",
            speechStyle: "Polite",
            backstory: "Runs the library.",
          },
          defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
          routine: [
            {
              days: ["Mon"],
              from: "08:00",
              to: "12:00",
              locationId: "library",
              base: "default",
            },
          ],
        }),
      });
      expect(createCharRes.status).toBe(201);

      // Upload base/default.webp and face/happy.webp
      const dummyWebp = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], "sprite.webp", {
        type: "image/webp",
      });
      const baseForm = new FormData();
      baseForm.append("file", dummyWebp);
      const baseRes = await app.request("/api/characters/yuki/sprites/base/default", {
        method: "POST",
        body: baseForm,
      });
      expect(baseRes.status).toBe(200);

      const faceForm = new FormData();
      faceForm.append("file", dummyWebp);
      const faceRes = await app.request("/api/characters/yuki/sprites/face/happy", {
        method: "POST",
        body: faceForm,
      });
      expect(faceRes.status).toBe(200);

      // Create location & upload background
      const createLocRes = await app.request("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "library",
          environment: "windowed",
          name: "Campus Library",
          description: "Rows of tall wooden bookshelves.",
          background: "library.webp",
          slots: [{ id: "slot_1", xPercent: 50, yPercent: 90, scale: 0.75, zIndex: 2 }],
        }),
      });
      expect(createLocRes.status).toBe(201);

      const bgForm = new FormData();
      bgForm.append("file", dummyWebp);
      const bgRes = await app.request("/api/locations/library/background", {
        method: "POST",
        body: bgForm,
      });
      expect(bgRes.status).toBe(200);

      // Verify dataLoader reads everything cleanly
      const loaded = await loadAllGameData(tempData);
      expect(loaded.characters.length).toBe(1);
      expect(loaded.characters[0]!.availableBases).toEqual(["default"]);
      expect(loaded.characters[0]!.availableFaces).toEqual(["happy"]);
      expect(loaded.locations.filter((l) => !l.isPrivateRoom).map((l) => l.id)).toEqual(["library"]);
      expect(loaded.locations.find((l) => l.id === "library")?.environment).toBe("windowed");
      const library = await Bun.file(join(tempData, "locations/library/location.json")).json();
      for (const environment of ["interior_lights_off", "interior"] as const) {
        const update = await app.request("/api/locations/library", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...library, environment }),
        });
        expect(update.ok).toBe(true);
        const saved = await loadAllGameData(tempData);
        expect(saved.locations.find((l) => l.id === "library")?.environment).toBe(environment);
      }
      expect(loaded.locations.filter((l) => l.isPrivateRoom)).toMatchObject([
        { id: "room_yuki", ownerCharacterId: "yuki" },
      ]);
    } finally {
      await rm(tempData, { recursive: true, force: true });
    }
  });
});
