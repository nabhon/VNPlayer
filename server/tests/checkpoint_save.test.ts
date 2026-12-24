import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RoamSceneState, SaveSlotSummary } from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import type { LLMProvider } from "../src/providers/types.ts";

async function seedWorld(dir: string) {
  const cDir = join(dir, "characters", "texas");
  await mkdir(join(cDir, "sprites", "base"), { recursive: true });
  await mkdir(join(cDir, "sprites", "face"), { recursive: true });
  await writeFile(
    join(cDir, "character.json"),
    JSON.stringify({
      id: "texas",
      name: "Texas",
      shortDescription: "Penguin Logistics courier.",
      attributes: {
        gender: "Female",
        race: "Lupo",
        species: "Lupo",
        age: "23",
        height: "161 cm",
        weight: "Unknown",
        eyeColor: "Amber",
        hairColor: "Black",
        hairStyle: "Short",
        likes: ["Pocky"],
        dislikes: ["Noise"],
        personality: "Calm.",
        speechStyle: "Brief.",
        backstory: "Courier.",
      },
      defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
      preferredRestTime: { from: "22:00", to: "06:00" },
      routine: [],
    })
  );
  await writeFile(join(cDir, "sprites", "base", "default.webp"), "x");
  await writeFile(join(cDir, "sprites", "face", "neutral.webp"), "x");

  for (const [id, name] of [
    ["office", "Doctor's Office"],
    ["bar", "Operator Bar"],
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
        temperature: 0.7,
        top_p: 0.95,
        min_p: 0.05,
        frequency_penalty: 0,
        presence_penalty: 0,
        max_tokens: 256,
      },
      context: {
        maxContextTokens: 8000,
        maxHistoryMessages: 12,
        autoSummarize: false,
        summarizeThreshold: 12,
        keepRecentMessages: 4,
      },
      blocks: [
        { id: "main_system", name: "Main", role: "system", enabled: true, content: "Rules." },
        { id: "chat_history", name: "History", role: "history", enabled: true, content: "" },
      ],
    })
  );
}

describe("Checkpoint Saves", () => {
  test("clones current state into a separate checkpoint without switching active slot and restores cleanly on load", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-checkpoint-"));
    try {
      await seedWorld(dir);
      let turnCounter = 0;
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn() {
          turnCounter++;
          return {
            rawText: `<beat face="neutral">"Reply #${turnCounter}."</beat><state mood="happy" trust_delta="5" morale_delta="0" note="Turn ${turnCounter}" />`,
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

      // Turn 1 before checkpoint
      const t1 = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "texas", message: "Before checkpoint", delivery: { mood: "worried" } }),
      });
      expect(t1.status).toBe(200);

      const listBefore = (await (await app.request("/api/saves")).json()) as {
        saves: SaveSlotSummary[];
        activeSaveId: string;
      };
      const originalActiveId = listBefore.activeSaveId;

      // Save checkpoint
      const cpRes = await app.request("/api/saves/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Before Bar Branch" }),
      });
      expect(cpRes.status).toBe(201);
      const cpData = (await cpRes.json()) as {
        save: SaveSlotSummary;
        activeSaveId: string;
      };
      expect(cpData.save.name).toBe("Before Bar Branch");
      expect(cpData.save.id).not.toBe(originalActiveId);
      // Active slot must stay on the original playthrough
      expect(cpData.activeSaveId).toBe(originalActiveId);

      // Keep playing on the original active save: move to bar & send Turn 2
      await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: "bar" }),
      });
      const t2 = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "texas", message: "After checkpoint" }),
      });
      expect(t2.status).toBe(200);

      const histAfterPlay = (await (
        await app.request("/api/chat/history/texas")
      ).json()) as { history: Array<{ rawText: string }>; characterState: { trust: number } };
      expect(histAfterPlay.history.length).toBe(4); // 2 user + 2 assistant
      expect(histAfterPlay.characterState.trust).toBe(20);

      // Now load the checkpoint and verify it restored the exact pre-branch state
      const loadRes = await app.request(
        `/api/saves/${encodeURIComponent(cpData.save.id)}/load`,
        { method: "POST" }
      );
      expect(loadRes.status).toBe(200);
      const loadData = (await loadRes.json()) as {
        save: SaveSlotSummary;
        scene: RoamSceneState;
      };
      expect(loadData.scene.location.id).toBe("office");
      expect(loadData.scene.clock.minuteOfDay).toBe(605);

      const histAtCheckpoint = (await (
        await app.request("/api/chat/history/texas")
      ).json()) as { history: Array<{ rawText: string }>; characterState: { trust: number } };
      expect(histAtCheckpoint.history.length).toBe(2); // only Turn 1!
      expect(histAtCheckpoint.history[0]!.rawText).toBe("Before checkpoint");
      expect(histAtCheckpoint.history[0]).toMatchObject({ delivery: { mood: "worried" } });
      expect(histAtCheckpoint.characterState.trust).toBe(15);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
