import { describe, expect, test } from "bun:test";
import type { ChatTurnResult, LoadedCharacter, RoamSceneState } from "@vnplayer/shared";
import { parseTagTurn, parseToolTurn } from "../src/engine/parser.ts";
import { createApp } from "../src/app.ts";
import { legacyWorld } from "./legacyWorld.ts";
import { TestStubProvider } from "./testProvider.ts";

function makeCharacter(): LoadedCharacter {
  return {
    id: "hana",
    name: "Hana Sato",
    shortDescription: "Test",
    attributes: {
      gender: "Female",
      species: "Human",
      age: "19",
      height: "162 cm",
      weight: "50 kg",
      eyeColor: "Amber",
      hairColor: "Brown",
      hairStyle: "Wavy",
      likes: [],
      dislikes: [],
      personality: "Friendly",
      speechStyle: "Casual",
      backstory: "Test",
    },
    defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
    routine: [],
    availableBases: ["default", "alternate"],
    availableFaces: ["neutral", "happy", "blush", "surprise"],
  };
}

const dataRoot = await legacyWorld();

describe("Milestone 3: Turn Parser", () => {
  const char = makeCharacter();

  test("parses 3 XML beats with actions, dialogue, base change, and state tag", () => {
    const raw = `
      <beat face="surprise">*She blinks.* "Wait, really?"</beat>
      <beat face="blush" base="alternate">*She changes into her sweater.* "How is this?"</beat>
      <beat face="happy">"Let's grab coffee!"</beat>
      <state mood="happy" trust_delta="2" energy_delta="-5" note="Excited" />
    `;
    const res = parseTagTurn(raw, char, "default", 3);
    expect(res.beats.length).toBe(3);
    expect(res.beats[0]).toEqual({
      face: "surprise",
      action: "She blinks.",
      dialogue: "Wait, really?",
    });
    expect(res.beats[1]).toEqual({
      face: "blush",
      base: "alternate",
      action: "She changes into her sweater.",
      dialogue: "How is this?",
    });
    expect(res.beats[2]).toEqual({
      face: "happy",
      dialogue: "Let's grab coffee!",
    });
    expect(res.moodUpdate).toEqual({
      mood: "happy",
      trustDelta: 2,
      energyDelta: -5,
      note: "Excited",
    });
  });

  test("clamps more than 3 beats down to 3 and falls back missing faces to neutral", () => {
    const raw = `
      <beat face="cry">"One"</beat>
      <beat face="nonexistent">"Two"</beat>
      <beat face="happy">"Three"</beat>
      <beat face="blush">"Four should be clamped"</beat>
    `;
    const res = parseTagTurn(raw, char, "default", 3);
    expect(res.beats.length).toBe(3);
    expect(res.beats[0]!.face).toBe("neutral");
    expect(res.beats[1]!.face).toBe("neutral");
    expect(res.beats[2]!.face).toBe("happy");
  });

  test("gracefully converts raw plain text without tags into 1..3 beats", () => {
    const raw = "*She waves.* Hello there! How are you today? Let's hang out. Extra sentence.";
    const res = parseTagTurn(raw, char, "default", 3);
    expect(res.beats.length).toBeGreaterThanOrEqual(1);
    expect(res.beats.length).toBeLessThanOrEqual(3);
    expect(res.beats[0]!.face).toBe("neutral");
  });

  test("normalizes tool-call JSON payloads identically to tag mode", () => {
    const res = parseToolTurn(
      {
        beats: [
          { face: "blush", action: "Looks away.", dialogue: "Thanks!" },
          { face: "cry", dialogue: "Missing face falls back." },
        ],
        mood: "shy",
        trustDelta: 3,
      },
      char,
      "default",
      3
    );
    expect(res.beats.length).toBe(2);
    expect(res.beats[0]!.face).toBe("blush");
    expect(res.beats[1]!.face).toBe("neutral");
    expect(res.moodUpdate).toEqual({ mood: "shy", trustDelta: 3 });
  });
});

describe("Milestone 3: Chat API & Mock AI Integration", () => {
  const app = createApp({
    dataRoot,
    provider: new TestStubProvider(),
    worldStateOptions: {
      initialLocationId: "classroom",
      initialDay: 1,
      initialWeekdayIndex: 0,
      initialMinuteOfDay: 8 * 60 + 30, // 08:30
    },
  });

  test("POST /api/chat/turn returns 3 beats, advances clock +5m, and updates state/history", async () => {
    const turnRes = await app.request("/api/chat/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", message: "Good morning!" }),
    });
    expect(turnRes.status).toBe(200);
    const result = (await turnRes.json()) as ChatTurnResult;

    expect(result.beats.length).toBe(3);
    expect(result.beats.map((b) => b.face)).toEqual(["surprise", "blush", "happy"]);
    expect(result.clock.formattedTime).toBe("08:35");
    expect(result.characterState.mood).toBe("happy");
    expect(result.characterState.trust).toBe(11);
    expect(result.characterState.currentFace).toBe("happy");

    // Check history persisted
    const histRes = await app.request("/api/chat/history/hana");
    expect(histRes.status).toBe(200);
    const histData = (await histRes.json()) as {
      history: Array<{ role: string }>;
    };
    expect(histData.history.length).toBe(2);
    expect(histData.history[0]!.role).toBe("user");
    expect(histData.history[1]!.role).toBe("assistant");

    // Check Roam scene reflects updated time
    const sceneRes = await app.request("/api/world/scene");
    const scene = (await sceneRes.json()) as RoamSceneState;
    expect(scene.clock.formattedTime).toBe("08:35");
  });
});
