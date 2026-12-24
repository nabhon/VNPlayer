import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterRelationshipState,
  GroupTurnResult,
  MemoryEntry,
  RoamSceneState,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import type { LLMProvider } from "../src/providers/types.ts";

async function seedWorld(dir: string) {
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
          age: "23",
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

describe("Narrator Scenario Mode", () => {
  test("excludes Doctor from scene, persists NPC-to-NPC relationships and memories, and locks Doctor trust", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-narrator-"));
    try {
      await seedWorld(dir);
      const capturedPrompts: string[] = [];
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          capturedPrompts.push(ctx.messages.map((m) => m.content).join("\n"));
          if (ctx.character.id === "texas") {
            return {
              rawText:
                '<beat face="neutral">"Ines, did you hear that thunder?"</beat><rel target="ines" delta="12" standing="Trusted Ally" note="Shared a quiet moment during the storm." /><state mood="calm" trust_delta="9" morale_delta="2" note="Talking with Ines" /><next speaker="ines" />',
            };
          }
          return {
            rawText:
              '<beat face="neutral">"Yeah, Texas. Good thing we stayed inside."</beat><rel target="texas" delta="8" standing="Reliable Partner" note="Kept watch together." /><state mood="focused" trust_delta="7" morale_delta="0" note="With Texas" /><next speaker="user" />',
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

      // Narrator mode still rejects 0 characters
      const badRes = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "bar",
          characterIds: [],
          targetTime: "21:00",
          prompt: "Empty test",
          mode: "narrator",
        }),
      });
      expect(badRes.status).toBe(400);

      // Start 2-character Narrator scenario
      const startRes = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "bar",
          characterIds: ["texas", "ines"],
          targetTime: "21:00",
          prompt: "Rain drums against the viewport while Texas and Ines share a quiet drink.",
          mode: "narrator",
        }),
      });
      expect(startRes.status).toBe(200);
      const started = (await startRes.json()) as RoamSceneState;
      expect(started.activeScenario?.mode).toBe("narrator");

      // Send a Narrator stage direction
      const turnRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas", "ines"],
          targetSpeakerId: "texas",
          delivery: { mood: "angry", expression: "glare" },
          message: "Thunder rumbles outside and the bar lights flicker briefly.",
        }),
      });
      expect(turnRes.status).toBe(200);
      const turnData = (await turnRes.json()) as GroupTurnResult;
      expect(turnData.turns.length).toBe(2);

      // Prompt explicitly tells operators that Doctor is NOT present and frames cue as Narrator
      expect(capturedPrompts.join(" ")).not.toContain("[Current player delivery]");
      expect(capturedPrompts[0]).toContain("NOT physically present in this scene");
      expect(capturedPrompts[0]).toContain("[NARRATOR / STAGE DIRECTION] Thunder rumbles outside");

      // Doctor's trust must remain unchanged (10) even though LLM returned trust_delta=9 and 7
      expect(turnData.turns[0]!.characterState.trust).toBe(10);
      expect(turnData.turns[1]!.characterState.trust).toBe(10);

      // Narrator direction stored as role="system" in group chat history
      const groupHist = (await (
        await app.request("/api/chat/group/history?participants=texas,ines")
      ).json()) as { history: Array<{ role: string; rawText: string }> };
      expect(groupHist.history[0]!.role).toBe("system");
      expect(groupHist.history[0]!.rawText).toContain("[Narrator]");

      // NPC-to-NPC relationships persisted to SQLite
      const relRes = (await (
        await app.request("/api/world/relationships")
      ).json()) as { relationships: CharacterRelationshipState[] };
      const texasToInes = relRes.relationships.find(
        (r) => r.fromCharacterId === "texas" && r.toCharacterId === "ines"
      );
      const inesToTexas = relRes.relationships.find(
        (r) => r.fromCharacterId === "ines" && r.toCharacterId === "texas"
      );
      expect(texasToInes?.affinity).toBe(5);
      expect(texasToInes?.standing).toBe("Trusted Ally");
      expect(inesToTexas?.affinity).toBe(5);
      expect(inesToTexas?.standing).toBe("Reliable Partner");

      // End narrator scenario -> memories recorded for both operators without Doctor
      const endRes = await app.request("/api/world/scenario/end", { method: "POST" });
      expect(endRes.status).toBe(200);

      const texasMem = (await (
        await app.request("/api/chat/memory/texas")
      ).json()) as { entries: MemoryEntry[] };
      const inesMem = (await (
        await app.request("/api/chat/memory/ines")
      ).json()) as { entries: MemoryEntry[] };
      expect(texasMem.entries.length).toBeGreaterThanOrEqual(1);
      expect(inesMem.entries.length).toBeGreaterThanOrEqual(1);
      expect(texasMem.entries[0]!.participants).toBe("Texas, Ines");
      expect(texasMem.entries[0]!.content).toContain("thunder");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("allows 1-character solo Narrator Mode with direct, continue, isolated history, and memory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-narrator-solo-"));
    try {
      await seedWorld(dir);
      const capturedPrompts: string[] = [];
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          capturedPrompts.push(ctx.messages.map((m) => m.content).join("\n---\n"));
          return {
            rawText:
              '<beat face="neutral">*Texas sets down her glass and listens to the rain alone.* "Quiet night."</beat><state mood="calm" trust_delta="8" energy_delta="0" note="Alone at the bar" />',
          };
        },
        async summarize() {
          return "- Solo narrator summary";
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

      const startRes = await app.request("/api/world/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: "bar",
          characterIds: ["texas"],
          targetTime: "21:00",
          prompt: "Texas sits alone at the quiet bar watching the rain.",
          mode: "narrator",
        }),
      });
      expect(startRes.status).toBe(200);
      const started = (await startRes.json()) as RoamSceneState;
      expect(started.activeScenario?.mode).toBe("narrator");
      expect(started.activeScenario?.characterIds).toEqual(["texas"]);

      const turnRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas"],
          message: "A distant train whistle echoes through the rain.",
        }),
      });
      expect(turnRes.status).toBe(200);
      const turnData = (await turnRes.json()) as GroupTurnResult;
      expect(turnData.turns.length).toBe(1);
      expect(turnData.turns[0]!.characterState.trust).toBe(10);
      expect(capturedPrompts[0]).toContain("NOT physically present in this scene");
      expect(capturedPrompts[0]).toContain("Solo Narrator Scene Active");

      // NEXT / continue works for 1-character narrator mode
      const contRes = await app.request("/api/chat/group/continue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["texas"],
          lastSpeakerId: "texas",
        }),
      });
      expect(contRes.status).toBe(200);

      // Narrator history is stored under narrator:texas and does NOT pollute 1-on-1 history
      const groupHist = (await (
        await app.request("/api/chat/group/history?participants=texas")
      ).json()) as { history: Array<{ role: string; rawText: string }> };
      expect(groupHist.history.length).toBeGreaterThanOrEqual(2);
      expect(groupHist.history[0]!.role).toBe("system");

      const directHist = (await (
        await app.request("/api/chat/history/texas")
      ).json()) as { history: Array<{ role: string; rawText: string }> };
      expect(directHist.history.length).toBe(0);

      // Ending solo narrator scenario records memory for Texas
      const endRes = await app.request("/api/world/scenario/end", { method: "POST" });
      expect(endRes.status).toBe(200);

      const texasMem = (await (
        await app.request("/api/chat/memory/texas")
      ).json()) as { entries: MemoryEntry[] };
      expect(texasMem.entries.length).toBeGreaterThanOrEqual(1);
      expect(texasMem.entries[0]!.participants).toBe("Texas");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
