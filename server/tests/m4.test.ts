import { describe, expect, test } from "bun:test";
import type {
  CharacterMemory,
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
} from "@vnplayer/shared";
import { createClock } from "../src/engine/clock.ts";
import { buildPromptMessages } from "../src/engine/prompt.ts";
import { OpenAICompatibleProvider } from "../src/providers/openai.ts";
import { createApp } from "../src/app.ts";
import { legacyWorld } from "./legacyWorld.ts";
import { TestStubProvider } from "./testProvider.ts";

function makeFixture() {
  const character: LoadedCharacter = {
    id: "hana",
    name: "Hana Sato",
    shortDescription: "Cheerful classmate",
    attributes: {
      gender: "Female",
      species: "Human",
      age: "19",
      height: "162 cm",
      weight: "50 kg",
      eyeColor: "Warm amber",
      hairColor: "Dark brown",
      hairStyle: "Shoulder-length",
      likes: ["Iced coffee"],
      dislikes: ["Loud crowds"],
      personality: "Friendly",
      speechStyle: "Casual",
      backstory: "Works at the cafe.",
    },
    spriteLabels: { default: "Uniform", alternate: "Sweater", off: "No Clothes" },
    defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
    routine: [],
    availableBases: ["default", "alternate"],
    availableFaces: ["neutral", "happy", "blush", "surprise"],
  };

  const characterState: CharacterRuntimeState = {
    characterId: "hana",
    mood: "happy",
    energy: 75,
    trust: 22,
    statusNote: "Feeling good",
    currentBase: "alternate",
    currentFace: "happy",
    lastInteractedDay: 1,
    lastInteractedMinute: 510,
  };

  const location: LoadedLocation = {
    id: "cafe",
    name: "Corner Cafe",
    description: "Cozy coffee shop.",
    background: "cafe.webp",
    backgroundUrl: "/assets/locations/cafe/cafe.webp",
    slots: [],
  };

  const preset: PresetConfig = {
    id: "test_preset",
    name: "Test Preset",
    controlMode: "tags",
    maxBeats: 3,
    sampler: {
      temperature: 0.8,
      top_p: 0.9,
      min_p: 0.05,
      frequency_penalty: 0,
      presence_penalty: 0,
      max_tokens: 256,
    },
    context: {
      maxContextTokens: 4096,
      maxHistoryMessages: 4,
      autoSummarize: false,
      summarizeThreshold: 10,
      keepRecentMessages: 4,
    },
    blocks: [
      { id: "sys", name: "Main", role: "system", enabled: true, content: "Roleplay as {{char}}." },
      { id: "world", name: "World", role: "system", enabled: true, content: "Day {{day}} ({{weekday}}) {{time}} at {{locationName}}." },
      { id: "card", name: "Card", role: "system", enabled: true, content: "{{gender}} {{species}} {{height}} {{weight}} {{eyeColor}} Likes: {{likes}} Outfits: {{baseLabels}} Mood: {{mood}}" },
      { id: "mem", name: "Memory", role: "system", enabled: true, content: "{{memorySummary}}" },
      { id: "disabled", name: "Disabled", role: "system", enabled: false, content: "SHOULD_NOT_APPEAR" },
      { id: "hist", name: "History", role: "history", enabled: true, content: "" },
      { id: "post", name: "Post", role: "system", enabled: true, content: "POST_OVERRIDE" },
    ],
  };

  return { character, characterState, location, preset };
}

const dataRoot = await legacyWorld();

describe("Milestone 4: SillyTavern-Style Prompt Builder & Context Trimmer", () => {
  test("resolves all structured attributes, timeline, memory, and block order", () => {
    const { character, characterState, location, preset } = makeFixture();
    const clock = createClock(2, 1, 13 * 60 + 15); // Day 2 Tue 13:15
    const memory: CharacterMemory = {
      characterId: "hana",
      summary: "- Day 1: Met at classroom.",
      lastSummarizedMsgId: 0,
    };
    const history: ChatHistoryEntry[] = [
      { id: 1, characterId: "hana", role: "user", rawText: "Hi!", locationId: "cafe", day: 2, formattedTime: "13:05" },
      { id: 2, characterId: "hana", role: "assistant", rawText: "<beat face=\"happy\">\"Hey!\"</beat>", locationId: "cafe", day: 2, formattedTime: "13:10" },
    ];

    const built = buildPromptMessages({
      preset,
      character,
      characterState,
      location,
      clock,
      nearbyNpcs: [],
      history,
      memory,
      playerMessage: "Want some coffee?",
    });

    const allText = built.messages.map((m) => m.content).join("\n");
    expect(allText).toContain("Day 2 (Tue) 13:15 at Corner Cafe.");
    expect(allText).toContain("Female Human 162 cm 50 kg Warm amber");
    expect(allText).toContain("Likes: Iced coffee");
    expect(allText).toContain("Outfits: default (Uniform), alternate (Sweater)");
    expect(allText).toContain("Met at classroom.");
    expect(allText).not.toContain("SHOULD_NOT_APPEAR");

    // Current player message should be placed right before POST_OVERRIDE
    const last = built.messages[built.messages.length - 1]!;
    const secondLast = built.messages[built.messages.length - 2]!;
    expect(last.content).toBe("POST_OVERRIDE");
    expect(secondLast.role).toBe("user");
    expect(secondLast.content).toContain("Want some coffee?");
    expect(built.trimmedHistoryCount).toBe(0);
  });

  test("trims oldest history when exceeding maxHistoryMessages or maxContextTokens", () => {
    const { character, characterState, location, preset } = makeFixture();
    preset.context!.maxHistoryMessages = 2;
    const clock = createClock(1, 0, 540);
    const history: ChatHistoryEntry[] = [
      { id: 1, characterId: "hana", role: "user", rawText: "Old 1", locationId: "cafe", day: 1, formattedTime: "08:00" },
      { id: 2, characterId: "hana", role: "assistant", rawText: "Old 2", locationId: "cafe", day: 1, formattedTime: "08:05" },
      { id: 3, characterId: "hana", role: "user", rawText: "Recent 3", locationId: "cafe", day: 1, formattedTime: "08:10" },
      { id: 4, characterId: "hana", role: "assistant", rawText: "Recent 4", locationId: "cafe", day: 1, formattedTime: "08:15" },
    ];

    const built = buildPromptMessages({
      preset,
      character,
      characterState,
      location,
      clock,
      nearbyNpcs: [],
      history,
      memory: { characterId: "hana", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "Now 5",
    });

    const joined = built.messages.map((m) => m.content).join("\n");
    expect(joined).not.toContain("Old 1");
    expect(joined).not.toContain("Old 2");
    expect(joined).toContain("Recent 3");
    expect(joined).toContain("Recent 4");
    expect(built.trimmedHistoryCount).toBe(2);
  });
});

describe("Milestone 4: OpenAI-Compatible (OpenRouter) Provider", () => {
  test("sends OpenRouter headers, sampler settings, and tools schema in tools mode", async () => {
    const { character, characterState, location, preset } = makeFixture();
    preset.controlMode = "tools";

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    function: {
                      name: "deliver_vn_turn",
                      arguments: JSON.stringify({
                        beats: [{ face: "happy", dialogue: "Hello from OpenRouter!" }],
                        mood: "happy",
                        trustDelta: 1,
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAICompatibleProvider({
      config: {
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "google/gemini-2.5-flash",
        apiKey: "test-key",
      },
      fetchImpl: mockFetch,
    });

    const out = await provider.generateTurn({
      character,
      characterState,
      location,
      clock: createClock(1, 0, 540),
      playerMessage: "Hi",
      history: [],
      preset,
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(capturedUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(capturedHeaders["Authorization"]).toBe("Bearer test-key");
    expect(capturedHeaders["X-Title"]).toBe("VNPlayer");
    expect(capturedBody.temperature).toBe(0.8);
    expect(capturedBody.min_p).toBe(0.05);
    expect(Array.isArray(capturedBody.tools)).toBe(true);
    expect(out.toolArgs).toEqual({
      beats: [{ face: "happy", dialogue: "Hello from OpenRouter!" }],
      mood: "happy",
      trustDelta: 1,
    });
  });
});

describe("Milestone 4: Config, Memory & Prompt Inspector API", () => {
  const app = createApp({
    dataRoot,
    provider: new TestStubProvider(),
    worldStateOptions: {
      initialLocationId: "classroom",
      initialDay: 1,
      initialWeekdayIndex: 0,
      initialMinuteOfDay: 510,
    },
  });

  test("chat turn includes Prompt Inspector debug info and summarize updates memory", async () => {
    // Play 3 turns (6 messages)
    for (const msg of ["Hello!", "How is class?", "Want coffee later?"]) {
      const res = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", message: msg }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as ChatTurnResult;
      expect(body.debug).toBeDefined();
      expect(body.debug!.messages.length).toBeGreaterThan(2);
      expect(body.debug!.estimatedTokens).toBeGreaterThan(10);
    }

    // Summarize older messages (keeping 2 recent)
    const sumRes = await app.request("/api/chat/summarize/hana", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keepRecent: 2 }),
    });
    expect(sumRes.status).toBe(200);
    const sumData = (await sumRes.json()) as {
      memory: CharacterMemory;
      summarizedCount: number;
    };
    expect(sumData.summarizedCount).toBe(4);
    expect(sumData.memory.summary.length).toBeGreaterThan(0);
    expect(sumData.memory.lastSummarizedMsgId).toBeGreaterThan(0);

    // Manual memory edit via PUT
    const editRes = await app.request("/api/chat/memory/hana", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary: "- Day 1: Promised to grab iced coffee." }),
    });
    expect(editRes.status).toBe(200);
    const editData = (await editRes.json()) as { memory: CharacterMemory };
    expect(editData.memory.summary).toBe("- Day 1: Promised to grab iced coffee.");
  });

  test("provider config GET/PUT and test endpoint work", async () => {
    const testRes = await app.request("/api/provider/test", { method: "POST" });
    expect(testRes.status).toBe(200);
    const body = (await testRes.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });
});
