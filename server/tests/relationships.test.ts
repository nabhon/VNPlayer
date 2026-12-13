import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterRuntimeState,
  ChatTurnResult,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { createClock } from "../src/engine/clock.ts";
import { parseTagTurn, parseToolTurn } from "../src/engine/parser.ts";
import { buildPromptMessages } from "../src/engine/prompt.ts";
import { findTriggeredRelationships } from "../src/engine/relationships.ts";
import type { LLMProvider } from "../src/providers/types.ts";

const INES = {
  id: "ines",
  name: "Ines",
  shortDescription: "Sharp-tongued intelligence scout.",
  aliases: ["อีนีส"],
  attributes: {
    gender: "Female",
    race: "Caprinae",
    species: "Caprinae",
    age: "Unknown",
    height: "163 cm",
    weight: "Unknown",
    eyeColor: "Red",
    hairColor: "Dark",
    hairStyle: "Short",
    likes: [],
    dislikes: [],
    personality: "Guarded and observant.",
    speechStyle: "Dry and blunt.",
    backstory: "Mercenary scout.",
  },
  defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
  routine: [],
  availableBases: ["default"],
  availableFaces: ["neutral", "happy", "annoy"],
  relationships: {
    texas: {
      standing: "Wary Acquaintance",
      affinity: 5,
      note: "Respects her blade work, keeps distance.",
    },
  },
} as unknown as LoadedCharacter;

const TEXAS = {
  id: "texas",
  name: "Cellinia Texas",
  shortDescription: "Quiet Lupo courier.",
  aliases: ["เท็กซัส"],
  attributes: { ...INES.attributes, race: "Lupo", species: "Lupo" },
  defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
  routine: [],
  availableBases: ["default"],
  availableFaces: ["neutral", "happy"],
} as unknown as LoadedCharacter;

const OFFICE = {
  id: "office",
  name: "Doctor's Office",
  description: "Office.",
  background: "office.png",
  backgroundUrl: "/assets/locations/office/office.png",
  slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
} as unknown as LoadedLocation;

const PRESET: PresetConfig = {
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
};

describe("Dynamic Trigger-Indexed Character Relationships", () => {
  test("triggers READ on English or Thai mention and omits block when no other operator is present or mentioned", () => {
    const none = findTriggeredRelationships({
      speaker: INES,
      allCharacters: [INES, TEXAS],
      playerMessage: "How was patrol today?",
    });
    expect(none.length).toBe(0);

    const byEnglish = findTriggeredRelationships({
      speaker: INES,
      allCharacters: [INES, TEXAS],
      playerMessage: "Did you hear Texas covered the flank?",
    });
    expect(byEnglish.length).toBe(1);
    expect(byEnglish[0]?.target.id).toBe("texas");
    expect(byEnglish[0]?.state.standing).toBe("Wary Acquaintance");
    expect(byEnglish[0]?.state.affinity).toBe(5);
    expect(byEnglish[0]?.triggerSource).toBe("mentioned");

    const byThaiAlias = findTriggeredRelationships({
      speaker: INES,
      allCharacters: [INES, TEXAS],
      playerMessage: "เมื่อกี้เจอเท็กซัสที่โรงอาหาร",
    });
    expect(byThaiAlias.length).toBe(1);
    expect(byThaiAlias[0]?.target.id).toBe("texas");
  });

  test("parser extracts <rel> in tags mode and relationshipUpdates in tools mode with clamped deltas", () => {
    const tagParsed = parseTagTurn(
      '<beat face="neutral">"So she actually stepped in for us."</beat><rel target="texas" delta="12" standing="Trusted Ally" note="Covered our flank." /><state mood="calm" trust_delta="1" morale_delta="-1" note="Thinking" />',
      INES,
      "default",
      3,
      "neutral"
    );
    expect(tagParsed.relationshipUpdates?.length).toBe(1);
    expect(tagParsed.relationshipUpdates?.[0]).toEqual({
      targetCharacterId: "texas",
      delta: 5, // clamped from 12 to 5
      standing: "Trusted Ally",
      note: "Covered our flank.",
    });

    const toolParsed = parseToolTurn(
      {
        beats: [{ face: "annoy", dialogue: "Hmph." }],
        relationshipUpdates: [
          { targetCharacterId: "texas", delta: -9, standing: "Rival", note: "Clashed." },
          { targetCharacterId: "ines", delta: 3, standing: "Self" }, // self ignored
        ],
      },
      INES,
      "default",
      3,
      "neutral"
    );
    expect(toolParsed.relationshipUpdates?.length).toBe(1);
    expect(toolParsed.relationshipUpdates?.[0]?.delta).toBe(-5);
  });

  test("1-on-1 chat mention triggers READ, persists <rel> WRITE to SQLite, and feeds updated standing on next turn", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-rel-"));
    try {
      await mkdir(join(dir, "characters", "ines", "sprites", "base"), { recursive: true });
      await mkdir(join(dir, "characters", "ines", "sprites", "face"), { recursive: true });
      await mkdir(join(dir, "characters", "texas", "sprites", "base"), { recursive: true });
      await mkdir(join(dir, "characters", "texas", "sprites", "face"), { recursive: true });
      await mkdir(join(dir, "locations", "office"), { recursive: true });
      await mkdir(join(dir, "presets"), { recursive: true });

      await writeFile(join(dir, "characters", "ines", "character.json"), JSON.stringify(INES));
      await writeFile(join(dir, "characters", "texas", "character.json"), JSON.stringify(TEXAS));
      await writeFile(join(dir, "characters", "ines", "sprites", "base", "default.webp"), "x");
      await writeFile(join(dir, "characters", "ines", "sprites", "face", "neutral.webp"), "x");
      await writeFile(join(dir, "characters", "texas", "sprites", "base", "default.webp"), "x");
      await writeFile(join(dir, "characters", "texas", "sprites", "face", "neutral.webp"), "x");
      await writeFile(join(dir, "locations", "office", "location.json"), JSON.stringify(OFFICE));
      await writeFile(join(dir, "locations", "office", "office.png"), "x");
      await writeFile(join(dir, "presets", "arknights.json"), JSON.stringify(PRESET));

      const capturedPrompts: string[] = [];
      let turnNum = 0;
      const provider: LLMProvider = {
        kind: "test",
        model: "test",
        async generateTurn(ctx) {
          turnNum += 1;
          capturedPrompts.push(ctx.messages.map((m) => m.content).join("\n"));
          if (turnNum === 1) {
            return {
              rawText:
                '<beat face="neutral">"Texas did that? Guess I owe her one."</beat><rel target="texas" delta="4" standing="Reliable Ally" note="Saved our squad during ambush." /><state mood="calm" trust_delta="1" morale_delta="-1" note="Impressed" />',
            };
          }
          return {
            rawText:
              '<beat face="neutral">"Yeah, I can count on her."</beat><state mood="calm" trust_delta="0" morale_delta="-1" note="Calm" />',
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
        dbPath: ":memory:",
        provider,
        worldStateOptions: { initialLocationId: "office", initialDay: 1, initialMinuteOfDay: 600 },
      });

      // Turn 1: mention Texas in 1-on-1 chat (Texas not even required in room)
      const res1 = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "ines",
          message: "Texas just covered your flank during the ambush.",
        }),
      });
      expect(res1.status).toBe(200);
      const data1 = (await res1.json()) as ChatTurnResult;
      expect(data1.relationshipUpdates?.[0]?.targetCharacterId).toBe("texas");
      expect(capturedPrompts[0]).toContain("Wary Acquaintance [Affinity +5/100]");

      // GET /api/world/relationships reflects persisted SQLite update (+5 + 4 = +9)
      const relRes = await app.request("/api/world/relationships");
      expect(relRes.status).toBe(200);
      const relJson = (await relRes.json()) as {
        relationships: Array<{
          fromCharacterId: string;
          toCharacterId: string;
          affinity: number;
          standing: string;
          note: string;
        }>;
      };
      const inesToTexas = relJson.relationships.find(
        (r) => r.fromCharacterId === "ines" && r.toCharacterId === "texas"
      );
      expect(inesToTexas?.affinity).toBe(9);
      expect(inesToTexas?.standing).toBe("Reliable Ally");
      expect(inesToTexas?.note).toContain("Saved our squad");

      // Turn 2: next mention of Texas feeds the UPDATED standing (not the old seed!)
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "ines",
          message: "Should we invite Texas to the next op?",
        }),
      });
      expect(capturedPrompts[1]).toContain("Reliable Ally [Affinity +9/100]");
      expect(capturedPrompts[1]).not.toContain("Wary Acquaintance");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("prompt injection stays in dynamic tail after chat_history so prefix cache is preserved", () => {
    const state: CharacterRuntimeState = {
      characterId: "ines",
      mood: "neutral",
      energy: 80,
      trust: 10,
      statusNote: "",
      currentBase: "default",
      currentFace: "neutral",
      lastInteractedDay: 1,
      lastInteractedMinute: 600,
    };
    const built = buildPromptMessages({
      preset: PRESET,
      character: INES,
      characterState: state,
      location: OFFICE,
      allLocations: [OFFICE],
      clock: createClock(1, 0, 605),
      nearbyNpcs: [],
      allCharacters: [INES, TEXAS],
      history: [
        { id: 1, characterId: "ines", role: "user", rawText: "Hey", locationId: "office", day: 1, formattedTime: "10:00" },
      ],
      memory: { characterId: "ines", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "Have you seen Texas?",
    });

    const histIdx = built.messages.findIndex((m) => m.content.includes("Hey"));
    const relIdx = built.messages.findIndex((m) =>
      m.content.includes("[Operator Relationships")
    );
    expect(histIdx).toBeGreaterThanOrEqual(0);
    expect(relIdx).toBeGreaterThan(histIdx);
  });
});
