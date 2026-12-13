import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenConversationResult, RoamSceneState } from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import type { LLMProvider } from "../src/providers/types.ts";

async function seedIncomingWorld(dir: string) {
  for (const [id, name, locId] of [
    ["texas", "Texas", "canteen"],
    ["ines", "Ines", "canteen"],
    ["exusiai", "Exusiai", "canteen"],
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
        defaultMood: { mood: "neutral", energy: 80, trust: 40, note: "" },
        routine: [
          {
            days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
            from: "08:00",
            to: "21:00",
            locationId: locId,
            base: "default",
          },
        ],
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
        slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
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

describe("Incoming PRTS Calls", () => {
  test("triggers with global 3h cooldown, max 2/day cap, respects DND, and supports answer/decline", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-incoming-"));
    try {
      await seedIncomingWorld(dir);
      let llmCalls = 0;
      let lastPrompt = "";
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          llmCalls += 1;
          lastPrompt = ctx.messages.map((m) => m.content).join("\n");
          return { rawText: '<beat face="happy">"Hey Doctor, got a minute?"</beat>' };
        },
        async summarize() {
          return "summary";
        },
        async testConnection() {
          return { ok: true, message: "ok" };
        },
      };

      // Deterministic rng = 0.05 (always passes < 0.30 roll when off cooldown)
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: {
          initialLocationId: "office",
          initialDay: 1,
          initialMinuteOfDay: 9 * 60, // 09:00
          rng: () => 0.05,
        },
      });

      // 1. DND ON suppresses incoming calls completely
      await app.request("/api/dnd", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dndEnabled: true }),
      });
      const dndWait = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 30 }),
        })
      ).json()) as RoamSceneState;
      expect(dndWait.incomingCall).toBeNull();
      expect(llmCalls).toBe(0);

      // 2. Turn DND OFF -> next wait triggers Call #1 (at 10:00), 0 LLM tokens used yet!
      await app.request("/api/dnd", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dndEnabled: false }),
      });
      const call1Scene = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 30 }),
        })
      ).json()) as RoamSceneState;
      expect(call1Scene.incomingCall).toBeDefined();
      expect(call1Scene.incomingCall?.characterId).toBeTruthy();
      expect(llmCalls).toBe(0);

      // 3. Decline clears banner with 0 LLM cost
      const declined = (await (
        await app.request("/api/world/incoming/decline", { method: "POST" })
      ).json()) as RoamSceneState;
      expect(declined.incomingCall).toBeNull();
      expect(llmCalls).toBe(0);

      // 4. Global 3-hour cooldown blocks another call 60m later (11:00)
      const cooldownWait = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 60 }),
        })
      ).json()) as RoamSceneState;
      expect(cooldownWait.incomingCall).toBeNull();

      // 5. After >= 180m total elapsed (wait +120m -> 13:00), Call #2 triggers from a different operator!
      const call2Scene = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 120 }),
        })
      ).json()) as RoamSceneState;
      expect(call2Scene.incomingCall).toBeDefined();
      expect(call2Scene.incomingCall?.characterId).not.toBe(
        call1Scene.incomingCall?.characterId
      );

      // 6. Answer Call #2 -> clears pending call & opens with [INCOMING_COMMS_CALL]
      const ansRes = await app.request("/api/world/incoming/answer", {
        method: "POST",
      });
      expect(ansRes.status).toBe(200);
      const ansData = (await ansRes.json()) as {
        incomingCall: { characterId: string };
        scene: RoamSceneState;
      };
      expect(ansData.scene.incomingCall).toBeNull();

      const openRes = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: ansData.incomingCall.characterId,
          isRemoteCall: true,
          isIncomingCall: true,
        }),
      });
      expect(openRes.status).toBe(200);
      const openData = (await openRes.json()) as OpenConversationResult;
      expect(openData.mode).toBe("opening");
      expect(openData.answered).toBe(true);
      expect(lastPrompt).toContain("[INCOMING_COMMS_CALL]");

      // 7. Max 2/day cap blocks Call #3 even after another +240m (17:00)
      const capWait = (await (
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 240 }),
        })
      ).json()) as RoamSceneState;
      expect(capWait.incomingCall).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
