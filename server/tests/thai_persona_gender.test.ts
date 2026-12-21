import { describe, expect, test } from "bun:test";
import type {
  CharacterRuntimeState,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
  UserPersona,
} from "@vnplayer/shared";
import { buildPromptMessages } from "../src/engine/prompt.ts";

const mockCharacter: LoadedCharacter = {
  id: "amiya",
  name: "Amiya",
  shortDescription: "Leader of Rhodes Island",
  attributes: {
    gender: "Female",
    species: "Cautus",
    age: "14",
    height: "142 cm",
    weight: "36 kg",
    eyeColor: "Blue",
    hairColor: "Brown",
    hairStyle: "Long",
    likes: ["Violin"],
    dislikes: [],
    personality: "Kind and resolute",
    speechStyle: "Polite",
    backstory: "Rhodes Island leader",
  },
  defaultMood: { mood: "calm", energy: 80, trust: 80, note: "" },
  routine: [],
  availableBases: ["default"],
  availableFaces: ["neutral"],
  baseUrls: { default: "/base.webp" },
  faceUrls: { neutral: "/face.webp" },
};

const mockLocation: LoadedLocation = {
  id: "office",
  name: "Doctor's Office",
  description: "Command office",
  background: "bg.webp",
  backgroundUrl: "/bg.webp",
  slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
};

const mockState: CharacterRuntimeState = {
  characterId: "amiya",
  mood: "calm",
  energy: 80,
  trust: 80,
  note: "",
  currentBase: "default",
  currentFace: "neutral",
};

const mockPreset: PresetConfig = {
  id: "test",
  name: "Test",
  controlMode: "tags",
  maxBeats: 3,
  sampler: { temperature: 0.7, max_tokens: 512 },
  blocks: [
    { id: "history", name: "History", role: "history", enabled: true, content: "" },
    { id: "world", name: "World", role: "system", enabled: true, content: "{{userPersona}}" },
  ],
};

describe("Thai persona gender anchoring", () => {
  test("injects female persona gender even when appearance/personality/notes are blank and adds Thai female directive", () => {
    const persona: UserPersona = {
      id: "p1",
      name: "Doctor",
      gender: "Female",
      species: "Human",
      appearance: "",
      personality: "",
      notes: "",
    };

    const built = buildPromptMessages({
      preset: mockPreset,
      character: mockCharacter,
      characterState: mockState,
      location: mockLocation,
      clock: {
        day: 1,
        minuteOfDay: 600,
        formattedTime: "10:00",
        period: "morning",
        weekday: "Mon",
      },
      nearbyNpcs: [],
      history: [],
      memory: { characterId: "amiya", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "เหนื่อยจังวันนี้",
      userPersona: persona,
      responseLanguage: "th",
    });

    const combined = built.messages.map((m) => m.content).join("\n");
    expect(combined).toContain("[Player: Doctor (Female, Human)]");
    expect(combined).toContain("Doctor's gender is Female (ผู้หญิง)");
    expect(combined).toContain("NEVER misgender Doctor with masculine terms or pronouns like นาย");
  });
});
