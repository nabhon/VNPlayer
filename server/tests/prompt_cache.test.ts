import { describe, expect, test } from "bun:test";
import type {
  CharacterRuntimeState,
  ChatHistoryEntry,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
} from "@vnplayer/shared";
import { createClock } from "../src/engine/clock.ts";
import { buildPromptMessages } from "../src/engine/prompt.ts";
import { OpenAICompatibleProvider } from "../src/providers/openai.ts";

const CHAR = {
  id: "texas",
  name: "Cellinia Texas",
  shortDescription: "Quiet Lupo courier.",
  attributes: {
    gender: "Female",
    race: "Lupo",
    species: "Lupo",
    faction: "Penguin Logistics",
    operatorClass: "Vanguard",
    branch: "Pioneer",
    infectionStatus: "Non-Infected",
    combatExperience: "3 years",
    placeOfBirth: "Columbia",
    age: "22",
    height: "161 cm",
    weight: "Unknown",
    eyeColor: "Orange",
    hairColor: "Black",
    hairStyle: "Straight",
    likes: ["Chocolate sticks"],
    dislikes: ["Chatter"],
    personality: "Calm and terse.",
    speechStyle: "Short sentences.",
    backstory: "Former Siracusan heir.",
  },
  spriteLabels: { default: "Workwear", alternate: "Coat", off: "No Clothes" },
  defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
  routine: [],
  availableBases: ["default", "alternate"],
  availableFaces: ["neutral", "happy"],
} as unknown as LoadedCharacter;

const LOC = {
  id: "doctor_office",
  name: "Doctor's Office",
  description: "Command office.",
  background: "doctor_office.png",
  backgroundUrl: "/assets/locations/doctor_office/doctor_office.png",
  slots: [],
} as unknown as LoadedLocation;

const CACHE_FRIENDLY_PRESET: PresetConfig = {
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
    max_tokens: 1024,
  },
  context: {
    maxContextTokens: 32000,
    maxHistoryMessages: 24,
    autoSummarize: false,
    summarizeThreshold: 12,
    keepRecentMessages: 6,
  },
  blocks: [
    {
      id: "main_system",
      name: "Core",
      role: "system",
      enabled: true,
      content: "Roleplay as {{char}}. Static system rules.",
    },
    {
      id: "character_card",
      name: "Card",
      role: "system",
      enabled: true,
      content: "[Operator File: {{char}}]\nPersonality: {{personality}}",
    },
    {
      id: "chat_history",
      name: "History",
      role: "history",
      enabled: true,
      content: "",
    },
    {
      id: "world_context",
      name: "Live Status",
      role: "system",
      enabled: true,
      content: "Day {{day}} {{time}} | Mood={{mood}} | Trust={{trust}}% | Morale={{energy}}%",
    },
  ],
};

describe("Prompt Prefix Caching Optimization", () => {
  test("static prefix and prior chat history remain byte-for-byte identical across turns as time, mood, trust, and morale change", () => {
    const history1: ChatHistoryEntry[] = [
      { id: 1, characterId: "texas", role: "user", rawText: "Morning.", locationId: "doctor_office", day: 1, formattedTime: "09:00" },
      { id: 2, characterId: "texas", role: "assistant", rawText: '<beat face="neutral">"Morning."</beat>', locationId: "doctor_office", day: 1, formattedTime: "09:00" },
    ];

    const state1: CharacterRuntimeState = {
      characterId: "texas",
      mood: "neutral",
      energy: 80,
      trust: 10,
      statusNote: "",
      currentBase: "default",
      currentFace: "neutral",
      lastInteractedDay: 1,
      lastInteractedMinute: 540,
    };

    const turn1 = buildPromptMessages({
      preset: CACHE_FRIENDLY_PRESET,
      character: CHAR,
      characterState: state1,
      location: LOC,
      allLocations: [LOC],
      clock: createClock(1, 0, 545),
      nearbyNpcs: [],
      allCharacters: [CHAR],
      history: history1,
      memory: { characterId: "texas", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "How's the delivery?",
    });

    const history2: ChatHistoryEntry[] = [
      ...history1,
      { id: 3, characterId: "texas", role: "user", rawText: "How's the delivery?", locationId: "doctor_office", day: 1, formattedTime: "09:05" },
      { id: 4, characterId: "texas", role: "assistant", rawText: '<beat face="happy">"Done."</beat>', locationId: "doctor_office", day: 1, formattedTime: "09:05" },
    ];

    const state2: CharacterRuntimeState = {
      ...state1,
      mood: "happy",
      energy: 77,
      trust: 12,
      lastInteractedMinute: 545,
    };

    const turn2 = buildPromptMessages({
      preset: CACHE_FRIENDLY_PRESET,
      character: CHAR,
      characterState: state2,
      location: LOC,
      allLocations: [LOC],
      clock: createClock(1, 0, 550),
      nearbyNpcs: [],
      allCharacters: [CHAR],
      history: history2,
      memory: { characterId: "texas", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "Great work.",
    });

    // First 4 messages (main_system, character_card, history[0], history[1]) must match 100%
    for (let i = 0; i < 4; i++) {
      expect(turn2.messages[i]).toEqual(turn1.messages[i]);
    }
  });

  test("OpenAICompatibleProvider attaches cache_control breakpoints for Anthropic/Gemini on OpenRouter only", async () => {
    let capturedPayload: Record<string, unknown> | null = null;
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '<beat face="neutral">"Ok."</beat>' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const claudeProvider = new OpenAICompatibleProvider({
      config: {
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-test",
        model: "anthropic/claude-sonnet-4",
      },
      fetchImpl: mockFetch,
    });

    await claudeProvider.generateTurn({
      character: CHAR,
      characterState: {
        characterId: "texas",
        mood: "neutral",
        energy: 80,
        trust: 10,
        statusNote: "",
        currentBase: "default",
        currentFace: "neutral",
        lastInteractedDay: null,
        lastInteractedMinute: null,
      },
      location: LOC,
      clock: createClock(1, 0, 540),
      playerMessage: "Hi",
      history: [],
      preset: CACHE_FRIENDLY_PRESET,
      messages: [
        { role: "system", content: "Static system" },
        { role: "system", content: "Static card" },
        { role: "user", content: "Prev user" },
        { role: "assistant", content: "Prev assistant" },
        { role: "system", content: "Dynamic turn context" },
        { role: "user", content: "Current user" },
      ],
    });

    const sentMsgs = (capturedPayload as unknown as { messages: Array<{ content: unknown }> }).messages;
    // Index 1 (last leading system) and index 3 (last history turn) should have cache_control
    expect(Array.isArray(sentMsgs[1]?.content)).toBe(true);
    expect(Array.isArray(sentMsgs[3]?.content)).toBe(true);
    expect(typeof sentMsgs[0]?.content).toBe("string");
    expect(typeof sentMsgs[4]?.content).toBe("string");
    expect(typeof sentMsgs[5]?.content).toBe("string");

    // Non-Anthropic/Gemini model on OpenRouter should keep plain string content
    const deepseekProvider = new OpenAICompatibleProvider({
      config: {
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-test",
        model: "deepseek/deepseek-chat",
      },
      fetchImpl: mockFetch,
    });

    await deepseekProvider.generateTurn({
      character: CHAR,
      characterState: {
        characterId: "texas",
        mood: "neutral",
        energy: 80,
        trust: 10,
        statusNote: "",
        currentBase: "default",
        currentFace: "neutral",
        lastInteractedDay: null,
        lastInteractedMinute: null,
      },
      location: LOC,
      clock: createClock(1, 0, 540),
      playerMessage: "Hi",
      history: [],
      preset: CACHE_FRIENDLY_PRESET,
      messages: [
        { role: "system", content: "Static system" },
        { role: "user", content: "Current user" },
      ],
    });

    const dsMsgs = (capturedPayload as unknown as { messages: Array<{ content: unknown }> }).messages;
    expect(typeof dsMsgs[0]?.content).toBe("string");
    expect(typeof dsMsgs[1]?.content).toBe("string");
  });

  test("responseLanguage 'th' injects static localized Thai block into preHistory without breaking prefix cache", () => {
    const state: CharacterRuntimeState = {
      characterId: "texas",
      mood: "neutral",
      energy: 80,
      trust: 10,
      statusNote: "",
      currentBase: "default",
      currentFace: "neutral",
      lastInteractedDay: 1,
      lastInteractedMinute: 540,
    };
    const history: ChatHistoryEntry[] = [
      { id: 1, characterId: "texas", role: "user", rawText: "หวัดดี", locationId: "doctor_office", day: 1, formattedTime: "09:00" },
    ];

    const turn1 = buildPromptMessages({
      preset: CACHE_FRIENDLY_PRESET,
      character: CHAR,
      characterState: state,
      location: LOC,
      allLocations: [LOC],
      clock: createClock(1, 0, 545),
      nearbyNpcs: [],
      allCharacters: [CHAR],
      history,
      memory: { characterId: "texas", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "เป็นไงบ้าง",
      responseLanguage: "th",
    });

    const turn2 = buildPromptMessages({
      preset: CACHE_FRIENDLY_PRESET,
      character: CHAR,
      characterState: { ...state, mood: "happy", energy: 78, trust: 11 },
      location: LOC,
      allLocations: [LOC],
      clock: createClock(1, 0, 550),
      nearbyNpcs: [],
      allCharacters: [CHAR],
      history,
      memory: { characterId: "texas", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "โอเคเลย",
      responseLanguage: "th",
    });

    const langIdx = turn1.messages.findIndex((m) =>
      m.content.includes("[Language & Localization: Natural Thai]")
    );
    const histIdx = turn1.messages.findIndex((m) => m.content.includes("หวัดดี"));
    expect(langIdx).toBeGreaterThanOrEqual(0);
    expect(langIdx).toBeLessThan(histIdx);
    expect(turn1.messages[langIdx]?.content).toContain("STRICT TAG INTEGRITY");
    expect(turn2.messages[langIdx]).toEqual(turn1.messages[langIdx]);
  });
});
