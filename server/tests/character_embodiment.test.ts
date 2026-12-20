import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CharacterRuntimeState,
  ChatHistoryEntry,
  ChatTurnResult,
  LoadedCharacter,
  LoadedLocation,
  PresetConfig,
  PresentNpc,
} from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { DatabaseRepository } from "../src/db/repository.ts";
import { createClock } from "../src/engine/clock.ts";
import { Knowledge } from "../src/engine/knowledge.ts";
import { parseTagTurn, parseToolTurn, stripMindTag } from "../src/engine/parser.ts";
import { buildPromptMessages, buildSummarizeMessages } from "../src/engine/prompt.ts";
import { buildDeliverVnTurnTool } from "../src/providers/openai.ts";
import type { LLMProvider } from "../src/providers/types.ts";

const AMIYA = {
  id: "amiya",
  name: "Amiya",
  shortDescription: "Rhodes Island leader.",
  aliases: ["อามิยะ"],
  attributes: {
    gender: "Female",
    race: "Cautus/Chimera",
    species: "Cautus/Chimera",
    faction: "Rhodes Island",
    operatorClass: "Caster",
    branch: "Core Caster",
    infectionStatus: "Infected — Confirmed",
    combatExperience: "3 years",
    placeOfBirth: "Rim Billiton",
    age: "Unknown",
    height: "142 cm",
    weight: "Unknown",
    eyeColor: "Blue",
    hairColor: "Brown",
    hairStyle: "Brown hair with upright ears",
    likes: ["Playing violin"],
    dislikes: ["Seeing Doctor overwork"],
    personality: "Steady, attentive, quietly stubborn.",
    speechStyle: "Clear and courteous.",
    backstory: "Leads Rhodes Island.",
  },
  spriteLabels: { default: "Coat", alternate: "Formal", off: "No Clothes" },
  defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "Between reports." },
  preferredRestTime: { from: "22:00", to: "06:00" },
  relationships: {
    savage: {
      standing: "Family from Rim Billiton",
      affinity: 90,
      note: "Makes it easy to relax.",
    },
  },
  routine: [
    {
      days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      from: "10:00",
      to: "11:00",
      locationId: "canteen",
      base: "default",
      activityId: "eating",
    },
    {
      days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      from: "11:30",
      to: "13:00",
      locationId: "bridge",
      base: "default",
      activityId: "working",
    },
  ],
  availableBases: ["default", "alternate"],
  availableFaces: ["neutral", "happy", "annoy"],
} as unknown as LoadedCharacter;

const SAVAGE = {
  ...AMIYA,
  id: "savage",
  name: "Savage",
  shortDescription: "Warm Rim Billiton engineer (wiki blurb that should not leak).",
  relationships: {},
  routine: [],
} as unknown as LoadedCharacter;

const BISON = {
  ...AMIYA,
  id: "bison",
  name: "Bison",
  shortDescription: "Penguin Logistics liaison (wiki blurb that should not leak).",
  relationships: {},
  routine: [],
} as unknown as LoadedCharacter;

const CANTEEN = {
  id: "canteen",
  name: "Canteen",
  description: "Bright dining hall.",
  background: "canteen.png",
  backgroundUrl: "/assets/locations/canteen/canteen.png",
  slots: [
    { id: "s1", xPercent: 30, yPercent: 60, scale: 1, zIndex: 1 },
    { id: "s2", xPercent: 70, yPercent: 60, scale: 1, zIndex: 2 },
  ],
} as unknown as LoadedLocation;

const BRIDGE = {
  id: "bridge",
  name: "Control Bridge",
  description: "Command deck.",
  background: "bridge.png",
  backgroundUrl: "/assets/locations/bridge/bridge.png",
  slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
} as unknown as LoadedLocation;

describe("Phase 1 & Phase 2: Character Embodiment, Cognition & Subjective Injection", () => {
  test("parser extracts <mind>, strips it from beats/fallback, and ignores tags inside <mind>", () => {
    const raw = [
      `<mind>I only have thirty minutes before my Bridge shift. Maybe I should not suggest <move location="bridge" /> yet.</mind>`,
      `<beat face="neutral">*She glances at the clock on the wall.* "We have a little time before the next shift."</beat>`,
      `<state mood="focused" trust_delta="1" morale_delta="-2" note="Watch the clock for 11:30 briefing." />`,
    ].join("\n");

    const parsed = parseTagTurn(
      raw,
      AMIYA,
      "default",
      3,
      "neutral",
      [CANTEEN, BRIDGE],
      "canteen",
      false
    );

    expect(parsed.innerThought).toContain("thirty minutes before my Bridge shift");
    expect(parsed.moveSuggestion).toBeUndefined();
    expect(parsed.beats).toHaveLength(1);
    expect(parsed.beats[0]?.dialogue).toBe("We have a little time before the next shift.");
    expect(parsed.beats[0]?.action).not.toContain("<mind>");
    expect(parsed.moodUpdate?.note).toBe("Watch the clock for 11:30 briefing.");

    // Fallback plain text also never leaks <mind>
    const fallback = parseTagTurn(
      `<mind>Private hesitation I will keep to myself.</mind> "Everything is under control."`,
      AMIYA,
      "default",
      3,
      "neutral"
    );
    expect(fallback.innerThought).toBe("Private hesitation I will keep to myself.");
    expect(fallback.beats[0]?.dialogue).toBe("Everything is under control.");

    // Tool mode supports innerThought and places it first in tool schema
    const toolDef = buildDeliverVnTurnTool(3, ["bridge"], false);
    const propKeys = Object.keys(toolDef.function.parameters.properties);
    expect(propKeys[0]).toBe("innerThought");

    const toolParsed = parseToolTurn(
      {
        innerThought: "I want to check if they actually ate.",
        beats: [{ face: "happy", dialogue: "Did you skip breakfast again?" }],
      },
      AMIYA,
      "default",
      3,
      "neutral"
    );
    expect(toolParsed.innerThought).toBe("I want to check if they actually ate.");
    expect(toolParsed.beats[0]?.dialogue).toBe("Did you skip breakfast again?");
  });

  test("prompt builder strips old <mind> from history, keeps static protocol cached in preHistory, and filters nearby NPCs through relationships", async () => {
    const arknightsPreset = (await Bun.file(
      join(import.meta.dir, "../../data/presets/arknights.json")
    ).json()) as PresetConfig;

    const history: ChatHistoryEntry[] = [
      {
        id: 1,
        characterId: "amiya",
        role: "user",
        rawText: "Good morning, Amiya.",
        locationId: "canteen",
        day: 1,
        formattedTime: "10:15",
      },
      {
        id: 2,
        characterId: "amiya",
        role: "assistant",
        rawText: `<mind>I should check if they slept at all.</mind>\n<beat face="neutral">"Good morning, Doctor."</beat>`,
        locationId: "canteen",
        day: 1,
        formattedTime: "10:15",
      },
    ];

    const nearby: PresentNpc[] = [
      {
        characterId: "savage",
        name: "Savage",
        base: "default",
        face: "happy",
        availableBases: ["default"],
        availableFaces: ["happy"],
        spriteScale: 1,
        spriteOffsetX: 0,
        spriteOffsetY: 0,
        mood: "warm",
        activity: "eating",
        slot: CANTEEN.slots[0]!,
      },
      {
        characterId: "bison",
        name: "Bison",
        base: "default",
        face: "neutral",
        availableBases: ["default"],
        availableFaces: ["neutral"],
        spriteScale: 1,
        spriteOffsetX: 0,
        spriteOffsetY: 0,
        mood: "calm",
        slot: CANTEEN.slots[1]!,
      },
    ];

    const state1: CharacterRuntimeState = {
      characterId: "amiya",
      mood: "tired",
      energy: 30,
      trust: 20,
      statusNote: "Still thinking about the unsigned logistics file.",
      currentBase: "default",
      currentFace: "neutral",
      lastInteractedDay: 1,
      lastInteractedMinute: 615,
    };

    const built1 = buildPromptMessages({
      preset: arknightsPreset,
      character: AMIYA,
      characterState: state1,
      location: CANTEEN,
      allLocations: [CANTEEN, BRIDGE],
      clock: createClock(1, 0, 620),
      nearbyNpcs: nearby,
      allCharacters: [AMIYA, SAVAGE, BISON],
      history,
      memory: { characterId: "amiya", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "Have a minute?",
    });

    const built2 = buildPromptMessages({
      preset: arknightsPreset,
      character: AMIYA,
      characterState: { ...state1, mood: "happy", energy: 75, trust: 60 },
      location: CANTEEN,
      allLocations: [CANTEEN, BRIDGE],
      clock: createClock(1, 0, 635),
      nearbyNpcs: nearby,
      allCharacters: [AMIYA, SAVAGE, BISON],
      history,
      memory: { characterId: "amiya", summary: "", lastSummarizedMsgId: 0 },
      playerMessage: "How about tea?",
    });

    // Prefix cache: every message before dynamic tail is identical across turns
    const histIdx = built1.messages.findIndex((m) => m.content.includes("Good morning, Amiya."));
    const protocolIdx = built1.messages.findIndex((m) =>
      m.content.includes("[Output & Stage Protocol]")
    );
    expect(protocolIdx).toBeGreaterThanOrEqual(0);
    expect(protocolIdx).toBeLessThan(histIdx);
    for (let i = 0; i <= histIdx + 1; i++) {
      expect(built2.messages[i]).toEqual(built1.messages[i]);
    }

    // Prior assistant message in history must NOT leak <mind>
    const priorAssistant = built1.messages[histIdx + 1]!;
    expect(priorAssistant.role).toBe("assistant");
    expect(priorAssistant.content).not.toContain("<mind>");
    expect(priorAssistant.content).toContain("Good morning, Doctor.");

    // Preset uses feltState + statusNote + relationship-filtered nearby NPCs
    const allText = built1.messages.map((m) => m.content).join("\n");
    expect(allText).toContain("worn down and tired");
    expect(allText).toContain("unfamiliar and guarded with Doctor");
    expect(allText).toContain("Still thinking about the unsigned logistics file.");
    expect(allText).toContain("Family from Rim Billiton");
    expect(allText).toContain("unfamiliar colleague");
    expect(allText).not.toContain("wiki blurb that should not leak");

    // Summarizer strips <mind> and frames as personal memory
    const sumMsgs = buildSummarizeMessages("Amiya", "", history, ["Doctor", "Amiya"]);
    expect(sumMsgs[0]?.content).toContain("Amiya's personal memory");
    expect(sumMsgs[1]?.content).not.toContain("<mind>");
    expect(stripMindTag("<mind>a</mind><beat>b</beat>")).toBe("<beat>b</beat>");
  });

  test("Knowledge.recall returns up to 3 relevant facts and uses userName instead of 'the player'", () => {
    const db = openDatabase(":memory:");
    try {
      const repo = new DatabaseRepository(db);
      repo.createSave({
        id: "slot_default",
        name: "Default",
        playerName: "Doctor",
        currentLocationId: "canteen",
        day: 1,
        weekdayIndex: 0,
        minuteOfDay: 500,
      });
      const knowledge = new Knowledge(db);
      const save = "slot_default";
      knowledge.encounter(save, 500, {
        id: "e1",
        day: 1,
        locationId: "canteen",
        pair: ["amiya", "savage"],
        summary: "They talked about soup and supply manifests.",
        changes: [],
        transcript: [],
      });
      knowledge.encounter(save, 510, {
        id: "e2",
        day: 1,
        locationId: "canteen",
        pair: ["amiya", "savage"],
        summary: "They compared soup spices from Rim Billiton.",
        changes: [],
        transcript: [],
      });
      knowledge.encounter(save, 520, {
        id: "e3",
        day: 1,
        locationId: "canteen",
        pair: ["amiya", "savage"],
        summary: "Savage promised to make carrot soup tonight.",
        changes: [],
        transcript: [],
      });

      const recalled = knowledge.recall(save, 600, ["amiya"], "Did you talk about soup?", "canteen", "Doctor") ?? "";
      const lines = recalled.split("\n").filter(Boolean);
      expect(lines).toHaveLength(3);
      expect(recalled).toContain("Doctor");
      expect(recalled).not.toContain("the player");
    } finally {
      db.close();
    }
  });

  test("end-to-end turn injects upcoming shift, skipped appointment, debug.innerThought, and uses Doctor instead of 'the player'", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-embodiment-"));
    try {
      const charDir = join(dir, "characters", "amiya");
      await mkdir(join(charDir, "sprites", "base"), { recursive: true });
      await mkdir(join(charDir, "sprites", "face"), { recursive: true });
      await writeFile(join(charDir, "character.json"), JSON.stringify(AMIYA));
      await writeFile(join(charDir, "sprites", "base", "default.webp"), "x");
      await writeFile(join(charDir, "sprites", "face", "neutral.webp"), "x");
      await writeFile(join(charDir, "sprites", "face", "happy.webp"), "x");

      for (const loc of [CANTEEN, BRIDGE]) {
        const lDir = join(dir, "locations", loc.id);
        await mkdir(lDir, { recursive: true });
        await writeFile(join(lDir, "location.json"), JSON.stringify(loc));
        await writeFile(join(lDir, `${loc.id}.png`), "x");
      }

      await mkdir(join(dir, "presets"), { recursive: true });
      const shippedPreset = await Bun.file(
        join(import.meta.dir, "../../data/presets/arknights.json")
      ).text();
      await writeFile(join(dir, "presets", "arknights.json"), shippedPreset);

      const capturedPrompts: string[] = [];
      let callNum = 0;
      const provider: LLMProvider = {
        kind: "test",
        model: "test-model",
        async generateTurn(ctx) {
          callNum += 1;
          capturedPrompts.push(ctx.messages.map((m) => m.content).join("\n"));
          if (callNum === 1) {
            return {
              rawText: [
                `<mind>Doctor walked up while I'm having lunch.</mind>`,
                `<beat face="neutral">"Doctor. Did you get a chance to eat?"</beat>`,
                `<state mood="calm" trust_delta="0" morale_delta="0" note="Eating lunch in canteen." />`,
              ].join("\n"),
            };
          }
          if (callNum === 2) {
            return {
              rawText: [
                `<mind>I am eating lunch and have Bridge duty at 11:30.</mind>`,
                `<beat face="neutral">"Doctor. Catching a quick meal before my shift."</beat>`,
                `<appointment dayOffset="0" time="10:45" location="canteen" duration="15" activity="Quick tea" />`,
                `<state mood="calm" trust_delta="1" morale_delta="-1" note="Need to leave for Bridge soon." />`,
              ].join("\n"),
            };
          }
          return {
            rawText: [
              `<mind>They missed our tea earlier, and Bridge shift is right around the corner.</mind>`,
              `<beat face="neutral">"You never made it back for tea earlier."</beat>`,
              `<state mood="calm" trust_delta="0" morale_delta="-1" note="Heading to Bridge." />`,
            ].join("\n"),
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
          initialWeekdayIndex: 0, // Mon
          initialMinuteOfDay: 10 * 60 + 15, // 10:15 (during 10:00-11:00 canteen, 11:30 bridge next)
        },
      });

      // Opening uses persona name (Doctor) rather than "The player"
      const openRes = await app.request("/api/chat/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "amiya" }),
      });
      expect(openRes.status).toBe(200);
      expect(capturedPrompts[0]).not.toContain("The player just walked up");
      expect(capturedPrompts[0]).toContain("Current schedule: 10:00–11:00 at Canteen");
      expect(capturedPrompts[0]).toContain("Coming up next: Control Bridge at 11:30");

      // Turn 1 proposes appointment at 10:45 -> accept -> move to bridge & wait past 11:00 so it's skipped
      const turn1Res = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "amiya", message: "Let's grab tea at 10:45." }),
      });
      expect(turn1Res.status).toBe(200);
      const turn1 = (await turn1Res.json()) as ChatTurnResult;
      expect(turn1.debug?.innerThought).toBe("I am eating lunch and have Bridge duty at 11:30.");
      expect(turn1.beats[0]?.dialogue).toContain("Catching a quick meal");

      // Accept the appointment, then wait at Bridge so it becomes skipped
      const appts = (await (await app.request("/api/appointments")).json()) as {
        appointments: Array<{ id: string }>;
      };
      if (appts.appointments[0]) {
        await app.request(`/api/appointments/${appts.appointments[0].id}/respond`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "accept", saveId: "slot_default" }),
        });
        await app.request("/api/world/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetLocationId: "bridge" }),
        });
        await app.request("/api/world/wait", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes: 55 }),
        });
      }

      // Next turn injects the skipped appointment AND previous statusNote AND strips prior <mind>
      const turn2Res = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "amiya", message: "Hey Amiya." }),
      });
      expect(turn2Res.status).toBe(200);
      const turn2 = (await turn2Res.json()) as ChatTurnResult;
      const turn2Prompt = turn2.debug!.messages.map((m) => m.content).join("\n");
      expect(turn2Prompt).toContain("Need to leave for Bridge soon.");
      expect(turn2Prompt).toContain("Unresolved missed plan");
      expect(turn2Prompt).not.toContain("I am eating lunch and have Bridge duty at 11:30.");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
