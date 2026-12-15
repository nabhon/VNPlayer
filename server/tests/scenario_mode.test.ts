import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  GroupTurnResult,
  OpenConversationResult,
  RoamSceneState,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import type { LLMProvider } from "../src/providers/types.ts";

async function seedScenarioWorld(dir: string) {
  for (const [id, name] of [
    ["texas", "Texas"],
    ["ines", "Ines"],
  ]) {
    const cDir = join(dir, "characters", id);
    await mkdir(join(cDir, "sprites", "base"), { recursive: true });
    await mkdir(join(cDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(cDir, "character.json"),
      JSON.stringify({
        id,
        name,
        shortDescription: `${name} desc`,
        attributes: {
          gender: "Female",
          race: "Lupo",
          species: "Lupo",
          age: "22",
          height: "161 cm",
          weight: "Unknown",
          eyeColor: "Amber",
          hairColor: "Black",
          hairStyle: "Short",
          likes: [],
          dislikes: [],
          personality: "Calm.",
          speechStyle: "Direct.",
          backstory: "Operator.",
        },
        defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
        preferredRestTime: { from: "22:00", to: "06:00" },
        routine: [],
      })
    );
    await writeFile(join(cDir, "sprites", "base", "default.webp"), "x");
    await writeFile(join(cDir, "sprites", "face", "neutral.webp"), "x");
  }

  for (const [id, name] of [
    ["office", "Doctor's Office"],
    ["canteen", "Canteen"],
  ]) {
    const lDir = join(dir, "locations", id);
    await mkdir(lDir, { recursive: true });
    await writeFile(
      join(lDir, "location.json"),
      JSON.stringify({
        id,
        name,
        description: `${name}.`,
        background: `${id}.png`,
        slots: [
          { id: "s1", xPercent: 30, yPercent: 60, scale: 1, zIndex: 1 },
          { id: "s2", xPercent: 70, yPercent: 60, scale: 1, zIndex: 2 },
        ],
      })
    );
    await writeFile(join(lDir, `${id}.png`), "x");
  }

  await mkdir(join(dir, "presets"), { recursive: true });
  await writeFile(
    join(dir, "presets", "arknights.json"),
    JSON.stringify({
      id: "arknights",
      name: "Arknights",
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
      context: {
        maxContextTokens: 16000,
        maxHistoryMessages: 12,
        autoSummarize: false,
        summarizeThreshold: 12,
        keepRecentMessages: 4,
      },
      blocks: [
        { id: "main_system", name: "Main", role: "system", enabled: true, content: "Static rules." },
        { id: "chat_history", name: "History", role: "history", enabled: true, content: "" },
      ],
    })
  );
}

describe("Scenario Mode", () => {
  test("jumps to same day or next day when targetTime < now, locks operators from routines, injects prompt, and releases on end", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-scenario-"));
    try {
      await seedScenarioWorld(dir);
      const capturedPrompts: string[] = [];
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          capturedPrompts.push(ctx.messages.map((m) => m.content).join("\n"));
          return {
            rawText:
              '<beat face="neutral">"We have an urgent situation here."</beat><state mood="focused" trust_delta="0" morale_delta="-1" note="Scenario active" />',
          };
        },
        async summarize() {
          return "summary";
        },
        async testConnection() {
          return { ok: true, message: "ok" };
        },
      };

      // Start at Day 1, 14:00 (840) in office
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 14 * 60,
        },
      });

      // 1. Start scenario at 23:30 (same day, during operators' 22:00-06:00 rest window!)
      const start1 = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetTime: "23:30",
          locationId: "canteen",
          characterIds: ["texas", "ines"],
          prompt: "Emergency late-night Catastrophe briefing over coffee.",
        }),
      });
      expect(start1.status).toBe(200);
      const scene1 = (await start1.json()) as RoamSceneState;
      expect(scene1.clock.day).toBe(1);
      expect(scene1.clock.formattedTime).toBe("23:30");
      expect(scene1.location.id).toBe("canteen");
      expect(scene1.activeScenario?.prompt).toContain("Catastrophe briefing");
      // Both operators are present despite 23:30 being their rest window!
      expect(scene1.presentNpcs.some((n) => n.characterId === "texas")).toBe(true);
      expect(scene1.presentNpcs.some((n) => n.characterId === "ines")).toBe(true);

      // 2. Group scenario opening injects [Active Scenario Mode] and does not advance clock
      const groupOpenRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas", "ines"],
          targetSpeakerId: "texas",
          isScenarioOpening: true,
          message: "[SCENARIO_OPENING] Start the emergency briefing.",
        }),
      });
      expect(groupOpenRes.status).toBe(200);
      const groupOpen = (await groupOpenRes.json()) as GroupTurnResult;
      expect(groupOpen.turns.length).toBeGreaterThanOrEqual(1);
      expect(capturedPrompts[0]).toContain("[Active Scenario Mode]");
      expect(capturedPrompts[0]).toContain("Catastrophe briefing");

      // 3. Even if time passes (+15m to 23:45), scenario lock keeps both operators in canteen!
      const waitRes = await app.request("/api/world/wait", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minutes: 15 }),
      });
      const waitScene = (await waitRes.json()) as RoamSceneState;
      expect(waitScene.presentNpcs.some((n) => n.characterId === "texas")).toBe(true);
      expect(waitScene.presentNpcs.some((n) => n.characterId === "ines")).toBe(true);

      // 4. End scenario -> lock released, operators return to private rooms (since it's 23:45)
      const endRes = await app.request("/api/world/scenario/end", {
        method: "POST",
      });
      expect(endRes.status).toBe(200);
      const endedScene = (await endRes.json()) as RoamSceneState;
      expect(endedScene.activeScenario).toBeNull();
      expect(endedScene.presentNpcs.some((n) => n.characterId === "texas")).toBe(false);
      expect(endedScene.presentNpcs.some((n) => n.characterId === "ines")).toBe(false);

      // 5. Starting a scenario at 09:00 when current time is 23:45 -> advances to NEXT DAY (Day 2)
      const start2 = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetTime: "09:00",
          locationId: "office",
          characterIds: ["texas"],
          prompt: "Morning mission debrief.",
        }),
      });
      expect(start2.status).toBe(200);
      const scene2 = (await start2.json()) as RoamSceneState;
      expect(scene2.clock.day).toBe(2);
      expect(scene2.clock.formattedTime).toBe("09:00");
      expect(scene2.location.id).toBe("office");
      expect(scene2.presentNpcs.some((n) => n.characterId === "texas")).toBe(true);

      // Solo scenario opening via /api/chat/open with scenarioPrompt
      const openRes = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "texas",
          forceOpening: true,
          scenarioPrompt: "Morning mission debrief.",
        }),
      });
      expect(openRes.status).toBe(200);
      const openData = (await openRes.json()) as OpenConversationResult;
      expect(openData.mode).toBe("opening");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/chat/choices returns 3 distinct player options without mutating clock or chat history", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-choices-"));
    try {
      await seedScenarioWorld(dir);
      let capturedSys = "";
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn() {
          return { rawText: '<beat face="neutral">"Hello."</beat>' };
        },
        async summarize(messages) {
          capturedSys = messages[0]?.content ?? "";
          return '```json\n["Of course.", "Let me check the report first.", "Hold on, something feels off."]\n```';
        },
        async testConnection() {
          return { ok: true, message: "ok" };
        },
      };

      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 600,
        },
      });

      const res = await app.request("/api/chat/choices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "texas" }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { choices: string[] };
      expect(data.choices).toEqual([
        "Of course.",
        "Let me check the report first.",
        "Hold on, something feels off.",
      ]);
      expect(capturedSys).toContain("3 distinct, concise visual novel dialogue choices");

      // Clock and chat history must remain completely untouched
      const scene = (await (await app.request("/api/world/scene")).json()) as RoamSceneState;
      expect(scene.clock.minuteOfDay).toBe(600);
      const hist = (await (
        await app.request("/api/chat/history/texas")
      ).json()) as { history: unknown[] };
      expect(hist.history.length).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("2-character scenario opening caps beats to 2 per speaker and prevents A->B->A->B chaining", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-scenario-chain-"));
    try {
      await seedScenarioWorld(dir);
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          const other = ctx.character.id === "texas" ? "Ines" : "Texas";
          // Always emit 3 beats and mention the other character to try triggering follow-ups
          return {
            rawText: [
              `<beat face="neutral">"Hey ${other}, look at this."</beat>`,
              `<beat face="neutral">"We should check the corridor."</beat>`,
              `<beat face="neutral">"Right now."</beat>`,
            ].join(""),
          };
        },
      };

      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 600,
        },
      });

      await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "canteen",
          characterIds: ["texas", "ines"],
          targetTime: "20:00",
          prompt: "Late-night briefing.",
        }),
      });

      const openRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas", "ines"],
          targetSpeakerId: "texas",
          isScenarioOpening: true,
          message: "[SCENARIO_OPENING] Begin.",
        }),
      });
      expect(openRes.status).toBe(200);
      const openData = (await openRes.json()) as GroupTurnResult;
      // Each of the 2 participants speaks at most once, with <= 2 beats each (max 4 beats total)
      expect(openData.turns.length).toBe(2);
      expect(openData.turns[0]!.speakerCharacterId).toBe("texas");
      expect(openData.turns[1]!.speakerCharacterId).toBe("ines");
      expect(openData.turns[0]!.beats.length).toBe(2);
      expect(openData.turns[1]!.beats.length).toBe(2);

      // Regular scenario turn also stops after each participant speaks once (max 2 turns, not 4)
      const turnRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas", "ines"],
          targetSpeakerId: "texas",
          message: "What's the plan?",
        }),
      });
      expect(turnRes.status).toBe(200);
      const turnData = (await turnRes.json()) as GroupTurnResult;
      expect(turnData.turns.length).toBe(2);
      expect(turnData.turns[0]!.speakerCharacterId).toBe("texas");
      expect(turnData.turns[1]!.speakerCharacterId).toBe("ines");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
