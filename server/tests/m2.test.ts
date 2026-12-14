import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterRuntimeState,
  LoadedCharacter,
  LoadedLocation,
  RoamSceneState,
} from "@vnplayer/shared";
import {
  advanceClock,
  createClock,
  isTimeInRange,
  sleepUntilMorning,
} from "../src/engine/clock.ts";
import { findActiveRoutine, resolvePresentNpcs } from "../src/engine/routine.ts";
import { createApp } from "../src/app.ts";

function makeTestLocation(): LoadedLocation {
  return {
    id: "cafe",
    name: "Corner Cafe",
    description: "Test cafe",
    background: "cafe.webp",
    backgroundUrl: "/assets/locations/cafe/cafe.webp",
    slots: [
      { id: "slot_1", xPercent: 25, yPercent: 90, scale: 0.72, zIndex: 2 },
      { id: "slot_2", xPercent: 50, yPercent: 92, scale: 0.78, zIndex: 3 },
      { id: "slot_3", xPercent: 75, yPercent: 90, scale: 0.72, zIndex: 2 },
    ],
  };
}

function makeTestCharacter(id: string, base: "default" | "alternate" = "default"): LoadedCharacter {
  return {
    id,
    name: id.toUpperCase(),
    shortDescription: "Test character",
    attributes: {
      gender: "Female",
      species: "Human",
      age: "19",
      height: "160 cm",
      weight: "50 kg",
      eyeColor: "Brown",
      hairColor: "Black",
      hairStyle: "Short",
      likes: [],
      dislikes: [],
      personality: "Friendly",
      speechStyle: "Casual",
      backstory: "Test",
    },
    defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
    routine: [
      {
        days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        from: "08:00",
        to: "12:00",
        locationId: "classroom",
        base: "default",
      },
      {
        days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        from: "12:00",
        to: "17:00",
        locationId: "cafe",
        base,
      },
    ],
    availableBases: ["default", "alternate"],
    availableFaces: ["neutral", "happy"],
  };
}

describe("Milestone 2: World Clock Engine", () => {
  test("advances time across midnight and increments day & weekday", () => {
    const late = createClock(1, 0, 23 * 60 + 50); // Day 1 Mon 23:50
    expect(late.formattedTime).toBe("23:50");
    expect(late.period).toBe("night");

    const next = advanceClock(late, 20);
    expect(next.day).toBe(2);
    expect(next.weekday).toBe("Tue");
    expect(next.formattedTime).toBe("00:10");
    expect(next.period).toBe("night");
  });

  test("sleepUntilMorning jumps to next day 08:00 when past 08:00, or same day when early AM", () => {
    const evening = createClock(1, 6, 20 * 60); // Day 1 Sun 20:00
    const morning = sleepUntilMorning(evening);
    expect(morning.day).toBe(2);
    expect(morning.weekday).toBe("Mon");
    expect(morning.formattedTime).toBe("08:00");
    expect(morning.period).toBe("morning");

    const lateNight = createClock(2, 0, 2 * 60); // Day 2 Mon 02:00
    const sameDayMorning = sleepUntilMorning(lateNight);
    expect(sameDayMorning.day).toBe(2);
    expect(sameDayMorning.weekday).toBe("Mon");
    expect(sameDayMorning.formattedTime).toBe("08:00");
  });

  test("isTimeInRange supports daytime and overnight windows", () => {
    expect(isTimeInRange(9 * 60, "08:00", "12:00")).toBe(true);
    expect(isTimeInRange(12 * 60, "08:00", "12:00")).toBe(false);
    expect(isTimeInRange(23 * 60, "22:00", "02:00")).toBe(true);
    expect(isTimeInRange(1 * 60, "22:00", "02:00")).toBe(true);
    expect(isTimeInRange(10 * 60, "22:00", "02:00")).toBe(false);
  });
});

describe("Milestone 2: Routine & Random Empty Slot Resolver", () => {
  test("matches routine windows and resolves outfits", () => {
    const char = makeTestCharacter("hana", "alternate");
    const morning = createClock(1, 0, 9 * 60);
    const afternoon = createClock(1, 0, 13 * 60);

    expect(findActiveRoutine(char, morning)?.locationId).toBe("classroom");
    expect(findActiveRoutine(char, afternoon)?.locationId).toBe("cafe");
    expect(findActiveRoutine(char, afternoon)?.base).toBe("alternate");
  });

  test("places multiple NPCs into distinct random empty slots with zero overlap", () => {
    const loc = makeTestLocation();
    const chars = [
      makeTestCharacter("a", "alternate"),
      makeTestCharacter("b", "default"),
      makeTestCharacter("c", "alternate"),
    ];
    const clock = createClock(1, 0, 13 * 60);
    const states = new Map<string, CharacterRuntimeState>();

    const present = resolvePresentNpcs(chars, loc, clock, states, () => 0.42);
    expect(present.length).toBe(3);

    const slotIds = new Set(present.map((n) => n.slot.id));
    expect(slotIds.size).toBe(3);
  });

  test("places all operators in a room even when count exceeds location.slots.length", () => {
    const loc = makeTestLocation(); // 3 static slots
    const chars = ["a", "b", "c", "d", "e", "f", "g"].map((id) =>
      makeTestCharacter(id, "default")
    );
    const clock = createClock(1, 0, 13 * 60);
    const states = new Map<string, CharacterRuntimeState>();

    const present = resolvePresentNpcs(chars, loc, clock, states, () => 0.42);
    expect(present.length).toBe(7);

    const slotIds = new Set(present.map((n) => n.slot.id));
    expect(slotIds.size).toBe(7);
    for (const npc of present) {
      expect(npc.slot.xPercent).toBeGreaterThanOrEqual(8);
      expect(npc.slot.xPercent).toBeLessThanOrEqual(92);
    }
  });
});

describe("Milestone 2: World API Routes", () => {
  test("GET /api/world/scene + wait + move + sleep updates timeline and NPC presence", async () => {
    const tempData = await mkdtemp(join(tmpdir(), "vnplayer-m2-"));
    try {
      const hana = makeTestCharacter("hana", "alternate");
      const charDir = join(tempData, "characters", "hana");
      await mkdir(join(charDir, "sprites", "base"), { recursive: true });
      await mkdir(join(charDir, "sprites", "face"), { recursive: true });
      await writeFile(join(charDir, "character.json"), JSON.stringify(hana), "utf-8");
      await writeFile(join(charDir, "sprites", "base", "default.webp"), new Uint8Array([1]));
      await writeFile(join(charDir, "sprites", "base", "alternate.webp"), new Uint8Array([1]));
      await writeFile(join(charDir, "sprites", "face", "neutral.webp"), new Uint8Array([1]));

      for (const loc of [
        { ...makeTestLocation(), id: "classroom", name: "Classroom 2-B", background: "classroom.webp" },
        makeTestLocation(),
      ]) {
        const lDir = join(tempData, "locations", loc.id);
        await mkdir(lDir, { recursive: true });
        await writeFile(join(lDir, "location.json"), JSON.stringify(loc), "utf-8");
      }

      const app = createApp({
        dataRoot: tempData,
        dbPath: ":memory:",
        worldStateOptions: {
          initialLocationId: "classroom",
          initialDay: 1,
          initialWeekdayIndex: 0,
          initialMinuteOfDay: 8 * 60 + 30, // 08:30
        },
      });

      const res = await app.request("/api/world/scene");
      expect(res.status).toBe(200);
      const scene = (await res.json()) as RoamSceneState;
      expect(scene.clock.formattedTime).toBe("08:30");
      expect(scene.location.id).toBe("classroom");
      expect(scene.presentNpcs.some((n) => n.characterId === "hana")).toBe(true);

      // Wait 4 hours: 08:30 -> 12:30 (hana leaves classroom for cafe)
      const waitRes = await app.request("/api/world/wait", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minutes: 240 }),
      });
      expect(waitRes.status).toBe(200);
      const afterWait = (await waitRes.json()) as RoamSceneState;
      expect(afterWait.clock.formattedTime).toBe("12:30");
      expect(afterWait.presentNpcs.some((n) => n.characterId === "hana")).toBe(false);

      // Move to cafe (+10m -> 12:40): hana is now here in base "alternate"
      const moveRes = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLocationId: "cafe" }),
      });
      expect(moveRes.status).toBe(200);
      const afterMove = (await moveRes.json()) as RoamSceneState;
      expect(afterMove.location.id).toBe("cafe");
      expect(afterMove.clock.formattedTime).toBe("12:40");
      const hanaInCafe = afterMove.presentNpcs.find((n) => n.characterId === "hana");
      expect(hanaInCafe).toBeDefined();
      expect(hanaInCafe!.base).toBe("alternate");

      // Sleep -> Day 2 Tue 08:00
      const sleepRes = await app.request("/api/world/sleep", { method: "POST" });
      expect(sleepRes.status).toBe(200);
      const afterSleep = (await sleepRes.json()) as RoamSceneState;
      expect(afterSleep.clock.day).toBe(2);
      expect(afterSleep.clock.weekday).toBe("Tue");
      expect(afterSleep.clock.formattedTime).toBe("08:00");
    } finally {
      await rm(tempData, { recursive: true, force: true });
    }
  });
});
