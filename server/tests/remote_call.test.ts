import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterRuntimeState,
  ChatTurnResult,
  LoadedCharacter,
  LoadedLocation,
  OpenConversationResult,
  RoamSceneState,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { createClock } from "../src/engine/clock.ts";
import { parseTagTurn, parseToolTurn } from "../src/engine/parser.ts";
import { buildPromptMessages, DEFAULT_CONTEXT_SETTINGS } from "../src/engine/prompt.ts";
import { computeCallPickupChance } from "../src/engine/worldState.ts";
import { ConfigManager } from "../src/engine/configManager.ts";
import type {
  LLMProvider,
  ProviderTurnContext,
  ProviderTurnOutput,
} from "../src/providers/types.ts";

class RemoteCallTestProvider implements LLMProvider {
  readonly kind = "test-remote";
  readonly model = "test-remote-v1";
  lastCtx: ProviderTurnContext | null = null;
  callCount = 0;

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    this.lastCtx = ctx;
    this.callCount += 1;
    const msgLower = ctx.playerMessage.toLowerCase();

    if (ctx.isRemoteCall && msgLower.includes("come over")) {
      return {
        rawText: [
          `<beat face="happy">*${ctx.character.name} nods on the holo-feed.* "Alright, give me ten minutes."</beat>`,
          `<come_over reason="On my way to ${ctx.location.name}." />`,
          `<state mood="happy" trust_delta="1" />`,
        ].join("\n"),
      };
    }

    if (ctx.playerMessage.startsWith("[CHARACTER_ARRIVED]")) {
      return {
        rawText: `<beat face="happy">*${ctx.character.name} steps through the doorway.* "Made it here in person, Doctor."</beat>`,
      };
    }

    return {
      rawText: `<beat face="neutral">*${ctx.character.name} answers the comms link.* "Loud and clear, Doctor."</beat>`,
    };
  }

  async summarize() {
    return "- Summary";
  }

  async testConnection() {
    return { ok: true, message: "ok" };
  }
}

async function seedWorld(dir: string) {
  const charDir = join(dir, "characters", "hana");
  await mkdir(join(charDir, "sprites", "base"), { recursive: true });
  await mkdir(join(charDir, "sprites", "face"), { recursive: true });
  await writeFile(
    join(charDir, "character.json"),
    JSON.stringify({
      id: "hana",
      name: "Hana Sato",
      shortDescription: "Field operator",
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
      defaultMood: { mood: "calm", energy: 80, trust: 30, note: "On duty" },
      routine: [
        {
          days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
          from: "00:00",
          to: "23:59",
          locationId: "dorm",
          base: "default",
        },
      ],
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

  for (const loc of [
    { id: "office", name: "Command Office", isRestLocation: false },
    { id: "dorm", name: "Dormitory", isRestLocation: true },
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
        slots: [
          { id: "slot_1", xPercent: 50, yPercent: 65, scale: 1, zIndex: 1 },
        ],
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
        temperature: 0.8,
        top_p: 0.95,
        min_p: 0.05,
        frequency_penalty: 0,
        presence_penalty: 0,
        max_tokens: 512,
      },
      blocks: [
        {
          id: "system_prompt",
          name: "System",
          role: "system",
          enabled: true,
          content: "You are {{char}} talking to {{user}} at {{locationName}}.",
        },
        {
          id: "chat_history",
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

describe("Remote Call, Night Pickup Rolls, & Come-Over Feature", () => {
  test("computeCallPickupChance returns 1 in daytime and decreases as night gets later", () => {
    const baseState: CharacterRuntimeState = {
      characterId: "hana",
      mood: "calm",
      energy: 80,
      trust: 30,
      statusNote: "",
      currentBase: "default",
      currentFace: "neutral",
      lastInteractedDay: null,
      lastInteractedMinute: null,
      restingLocationId: null,
    };

    expect(computeCallPickupChance(createClock(1, 0, 600), baseState, 0)).toBe(1); // 10:00 morning
    expect(computeCallPickupChance(createClock(1, 0, 1080), baseState, 0)).toBe(1); // 18:00 evening

    const at2130 = computeCallPickupChance(createClock(1, 0, 1290), baseState, 0);
    const at0030 = computeCallPickupChance(createClock(2, 1, 30), baseState, 0);
    const at0400 = computeCallPickupChance(createClock(2, 1, 240), baseState, 0);

    expect(at2130).toBeGreaterThan(at0030);
    expect(at0030).toBeGreaterThan(at0400);
    expect(at0400).toBeGreaterThanOrEqual(0.1);

    const restingAt2130 = computeCallPickupChance(
      createClock(1, 0, 1290),
      { ...baseState, restingLocationId: "dorm" },
      0
    );
    expect(restingAt2130).toBeLessThan(at2130);

    const highTrustAt0030 = computeCallPickupChance(
      createClock(2, 1, 30),
      { ...baseState, trust: 120 },
      0
    );
    expect(highTrustAt0030).toBeGreaterThan(at0030);
  });

  test("parser handles <come_over> and agreeToComeOver only during remote calls", () => {
    const char = {
      id: "hana",
      name: "Hana",
      availableBases: ["default"],
      availableFaces: ["neutral", "happy"],
    } as unknown as LoadedCharacter;
    const locs = [
      { id: "office", name: "Command Office" },
      { id: "dorm", name: "Dormitory" },
    ] as unknown as LoadedLocation[];

    const remoteTag = parseTagTurn(
      `<beat face="happy">"On my way."</beat><come_over reason="Heading over now." /><move location="dorm" />`,
      char,
      "default",
      3,
      "neutral",
      locs,
      "office",
      true
    );
    expect(remoteTag.comeOverSuggestion).toEqual({
      characterId: "hana",
      targetLocationId: "office",
      targetLocationName: "Command Office",
      reason: "Heading over now.",
    });
    expect(remoteTag.moveSuggestion).toBeUndefined();

    // Face-to-face ignores <come_over> and parses <move>
    const localTag = parseTagTurn(
      `<beat face="happy">"Let's go."</beat><come_over reason="Ignored" /><move location="dorm" />`,
      char,
      "default",
      3,
      "neutral",
      locs,
      "office",
      false
    );
    expect(localTag.comeOverSuggestion).toBeUndefined();
    expect(localTag.moveSuggestion?.locationId).toBe("dorm");

    // Tool mode
    const remoteTool = parseToolTurn(
      {
        beats: [{ face: "happy", dialogue: "Coming!" }],
        agreeToComeOver: { reason: "See you soon." },
        suggestMove: { locationId: "dorm" },
      },
      char,
      "default",
      3,
      "neutral",
      locs,
      "office",
      true
    );
    expect(remoteTool.comeOverSuggestion?.targetLocationId).toBe("office");
    expect(remoteTool.comeOverSuggestion?.reason).toBe("See you soon.");
    expect(remoteTool.moveSuggestion).toBeUndefined();
  });

  test("prompt builder enforces long-distance constraints and omits physical nearby NPCs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-call-prompt-"));
    try {
      await seedWorld(dir);
      const cfg = new ConfigManager({ dataRoot: dir });
      const preset = await cfg.getActivePreset();
      const char = {
        id: "hana",
        name: "Hana",
        shortDescription: "Operator",
        availableBases: ["default"],
        availableFaces: ["neutral"],
        attributes: {
          gender: "Female",
          species: "Human",
          age: "20",
          height: "165cm",
          weight: "52kg",
          eyeColor: "Amber",
          hairColor: "Brown",
          hairStyle: "Long",
          likes: [],
          dislikes: [],
          personality: "Calm",
          speechStyle: "Polite",
          backstory: "Test",
        },
        defaultMood: { mood: "calm", energy: 80, trust: 30, note: "" },
        routine: [],
      } as unknown as LoadedCharacter;
      const office = {
        id: "office",
        name: "Command Office",
        description: "Office",
        background: "office.webp",
        backgroundUrl: "/api/assets/locations/office/office.webp",
        slots: [],
      } as unknown as LoadedLocation;
      const state: CharacterRuntimeState = {
        characterId: "hana",
        mood: "calm",
        energy: 80,
        trust: 30,
        statusNote: "",
        currentBase: "default",
        currentFace: "neutral",
        lastInteractedDay: null,
        lastInteractedMinute: null,
      };

      const input: Parameters<typeof buildPromptMessages>[0] = {
        preset,
        character: char,
        characterState: state,
        location: office,
        clock: createClock(1, 0, 1380), // 23:00 night
        nearbyNpcs: [
          {
            characterId: "other",
            name: "Amiya",
            base: "default",
            face: "neutral",
            availableBases: ["default"],
            availableFaces: ["neutral"],
            spriteScale: 1,
            spriteOffsetX: 0,
            spriteOffsetY: 0,
            mood: "calm",
            slot: { id: "s1", xPercent: 50, yPercent: 50, scale: 1, zIndex: 1 },
          },
        ],
        history: [],
        memory: { characterId: "hana", summary: "", lastSummarizedMsgId: 0 },
        playerMessage: "Can you come over?",
        isRemoteCall: true,
        characterLocationId: "dorm",
        characterLocationName: "Dormitory",
        priorMissedCallsTonight: 2,
      };
      const built = buildPromptMessages(input);
      for (const controlMode of ["tags", "tools"] as const) {
        const tight = buildPromptMessages({
          ...input, isRemoteCall: false, delivery: { mood: "sad", expression: "forced_smile" },
          responseLanguage: "th", playerMessage: "ไม่เป็นไร",
          preset: { ...preset, controlMode,
            context: { ...DEFAULT_CONTEXT_SETTINGS, ...preset.context, maxContextTokens: 1024 },
            blocks: [...preset.blocks, { id: "late", role: "system", name: "Late", enabled: true,
              content: "The player usually sounds cheerful." }] },
          history: [{ id: 1, characterId: "hana", role: "user", locationId: "office",
            day: 1, formattedTime: "08:15", rawText: "Earlier conversation ".repeat(5000) }],
        });
        expect(tight.trimmedHistoryCount).toBe(1);
        expect(tight.messages.at(-1)?.content).toContain("Expression: Forced smile");
        expect(tight.messages.some(m => m.content.includes("usually sounds cheerful"))).toBe(true);
        expect(tight.messages.some(m => m.role === "user" && m.content.includes("Tone: Sad")
          && m.content.endsWith("ไม่เป็นไร"))).toBe(true);
      }

      const joined = built.messages.map((m) => m.content).join("\n");
      expect(joined).toContain("[Long-Distance Comms Call Active]");
      expect(joined).toContain("mobile PRTS comms / phone call");
      expect(joined).toContain("NOT face-to-face and NOT a physical hologram projector");
      expect(joined).toContain("Dormitory");
      expect(joined).toContain("<come_over");
      expect(joined).toContain('<move location="dorm"');
      expect(joined).toContain("calling you 2 time(s) tonight");
      expect(joined).not.toContain("[People Nearby in Command Office]");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("night call misses track across midnight, pass into pickup greeting, and reset at morning", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-call-night-"));
    try {
      await seedWorld(dir);
      const provider = new RemoteCallTestProvider();
      // First 2 rolls return 0.99 (miss), 3rd roll returns 0.01 (pickup)
      const rolls = [0.99, 0.99, 0.01];
      let rollIdx = 0;

      const app = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 1437, // 23:57 Day 1
          rng: () => rolls[rollIdx++] ?? 0.01,
        },
        provider,
      });

      // Attempt 1 at 23:57 -> misses (+2m -> 23:59)
      const res1 = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", isRemoteCall: true }),
      });
      const data1 = (await res1.json()) as OpenConversationResult;
      expect(data1.mode).toBe("missed");
      expect(data1.answered).toBe(false);
      expect(data1.missedCallsTonight).toBe(1);
      expect(provider.callCount).toBe(0);

      // Attempt 2 at 23:59 -> misses (+2m -> 00:01 Day 2, same night!)
      const res2 = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", isRemoteCall: true }),
      });
      const data2 = (await res2.json()) as OpenConversationResult;
      expect(data2.mode).toBe("missed");
      expect(data2.missedCallsTonight).toBe(2);
      expect(data2.clock.day).toBe(2);

      // Tracker reports missedCallsTonight = 2
      const dirRes = await app.request("/api/world/characters");
      const dirData = (await dirRes.json()) as {
        characters: Array<{ characterId: string; missedCallsTonight?: number }>;
      };
      expect(dirData.characters[0]?.missedCallsTonight).toBe(2);

      // Attempt 3 at 00:01 Day 2 -> picked up! Greeting generated with 2 prior missed calls
      const res3 = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", isRemoteCall: true }),
      });
      const data3 = (await res3.json()) as OpenConversationResult;
      expect(data3.mode).toBe("opening");
      expect(data3.answered).toBe(true);
      expect(data3.priorMissedCallsTonight).toBe(2);
      expect(data3.beats.length).toBeGreaterThan(0);
      expect(provider.callCount).toBe(1);
      expect(provider.lastCtx?.playerMessage).toContain("2 time(s) tonight");

      // Calling again immediately STILL generates a fresh greeting (no 90m resume bypass)
      const res4 = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", isRemoteCall: true }),
      });
      const data4 = (await res4.json()) as OpenConversationResult;
      expect(data4.mode).toBe("opening");
      expect(provider.callCount).toBe(2);

      // Sleep resets missed calls in morning
      await app.request("/api/world/sleep", { method: "POST" });
      const dirMorning = await app.request("/api/world/characters");
      const dirMorningData = (await dirMorning.json()) as {
        characters: Array<{ characterId: string; missedCallsTonight?: number }>;
      };
      expect(dirMorningData.characters[0]?.missedCallsTonight).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("come-over agreement -> summon -> arrival talk transitions character to player's location", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-call-summon-"));
    try {
      await seedWorld(dir);
      const provider = new RemoteCallTestProvider();
      const app = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 600, // 10:00 morning
        },
        provider,
      });

      // Initially Hana is in dorm, NOT in office
      const initialScene = (await (
        await app.request("/api/world/scene")
      ).json()) as RoamSceneState;
      expect(initialScene.presentNpcs.some((n) => n.characterId === "hana")).toBe(
        false
      );

      // Ask Hana to come over during remote call
      const turnRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Could you come over to Command Office?",
          delivery: { mood: "playful", expression: "glare" },
          isRemoteCall: true,
        }),
      });
      const turnData = (await turnRes.json()) as ChatTurnResult;
      const callPrompt = turnData.debug!.messages.map(m => m.content).join(" ");
      expect(callPrompt).toContain("light, teasing tone");
      expect(callPrompt).not.toContain("hard, confrontational stare");
      expect(turnData.comeOverSuggestion?.targetLocationId).toBe("office");
      expect(turnData.comeOverSuggestion?.reason).toContain("Command Office");

      // Player confirms -> POST /api/world/summon brings Hana to office (+10m)
      const summonRes = await app.request("/api/world/summon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      const summonedScene = (await summonRes.json()) as RoamSceneState;
      expect(summonedScene.presentNpcs.some((n) => n.characterId === "hana")).toBe(
        true
      );
      expect(summonedScene.clock.minuteOfDay).toBe(615); // 600 + 5m turn + 10m summon

      // Arrival talk generates face-to-face greeting
      const arriveRes = await app.request("/api/chat/arrive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana" }),
      });
      const arriveData = (await arriveRes.json()) as OpenConversationResult;
      expect(arriveData.mode).toBe("arrival");
      expect(arriveData.beats[0]?.dialogue).toContain("in person");
      expect(provider.lastCtx?.isRemoteCall).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("remote call allows <move> to operator's current public sector so player can go meet them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-call-meetup-"));
    try {
      await seedWorld(dir);
      // Make dorm non-adjacent to office to verify remote meetup bypasses 1-hop adjacency
      await writeFile(
        join(dir, "locations", "office", "location.json"),
        JSON.stringify({
          id: "office",
          name: "Command Office",
          description: "Command Office.",
          background: "bg.webp",
          connectedLocationIds: ["hallway"],
          slots: [{ id: "s1", xPercent: 50, yPercent: 50, scale: 1, zIndex: 1 }],
        }),
        "utf-8"
      );

      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn() {
          return {
            rawText:
              '<beat face="happy">"Sure, come on down to the Dormitory. I am here now."</beat><move location="dorm" reason="Meet me at the Dormitory" /><state mood="happy" trust_delta="1" morale_delta="0" note="Waiting at Dormitory" />',
          };
        },
        async summarize() {
          return "summary";
        },
        async testConnection() {
          return { ok: true, message: "ok" };
        },
      };

      const app = createApp({
        dataRoot: dir,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 600, // 10:00
        },
        provider,
      });

      // Player asks to go meet Hana at her current public sector (dorm)
      const turnRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Can I come over to the Dormitory to meet you?",
          isRemoteCall: true,
        }),
      });
      const turnData = (await turnRes.json()) as ChatTurnResult;
      expect(turnData.comeOverSuggestion).toBeUndefined();
      expect(turnData.moveSuggestion?.locationId).toBe("dorm");

      // Player accepts -> POST /api/world/move relocates player to dorm even though non-adjacent
      const moveRes = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetLocationId: "dorm",
          companionCharacterIds: ["hana"],
        }),
      });
      expect(moveRes.status).toBe(200);
      const nextScene = (await moveRes.json()) as RoamSceneState;
      expect(nextScene.location.id).toBe("dorm");
      expect(nextScene.presentNpcs.some((n) => n.characterId === "hana")).toBe(true);

      // Unrelated public sector should still be rejected during a remote call
      const unrelated = parseTagTurn(
        '<beat face="neutral">"Let us meet somewhere else."</beat><move location="office" reason="unrelated" />',
        {
          id: "hana",
          name: "Hana",
          availableBases: ["default"],
          availableFaces: ["neutral"],
        } as unknown as LoadedCharacter,
        "default",
        3,
        "neutral",
        [
          { id: "office", name: "Command Office", isPrivateRoom: false } as LoadedLocation,
          { id: "dorm", name: "Dormitory", isPrivateRoom: false } as LoadedLocation,
          { id: "cafe", name: "Cafeteria", isPrivateRoom: false } as LoadedLocation,
        ],
        "cafe",
        true,
        "dorm"
      );
      expect(unrelated.moveSuggestion).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
