import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterDirectoryEntry,
  ChatTurnResult,
  LoadedCharacter,
  LoadedLocation,
  RoamSceneState,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { loadAllGameData } from "../src/loaders/dataLoader.ts";
import { parseTagTurn } from "../src/engine/parser.ts";
import type {
  LLMProvider,
  ProviderTurnContext,
  ProviderTurnOutput,
} from "../src/providers/types.ts";

class PrivateRoomTestProvider implements LLMProvider {
  readonly kind = "test-private-room";
  readonly model = "test-v1";
  lastCtx: ProviderTurnContext | null = null;

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    this.lastCtx = ctx;
    const msg = ctx.playerMessage.toLowerCase();
    if (msg.includes("my quarters")) {
      return { rawText: '<beat face="happy">"Let’s go."</beat><move location="doctor_quarters" />' };
    }
    if (msg.includes("visit hana")) {
      return {
        rawText: [
          `<beat face="happy">*${ctx.character.name} smiles.* "Come on, let's head to my room."</beat>`,
          `<move location="room_hana" reason="Inviting Doctor to Hana's Room." />`,
        ].join("\n"),
      };
    }
    return {
      rawText: `<beat face="neutral">"Hello, Doctor."</beat>`,
    };
  }

  async summarize() {
    return "- Summary";
  }

  async testConnection() {
    return { ok: true, message: "ok" };
  }
}

async function seedPrivateRoomWorld(dir: string) {
  const makeChar = async (
    id: string,
    name: string,
    routine: unknown[],
    extra: Record<string, unknown> = {}
  ) => {
    const charDir = join(dir, "characters", id);
    await mkdir(join(charDir, "sprites", "base"), { recursive: true });
    await mkdir(join(charDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(charDir, "character.json"),
      JSON.stringify({
        id,
        name,
        shortDescription: `${name} operator`,
        attributes: {
          gender: "Female",
          species: "Human",
          age: "20",
          height: "165 cm",
          weight: "52 kg",
          eyeColor: "Amber",
          hairColor: "Brown",
          hairStyle: "Long",
          likes: ["Tea"],
          dislikes: [],
          personality: "Calm",
          speechStyle: "Polite",
          backstory: "Test",
        },
        defaultMood: { mood: "calm", energy: 60, trust: 80, note: "" },
        routine,
        ...extra,
      }),
      "utf-8"
    );
    await writeFile(
      join(charDir, "sprites", "base", "default.webp"),
      new Uint8Array([1, 2, 3])
    );
    await writeFile(
      join(charDir, "sprites", "face", "neutral.webp"),
      new Uint8Array([4, 5, 6])
    );
    await writeFile(
      join(charDir, "sprites", "face", "happy.webp"),
      new Uint8Array([7, 8, 9])
    );
  };

  // Hana: daytime routine 08:00-18:00 at office, NO preferredRestTime -> uses default 22:00-06:00
  await makeChar("hana", "Hana Sato", [
    {
      days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      from: "08:00",
      to: "18:00",
      locationId: "office",
      base: "default",
    },
  ]);

  // Amiya: custom preferredRestTime 13:00-15:00, AND a routine at 14:00-14:30 (routine should win!)
  await makeChar(
    "amiya",
    "Amiya",
    [
      {
        days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        from: "14:00",
        to: "14:30",
        locationId: "lounge",
        base: "default",
      },
    ],
    {
      preferredRestTime: { from: "13:00", to: "15:00" },
    }
  );

  for (const loc of [
    { id: "office", name: "Command Office", isRestLocation: false },
    { id: "lounge", name: "Common Lounge", isRestLocation: true },
  ]) {
    const locDir = join(dir, "locations", loc.id);
    await mkdir(locDir, { recursive: true });
    await writeFile(
      join(locDir, "location.json"),
      JSON.stringify({
        id: loc.id,
        name: loc.name,
        description: `${loc.name} description`,
        background: `${loc.id}.webp`,
        isRestLocation: loc.isRestLocation,
        slots: [{ id: "s1", xPercent: 50, yPercent: 64, scale: 1, zIndex: 1 }],
      }),
      "utf-8"
    );
    await writeFile(join(locDir, `${loc.id}.webp`), new Uint8Array([9, 9, 9]));
  }

  await mkdir(join(dir, "presets"), { recursive: true });
  await writeFile(
    join(dir, "presets", "arknights.json"),
    JSON.stringify({
      id: "arknights",
      name: "Arknights Default",
      controlMode: "tags",
      maxBeats: 3,
      sampler: {
        temperature: 0.7,
        top_p: 0.9,
        min_p: 0,
        frequency_penalty: 0,
        presence_penalty: 0,
        max_tokens: 512,
      },
      blocks: [
        {
          id: "system",
          name: "System",
          role: "system",
          enabled: true,
          content: "Locations: {{availableLocations}}",
        },
        {
          id: "history",
          name: "History",
          role: "history",
          enabled: true,
          content: "",
        },
      ],
    }),
    "utf-8"
  );
}

describe("Auto-Populated Private Rooms & Preferred Rest Time", () => {
  test("shared dorm visuals, new operators, optional overrides and a scheduled sleeper", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-dorm-"));
    try {
      await seedPrivateRoomWorld(dir);
      await mkdir(join(dir, "defaults"));
      const shipped = await Bun.file(join(import.meta.dir, "../../data/defaults/private_room.json")).json();
      await writeFile(join(dir, "defaults", "private_room.json"), JSON.stringify(shipped));
      await writeFile(join(dir, "defaults", "dorm.png"), new Uint8Array([1]));
      const newOperator = join(dir, "characters", "newcomer");
      await mkdir(newOperator);
      await writeFile(join(newOperator, "character.json"), JSON.stringify({
        id: "newcomer", name: "Newcomer", routine: [], attributes: {},
      }));
      const first = await loadAllGameData(dir);
      const baseline = first.locations.find(l => l.id === "room_newcomer")!;
      expect(baseline.scene3d).toEqual(shipped.scene3d);
      expect(baseline.environment).toBe("interior_lights_off");
      expect(baseline.backgroundUrl).toBe("/assets/defaults/dorm.png");
      expect(first.locations.find(l => l.id === "room_hana")?.scene3d).toBe(baseline.scene3d);

      await writeFile(join(newOperator, "room.json"), JSON.stringify({
        id: "overwrite", ownerCharacterId: "hana", isPrivateRoom: false, environment: "windowed",
        scene3d: { floorTexture: "/assets/characters/newcomer/tile.png", lighting: { lights: [] } },
      }));
      await writeFile(join(newOperator, "room.png"), new Uint8Array([2]));
      const second = await loadAllGameData(dir);
      const custom = second.locations.find(l => l.id === "room_newcomer")!;
      expect(custom.isPrivateRoom).toBe(true);
      expect(custom.ownerCharacterId).toBe("newcomer");
      expect(custom.environment).toBe("windowed");
      expect(custom.backgroundUrl).toBe("/assets/characters/newcomer/room.png");
      expect(custom.scene3d).toEqual({ ...shipped.scene3d,
        floorTexture: "/assets/characters/newcomer/tile.png", lighting: { lights: [] } });
      expect(second.locations.find(l => l.id === "room_hana")?.scene3d).toEqual(shipped.scene3d);

      const app = createApp({ dataRoot: dir, dbPath: ":memory:", worldStateOptions: {
        initialLocationId: "room_hana", initialDay: 1, initialMinuteOfDay: 23 * 60,
      } });
      const scene = await (await app.request("/api/world/scene")).json() as RoamSceneState;
      expect(scene.location.scene3d).toEqual(shipped.scene3d);
      expect(scene.presentNpcs.find(n => n.characterId === "hana")?.resting).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("auto-populates room_<id> per character with background fallback and hides from public locations", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-priv-bg-"));
    try {
      await seedPrivateRoomWorld(dir);

      // 1. No default room image yet -> falls back to rest location (lounge)
      const data1 = await loadAllGameData(dir);
      const hanaRoom1 = data1.locations.find((l) => l.id === "room_hana");
      expect(hanaRoom1).toBeDefined();
      expect(hanaRoom1?.name).toBe("Hana Sato's Room");
      expect(hanaRoom1?.isPrivateRoom).toBe(true);
      expect(hanaRoom1?.ownerCharacterId).toBe("hana");
      expect(hanaRoom1?.backgroundUrl).toBe("/assets/locations/lounge/lounge.webp");

      // 2. Add global default room image -> used by characters without custom room image
      await mkdir(join(dir, "defaults"), { recursive: true });
      await writeFile(
        join(dir, "defaults", "private_room.webp"),
        new Uint8Array([5, 5, 5])
      );
      const data2 = await loadAllGameData(dir);
      expect(data2.locations.find((l) => l.id === "room_hana")?.backgroundUrl).toBe(
        "/assets/defaults/private_room.webp"
      );
      expect(data2.locations.find((l) => l.id === "room_amiya")?.backgroundUrl).toBe(
        "/assets/defaults/private_room.webp"
      );

      // 3. Add custom room image for Hana only -> Hana uses custom, Amiya keeps global default
      await writeFile(
        join(dir, "characters", "hana", "room.webp"),
        new Uint8Array([6, 6, 6])
      );
      const data3 = await loadAllGameData(dir);
      expect(data3.locations.find((l) => l.id === "room_hana")?.backgroundUrl).toBe(
        "/assets/characters/hana/room.webp"
      );
      expect(data3.locations.find((l) => l.id === "room_amiya")?.backgroundUrl).toBe(
        "/assets/defaults/private_room.webp"
      );

      // 4. Public APIs exclude private rooms
      const app = createApp({ dataRoot: dir });
      const locRes = await app.request("/api/locations");
      const locData = (await locRes.json()) as { locations: LoadedLocation[] };
      expect(locData.locations.some((l) => l.isPrivateRoom)).toBe(false);

      const sceneRes = await app.request("/api/world/scene");
      const scene = (await sceneRes.json()) as RoamSceneState;
      expect(scene.allLocations.some((l) => l.isPrivateRoom)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("default rest time & preferredRestTime send character to own room when no routine is active, but routine takes priority", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-priv-rest-"));
    try {
      await seedPrivateRoomWorld(dir);

      // At 23:00 (default rest time 22:00-06:00, no routine for Hana) -> Hana is in room_hana
      const appNight = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 23 * 60, // 23:00
        },
      });
      const nightChars = (await (
        await appNight.request("/api/world/characters")
      ).json()) as { characters: CharacterDirectoryEntry[] };
      const hanaNight = nightChars.characters.find((c) => c.characterId === "hana");
      expect(hanaNight?.currentLocationId).toBe("room_hana");
      expect(hanaNight?.currentLocationName).toBe("Hana Sato's Room");
      expect(hanaNight?.isInPrivateRoom).toBe(true);

      // At 13:30 (Amiya's preferredRestTime 13:00-15:00, no routine at 13:30) -> Amiya is in room_amiya
      const appMidday = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 13 * 60 + 30, // 13:30
        },
      });
      const middayChars = (await (
        await appMidday.request("/api/world/characters")
      ).json()) as { characters: CharacterDirectoryEntry[] };
      const amiyaRest = middayChars.characters.find((c) => c.characterId === "amiya");
      expect(amiyaRest?.currentLocationId).toBe("room_amiya");

      // Advance +45m to 14:15 (Amiya has a routine at lounge 14:00-14:30) -> routine overrides preferredRestTime!
      await appMidday.request("/api/world/wait", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minutes: 45 }),
      });
      const routineChars = (await (
        await appMidday.request("/api/world/characters")
      ).json()) as { characters: CharacterDirectoryEntry[] };
      const amiyaRoutine = routineChars.characters.find(
        (c) => c.characterId === "amiya"
      );
      expect(amiyaRoutine?.currentLocationId).toBe("lounge");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a move to the player's quarters names the final destination and travels there in one action", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-quarters-"));
    try {
      await seedPrivateRoomWorld(dir);
      for (const loc of [
        { id: "office", connectedLocationIds: ["lounge"] },
        { id: "lounge", connectedLocationIds: ["doctor_quarters", "locked"], travelMinutes: 6 },
        { id: "doctor_quarters", connectedLocationIds: ["lounge"], isRestLocation: true, travelMinutes: 9 },
        { id: "locked", accessHours: { from: "18:00", to: "20:00" } },
        { id: "disconnected" },
      ]) {
        const folder = join(dir, "locations", loc.id);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, "location.json"), JSON.stringify({
          name: loc.id === "doctor_quarters" ? "Doctor's Room" : loc.id,
          description: "Test sector", background: "test.webp",
          slots: [{ id: "s1", xPercent: 50, yPercent: 64, scale: 1, zIndex: 1 }],
          ...loc,
        }));
      }
      const app = createApp({
        dataRoot: dir, provider: new PrivateRoomTestProvider(),
        worldStateOptions: { initialLocationId: "office", initialMinuteOfDay: 600 },
      });
      const post = (url: string, body: object) => app.request(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const response = await post("/api/chat/turn", { characterId: "hana", message: "Come to my quarters" });
      expect(response.status).toBe(200);
      const turn = await response.json() as ChatTurnResult;
      const prompt = turn.debug!.messages.map((m) => m.content).join("\n");
      expect(prompt).toContain("doctor_quarters (Doctor's Room)");
      expect(prompt).not.toContain("locked (locked)");
      expect(prompt).not.toContain("disconnected (disconnected)");
      expect(prompt).not.toContain("room_amiya");
      expect(turn.moveSuggestion?.locationId).toBe("doctor_quarters");
      const move = await post("/api/world/move", {
        targetLocationId: turn.moveSuggestion!.locationId, companionCharacterIds: ["hana"],
      });
      expect(move.status).toBe(200);
      const scene = await move.json() as RoamSceneState;
      expect(scene.location.id).toBe("doctor_quarters");
      expect(scene.presentNpcs.some((npc) => npc.characterId === "hana")).toBe(true);
      expect(scene.clock.minuteOfDay - turn.clock.minuteOfDay).toBe(15);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("private room is inaccessible from UI/API until owner AI emits <move>, and other characters cannot invite to it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-priv-access-"));
    try {
      await seedPrivateRoomWorld(dir);
      const provider = new PrivateRoomTestProvider();
      const app = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 10 * 60, // 10:00 morning
        },
        provider,
      });

      // 1. Direct move to room_hana without AI invite is rejected
      const blockedRes = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLocationId: "room_hana" }),
      });
      expect(blockedRes.status).toBe(400);

      // 2. Another character (amiya) emitting <move location="room_hana" /> is rejected by parser
      const data = await loadAllGameData(dir);
      const amiya = data.characters.find((c) => c.id === "amiya")!;
      const forged = parseTagTurn(
        `<beat face="neutral">"Go to Hana's room."</beat><move location="room_hana" />`,
        amiya,
        "default",
        3,
        "neutral",
        data.locations,
        "office",
        false
      );
      expect(forged.moveSuggestion).toBeUndefined();

      // 3. Owner (hana) sees room_hana (and NOT room_amiya) in prompt and emits <move location="room_hana" />
      const turnRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Can I visit Hana's room?",
        }),
      });
      const turn = (await turnRes.json()) as ChatTurnResult;
      const promptText = turn.debug!.messages.map((m) => m.content).join("\n");
      expect(promptText).toContain("room_hana");
      expect(promptText).not.toContain("room_amiya");
      expect(turn.moveSuggestion?.locationId).toBe("room_hana");

      // 4. Now POST /api/world/move with companion hana succeeds and enters Hana Sato's Room!
      const moveRes = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetLocationId: "room_hana",
          companionCharacterIds: ["hana"],
        }),
      });
      expect(moveRes.status).toBe(200);
      const roomScene = (await moveRes.json()) as RoamSceneState;
      expect(roomScene.location.id).toBe("room_hana");
      expect(roomScene.location.isPrivateRoom).toBe(true);
      expect(roomScene.presentNpcs.find(n => n.characterId === "hana")?.resting).toBe(false);

      // 5. Leaving Hana's Room back to a public sector works normally
      const leaveRes = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLocationId: "office" }),
      });
      expect(leaveRes.status).toBe(200);
      const officeScene = (await leaveRes.json()) as RoamSceneState;
      expect(officeScene.location.id).toBe("office");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("operator stays in room after leaving conversation or refreshing even past rest/routine time until time passes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-pin-npc-"));
    try {
      await seedPrivateRoomWorld(dir);
      const provider = new PrivateRoomTestProvider();

      // Start at 21:55 (5 minutes before default 22:00 rest time)
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 21 * 60 + 55, // 21:55
        },
      });

      // Chat turn advances clock +5m to 22:00 (Hana's default rest window)
      const turnRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", message: "Stay a moment." }),
      });
      expect(turnRes.status).toBe(200);

      // Leaving conversation / refreshing scene at 22:00: Hana MUST still be in office!
      const sceneAfterLeave = (await (
        await app.request("/api/world/scene")
      ).json()) as RoamSceneState;
      expect(sceneAfterLeave.clock.minuteOfDay).toBe(22 * 60);
      expect(sceneAfterLeave.presentNpcs.some((n) => n.characterId === "hana")).toBe(
        true
      );

      // Once explicit time passes (wait +30m), pin clears and Hana returns to her private room
      const afterWait = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 30 }),
        })
      ).json()) as RoamSceneState;
      expect(afterWait.presentNpcs.some((n) => n.characterId === "hana")).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/world/visit-room lets player visit off-duty or resting characters with knock check, and rejects on-duty", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-visit-room-"));
    try {
      await seedPrivateRoomWorld(dir);
      const provider = new PrivateRoomTestProvider();

      // 1. On-duty at 10:00 -> rejected with 400
      const onDutyApp = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 10 * 60,
        },
      });
      const onDutyRes = await onDutyApp.request("/api/world/visit-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      expect(onDutyRes.status).toBe(400);

      // 2. Off-duty at 19:00 (after 08:00-18:00 shift, before 22:00 rest) -> answered & enters room_hana
      const offDutyApp = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 19 * 60,
        },
      });
      const offDutyRes = await offDutyApp.request("/api/world/visit-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      expect(offDutyRes.status).toBe(200);
      const offDutyData = (await offDutyRes.json()) as {
        answered: boolean;
        scene?: RoamSceneState;
      };
      expect(offDutyData.answered).toBe(true);
      expect(offDutyData.scene?.location.id).toBe("room_hana");
      expect(
        offDutyData.scene?.presentNpcs.find((n) => n.characterId === "hana")
          ?.resting
      ).toBe(false);

      // 3. Resting at night (23:00): high RNG roll -> unanswered, low RNG roll -> answered
      let roll = 0.99;
      const nightApp = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 23 * 60,
          rng: () => roll,
        },
      });

      const missedRes = await nightApp.request("/api/world/visit-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      expect(missedRes.status).toBe(200);
      const missedData = (await missedRes.json()) as {
        answered: boolean;
        missedCallsTonight: number;
        scene?: RoamSceneState;
      };
      expect(missedData.answered).toBe(false);
      expect(missedData.missedCallsTonight).toBe(1);
      expect(missedData.scene).toBeUndefined();

      const stillOffice = (await (
        await nightApp.request("/api/world/scene")
      ).json()) as RoamSceneState;
      expect(stillOffice.location.id).toBe("office");
      expect(stillOffice.clock.minuteOfDay).toBe(23 * 60 + 2);

      roll = 0.01;
      const answeredRes = await nightApp.request("/api/world/visit-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      expect(answeredRes.status).toBe(200);
      const answeredData = (await answeredRes.json()) as {
        answered: boolean;
        missedCallsTonight: number;
        scene?: RoamSceneState;
      };
      expect(answeredData.answered).toBe(true);
      expect(answeredData.missedCallsTonight).toBe(0);
      expect(answeredData.scene?.location.id).toBe("room_hana");
      expect(
        answeredData.scene?.presentNpcs.some((n) => n.characterId === "hana")
      ).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
