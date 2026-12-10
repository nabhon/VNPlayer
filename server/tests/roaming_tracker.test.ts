import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type {
  CharacterDirectoryEntry,
  RoamSceneState,
  WorldRoamingMode,
} from "@vnplayer/shared";

async function seedRoamingWorld(dir: string) {
  const makeChar = async (
    id: string,
    name: string,
    routine: unknown[],
    mood = "cheerful",
    affection = 25,
    energy = 85,
    note = "Hanging out"
  ) => {
    const charDir = join(dir, "characters", id);
    await mkdir(join(charDir, "sprites", "base"), { recursive: true });
    await mkdir(join(charDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(charDir, "character.json"),
      JSON.stringify({
        id,
        name,
        shortDescription: `${name} description`,
        attributes: {
          gender: "Female",
          species: "Human",
          age: "20",
          height: "165 cm",
          weight: "52 kg",
          eyeColor: "Amber",
          hairColor: "Brown",
          hairStyle: "Long",
          likes: ["Coffee"],
          dislikes: [],
          personality: "Friendly",
          speechStyle: "Casual",
          backstory: "Test character",
        },
        defaultMood: { mood, energy, affection, note },
        routine,
      }),
      "utf-8"
    );
    await writeFile(
      join(charDir, "sprites", "base", "default.webp"),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3])
    );
    await writeFile(
      join(charDir, "sprites", "face", "neutral.webp"),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 5, 6])
    );
  };

  // Scheduled character (always in cafe at 08:30 Mon)
  await makeChar(
    "hana",
    "Hana Sato",
    [
      {
        days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        from: "08:00",
        to: "12:00",
        locationId: "cafe",
        base: "default",
      },
    ],
    "happy",
    42,
    90,
    "Brewing coffee"
  );

  // Free-roaming character (empty routine -> automatic random fallback)
  await makeChar("wanderer", "Ren Wanderer", [], "curious", 15, 70, "Exploring");

  const locNames = [
    { id: "cafe", name: "Corner Cafe" },
    { id: "park", name: "Central Park" },
    { id: "library", name: "City Library" },
    { id: "rooftop", name: "School Rooftop" },
    { id: "arcade", name: "Neon Arcade" },
  ];

  for (const loc of locNames) {
    const locDir = join(dir, "locations", loc.id);
    await mkdir(locDir, { recursive: true });
    await writeFile(
      join(locDir, "location.json"),
      JSON.stringify({
        id: loc.id,
        name: loc.name,
        description: `${loc.name} description`,
        background: `${loc.id}.webp`,
        slots: [
          { id: "slot_1", xPercent: 35, yPercent: 65, scale: 0.9, zIndex: 1 },
          { id: "slot_2", xPercent: 65, yPercent: 65, scale: 0.9, zIndex: 2 },
        ],
      }),
      "utf-8"
    );
    await writeFile(
      join(locDir, `${loc.id}.webp`),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 7, 8, 9])
    );
  }
}

describe("Location Randomizer & Character Tracker", () => {
  test("empty routine falls back to random roaming while scheduled NPCs follow routine", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-roam-"));
    try {
      await seedRoamingWorld(dir);
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        worldStateOptions: {
          initialLocationId: "cafe",
          initialDay: 1,
          initialWeekdayIndex: 0, // Mon
          initialMinuteOfDay: 510, // 08:30
        },
      });

      const res = await app.request("/api/world/characters");
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        roamingMode: WorldRoamingMode;
        characters: CharacterDirectoryEntry[];
      };

      expect(data.roamingMode).toBe("routine");
      expect(data.characters.length).toBe(2);

      const hana = data.characters.find((c) => c.characterId === "hana")!;
      expect(hana.currentLocationId).toBe("cafe");
      expect(hana.currentLocationName).toBe("Corner Cafe");
      expect(hana.isRandomRoaming).toBe(false);
      expect(hana.mood).toBe("happy");
      expect(hana.affection).toBe(42);
      expect(hana.energy).toBe(90);
      expect(hana.statusNote).toBe("Brewing coffee");

      const wanderer = data.characters.find((c) => c.characterId === "wanderer")!;
      expect(wanderer.currentLocationId).not.toBeNull();
      expect(wanderer.currentLocationName).not.toBeNull();
      expect(wanderer.isRandomRoaming).toBe(true);
      expect(wanderer.mood).toBe("curious");
      expect(wanderer.affection).toBe(15);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("PUT /api/roaming-mode switches to full random roaming and POST /api/world/shuffle re-rolls locations", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-shuffle-"));
    try {
      await seedRoamingWorld(dir);
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        worldStateOptions: {
          initialLocationId: "cafe",
          initialDay: 1,
          initialWeekdayIndex: 0,
          initialMinuteOfDay: 510,
        },
      });

      // Switch to full random roaming
      const putRes = await app.request("/api/roaming-mode", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roamingMode: "random" }),
      });
      expect(putRes.status).toBe(200);
      const putData = (await putRes.json()) as { roamingMode: WorldRoamingMode };
      expect(putData.roamingMode).toBe("random");

      const getModeRes = await app.request("/api/roaming-mode");
      expect(((await getModeRes.json()) as { roamingMode: WorldRoamingMode }).roamingMode).toBe(
        "random"
      );

      // In full random mode, even scheduled Hana is marked as randomly roaming
      const dirRes1 = await app.request("/api/world/characters");
      const dir1 = (await dirRes1.json()) as {
        roamingMode: WorldRoamingMode;
        characters: CharacterDirectoryEntry[];
      };
      expect(dir1.roamingMode).toBe("random");
      for (const ch of dir1.characters) {
        expect(ch.isRandomRoaming).toBe(true);
        expect(ch.currentLocationId).not.toBeNull();
      }

      // Shuffle multiple times and ensure at least one character moves across seeds
      const seenPairs = new Set<string>();
      seenPairs.add(dir1.characters.map((c) => `${c.characterId}:${c.currentLocationId}`).join("|"));

      for (let i = 0; i < 6; i++) {
        const shuffleRes = await app.request("/api/world/shuffle", {
          method: "POST",
        });
        expect(shuffleRes.status).toBe(200);
        const scene = (await shuffleRes.json()) as RoamSceneState;
        expect(scene.location.id).toBe("cafe");

        const dirRes = await app.request("/api/world/characters");
        const dirNext = (await dirRes.json()) as {
          characters: CharacterDirectoryEntry[];
        };
        seenPairs.add(
          dirNext.characters.map((c) => `${c.characterId}:${c.currentLocationId}`).join("|")
        );
      }

      expect(seenPairs.size).toBeGreaterThan(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
