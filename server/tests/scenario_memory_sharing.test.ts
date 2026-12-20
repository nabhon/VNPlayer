import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MemoryEntry } from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { DatabaseRepository } from "../src/db/repository.ts";
import type { LLMProvider } from "../src/providers/types.ts";

async function seedWorld(dir: string, summarizeThreshold = 12) {
  for (const [id, name] of [
    ["amiya", "Amiya"],
    ["savage", "Savage"],
  ]) {
    const cDir = join(dir, "characters", id);
    await mkdir(join(cDir, "sprites", "base"), { recursive: true });
    await mkdir(join(cDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(cDir, "character.json"),
      JSON.stringify({
        id,
        name,
        shortDescription: `${name} operator`,
        attributes: {
          gender: "Female",
          race: "Cautus",
          species: "Cautus",
          age: "Unknown",
          height: "155 cm",
          weight: "Unknown",
          eyeColor: "Blue",
          hairColor: "Brown",
          hairStyle: "Medium",
          likes: [],
          dislikes: [],
          personality: "Warm and attentive.",
          speechStyle: "Natural.",
          backstory: "Rhodes Island operator.",
        },
        defaultMood: { mood: "neutral", energy: 80, trust: 50, note: "" },
        preferredRestTime: { from: "22:00", to: "06:00" },
        routine: [],
      })
    );
    await writeFile(join(cDir, "sprites", "base", "default.webp"), "x");
    await writeFile(join(cDir, "sprites", "face", "neutral.webp"), "x");
  }

  const lDir = join(dir, "locations", "canteen");
  await mkdir(lDir, { recursive: true });
  await writeFile(
    join(lDir, "location.json"),
    JSON.stringify({
      id: "canteen",
      name: "Canteen",
      description: "Dining hall.",
      background: "canteen.png",
      slots: [
        { id: "s1", xPercent: 30, yPercent: 60, scale: 1, zIndex: 1 },
        { id: "s2", xPercent: 70, yPercent: 60, scale: 1, zIndex: 2 },
      ],
    })
  );
  await writeFile(join(lDir, "canteen.png"), "x");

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
        max_tokens: 512,
      },
      context: {
        maxContextTokens: 16000,
        maxHistoryMessages: 24,
        autoSummarize: true,
        summarizeThreshold,
        keepRecentMessages: 2,
        enableMemoryRecall: true,
        maxRecalledMemories: 3,
      },
      blocks: [
        { id: "main_system", name: "Main", role: "system", enabled: true, content: "You are {{char}}." },
        { id: "timeline_memory", name: "Mem", role: "system", enabled: true, content: "{{memorySummary}}" },
        { id: "chat_history", name: "History", role: "history", enabled: true, content: "" },
      ],
    })
  );
}

describe("Scenario & Narrator Memory Retention and 3rd-Person Sharing", () => {
  test("injects asymmetric 1-on-1 history per speaker in Narrator mode and allows 3rd-person talk about Doctor", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-scmem-"));
    try {
      await seedWorld(dir, 12);
      const promptsBySpeaker: Record<string, string[]> = { amiya: [], savage: [] };
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          promptsBySpeaker[ctx.character.id]!.push(
            ctx.messages.map((m) => m.content).join("\n")
          );
          if (ctx.character.id === "amiya") {
            return {
              rawText:
                '<beat face="neutral">"Doctor actually promised to listen to my violin practice later."</beat><next speaker="savage" /><state mood="happy" trust_delta="0" morale_delta="0" note="Chatting with Savage" />',
            };
          }
          return {
            rawText:
              '<beat face="neutral">"Really? Doctor just helped me test a carrot stew recipe earlier."</beat><next speaker="user" /><state mood="happy" trust_delta="0" morale_delta="0" note="Chatting with Amiya" />',
          };
        },
        async summarize() {
          return "- Summary";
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
          initialLocationId: "canteen",
          initialDay: 1,
          initialMinuteOfDay: 600,
        },
      });

      // 1-on-1 with Amiya (unsummarized)
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "amiya",
          message: "I will definitely come listen to your violin recital tonight.",
        }),
      });

      // 1-on-1 with Savage (unsummarized)
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "savage",
          message: "That Rim Billiton carrot stew you cooked was amazing.",
        }),
      });

      // Start 2-character Narrator scenario
      const startRes = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "canteen",
          characterIds: ["amiya", "savage"],
          targetTime: "12:00",
          prompt: "Amiya and Savage catch up over tea and talk about how Doctor has been doing.",
          mode: "narrator",
        }),
      });
      expect(startRes.status).toBe(200);

      // Run Narrator group turn (Amiya -> auto-chains to Savage)
      const turnRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["amiya", "savage"],
          targetSpeakerId: "amiya",
          message: "Amiya pours two cups of tea and smiles.",
        }),
      });
      expect(turnRes.status).toBe(200);

      // Amiya sees her own private 1-on-1 history (violin) and NOT Savage's (carrot stew)
      const amiyaNarratorPrompt = promptsBySpeaker.amiya.at(-1)!;
      expect(amiyaNarratorPrompt).toContain("[Your Recent Private History with Doctor");
      expect(amiyaNarratorPrompt).toContain("violin recital");
      expect(amiyaNarratorPrompt).not.toContain("carrot stew");
      expect(amiyaNarratorPrompt).toContain("talk ABOUT Doctor in the third person");

      // Savage sees her own private 1-on-1 history (carrot stew) and NOT Amiya's private 1-on-1 message
      const savageNarratorPrompt = promptsBySpeaker.savage.at(-1)!;
      expect(savageNarratorPrompt).toContain("[Your Recent Private History with Doctor");
      expect(savageNarratorPrompt).toContain("carrot stew");
      expect(savageNarratorPrompt).not.toContain("violin recital");

      // /group/continue ALSO injects personal 1-on-1 history
      const contRes = await app.request("/api/chat/group/continue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["amiya", "savage"],
          targetSpeakerId: "amiya",
        }),
      });
      expect(contRes.status).toBe(200);
      expect(promptsBySpeaker.amiya.at(-1)!).toContain("violin recital");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("group auto-summarization does not overwrite 1-on-1 lastSummarizedMsgId and Participant Scenarios save memories on end", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-watermark-"));
    try {
      await seedWorld(dir, 4); // low threshold so group auto-summarizes quickly
      const capturedAmiyaPrompts: string[] = [];
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          if (ctx.character.id === "amiya") {
            capturedAmiyaPrompts.push(ctx.messages.map((m) => m.content).join("\n"));
          }
          return {
            rawText: `<beat face="neutral">"Understood."</beat><next speaker="user" /><state mood="calm" trust_delta="0" morale_delta="0" note="Ok" />`,
          };
        },
        async summarize() {
          return "- Consolidated group summary.";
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
          initialLocationId: "canteen",
          initialDay: 1,
          initialMinuteOfDay: 600,
        },
      });

      // 1-on-1 turn with Amiya (2 msgs < threshold 4 -> unsummarized)
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "amiya",
          message: "Keep the secret lantern key safe for me.",
        }),
      });

      // Start 2-character Participant Scenario and run 3 turns (6 group msgs >= threshold 4 -> triggers group auto-summarize)
      await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "canteen",
          characterIds: ["amiya", "savage"],
          targetTime: "12:00",
          prompt: "Planning the weekend logistics supply run together.",
          mode: "participant",
        }),
      });
      for (const msg of ["Let's review the crates.", "Check the medical boxes.", "All set."]) {
        await app.request("/api/chat/group/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            participantIds: ["amiya", "savage"],
            targetSpeakerId: "amiya",
            message: msg,
          }),
        });
      }

      // End Participant Scenario -> saves scenario memory entry for both operators
      const endRes = await app.request("/api/world/scenario/end", { method: "POST" });
      expect(endRes.status).toBe(200);

      const savageMem = (await (
        await app.request("/api/chat/memory/savage")
      ).json()) as { entries: MemoryEntry[] };
      expect(savageMem.entries.some((e) => e.content.includes("logistics supply run"))).toBe(true);

      // Return to 1-on-1 with Amiya -> earlier unsummarized 1-on-1 message ("secret lantern key") MUST still be visible!
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "amiya",
          message: "How are things now?",
        }),
      });
      expect(capturedAmiyaPrompts.at(-1)!).toContain("secret lantern key");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("searchMemories supports Thai unspaced queries via non-ASCII n-gram fallback", () => {
    const db = openDatabase(":memory:");
    try {
      const repo = new DatabaseRepository(db);
      repo.createSave({
        id: "save_th",
        name: "Thai Test",
        playerName: "Doctor",
        currentLocationId: "canteen",
        day: 1,
        weekdayIndex: 0,
        minuteOfDay: 600,
      });

      repo.addMemoryEntry({
        saveId: "save_th",
        characterId: "amiya",
        day: 1,
        locationId: "canteen",
        participants: "Doctor, Amiya",
        content: "ด็อกเตอร์ชวนไปกินกาแฟเย็นที่โรงอาหารและสัญญาว่าจะมาฟังไวโอลิน",
      });
      repo.addMemoryEntry({
        saveId: "save_th",
        characterId: "amiya",
        day: 2,
        locationId: "bridge",
        participants: "Doctor, Amiya",
        content: "ตรวจรายงานการเดินทางบนสะพานเดินเรือ",
      });

      const hits = repo.searchMemories(
        "save_th",
        "amiya",
        "จำเรื่องกาแฟเย็นกับไวโอลินที่โรงอาหารได้ไหม",
        3
      );
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0]?.content).toContain("ไวโอลิน");
    } finally {
      db.close();
    }
  });
});
