import { describe, expect, test } from "bun:test";
import type {
  ChatTurnResult,
  OpenConversationResult,
  UserPersona,
} from "@vnplayer/shared";
import { createClock, getElapsedMinutes } from "../src/engine/clock.ts";
import { createApp } from "../src/app.ts";
import { legacyWorld } from "./legacyWorld.ts";
import { TestStubProvider } from "./testProvider.ts";

const dataRoot = await legacyWorld();

describe("Milestone 6: Elapsed Time Helper", () => {
  test("computes elapsed minutes across hours and days", () => {
    const t1 = createClock(1, 0, 8 * 60 + 30); // Day 1 08:30
    expect(getElapsedMinutes(1, 8 * 60 + 30, t1)).toBe(0);

    const t2 = createClock(1, 0, 10 * 60 + 30); // Day 1 10:30 (+120m)
    expect(getElapsedMinutes(1, 8 * 60 + 30, t2)).toBe(120);

    const t3 = createClock(2, 1, 8 * 60 + 30); // Day 2 08:30 (+1440m)
    expect(getElapsedMinutes(1, 8 * 60 + 30, t3)).toBe(1440);

    expect(getElapsedMinutes(null, null, t1)).toBeNull();
  });
});

describe("Milestone 6: Persona, Nearby NPC Awareness, Regenerate & Time-Gap Openings", () => {
  test("saves User Persona and injects {{userPersona}} and enriched {{nearbyNpcs}} into prompts", async () => {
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

    const putRes = await app.request("/api/persona", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "kaito",
        name: "Kaito",
        gender: "Male",
        species: "Human",
        appearance: "Tall with messy dark hair.",
        personality: "Calm and curious.",
        notes: "Transfer student.",
      } satisfies UserPersona),
    });
    expect(putRes.status).toBe(200);

    const turnRes = await app.request("/api/chat/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", message: "Hey Hana!" }),
    });
    expect(turnRes.status).toBe(200);
    const turn = (await turnRes.json()) as ChatTurnResult;
    const promptText = turn.debug!.messages.map((m) => m.content).join("\n");

    expect(promptText).toContain("[Player: Kaito (Male, Human)]");
    expect(promptText).toContain("Tall with messy dark hair.");
    expect(promptText).toContain("Nearby NPCs:");
  });

  test("POST /api/chat/open generates opening on first meet & after >= 90m gap, resumes when recent", async () => {
    const app = createApp({
      dataRoot,
      provider: new TestStubProvider(),
      worldStateOptions: {
        initialLocationId: "classroom",
        initialDay: 1,
        initialWeekdayIndex: 0,
        initialMinuteOfDay: 510, // 08:30
      },
    });

    // 1. First meeting -> generates opening
    const firstOpen = await app.request("/api/chat/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", gapThresholdMinutes: 90 }),
    });
    expect(firstOpen.status).toBe(200);
    const firstData = (await firstOpen.json()) as OpenConversationResult;
    expect(firstData.mode).toBe("opening");
    expect(firstData.beats.length).toBeGreaterThanOrEqual(1);

    // 2. Wait 30 minutes (< 90m) -> resumes from last beat
    await app.request("/api/world/wait", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minutes: 30 }),
    });

    const recentOpen = await app.request("/api/chat/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", gapThresholdMinutes: 90 }),
    });
    expect(recentOpen.status).toBe(200);
    const recentData = (await recentOpen.json()) as OpenConversationResult;
    expect(recentData.mode).toBe("resume");
    expect(recentData.elapsedMinutes).toBe(30);

    // 3. Wait 120 minutes (>= 90m) -> generates a fresh opening
    await app.request("/api/world/wait", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minutes: 120 }),
    });

    const longGapOpen = await app.request("/api/chat/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", gapThresholdMinutes: 90 }),
    });
    expect(longGapOpen.status).toBe(200);
    const longGapData = (await longGapOpen.json()) as OpenConversationResult;
    expect(longGapData.mode).toBe("opening");
    expect(longGapData.elapsedMinutes).toBe(150);
  });

  test("POST /api/chat/regenerate replaces last assistant turn without duplicating history or advancing clock", async () => {
    const app = createApp({
      dataRoot,
      provider: new TestStubProvider(),
      worldStateOptions: {
        initialLocationId: "classroom",
        initialDay: 1,
        initialWeekdayIndex: 0,
        initialMinuteOfDay: 510, // 08:30
      },
    });

    // Play 1 turn (08:30 -> 08:35, 2 messages)
    const turnRes = await app.request("/api/chat/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana", message: "Nice morning!" }),
    });
    const turn = (await turnRes.json()) as ChatTurnResult;
    expect(turn.clock.formattedTime).toBe("08:35");

    // Regenerate -> clock stays 08:35, history length stays 2
    const regenRes = await app.request("/api/chat/regenerate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId: "hana" }),
    });
    expect(regenRes.status).toBe(200);
    const regen = (await regenRes.json()) as ChatTurnResult;
    expect(regen.clock.formattedTime).toBe("08:35");
    expect(regen.beats.length).toBe(3);

    const histRes = await app.request("/api/chat/history/hana");
    const histData = (await histRes.json()) as { history: unknown[] };
    expect(histData.history.length).toBe(2);

    // Delete last exchange -> history becomes empty
    const delRes = await app.request("/api/chat/last/hana", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { deletedCount: number; history: unknown[] };
    expect(delData.deletedCount).toBe(2);
    expect(delData.history.length).toBe(0);
  });

  test("AI move suggestion returns moveSuggestion and companion travel moves both player and NPC", async () => {
    const app = createApp({
      dataRoot,
      provider: new TestStubProvider(),
      worldStateOptions: {
        initialLocationId: "classroom",
        initialDay: 1,
        initialWeekdayIndex: 0,
        initialMinuteOfDay: 510, // 08:30 (Hana's routine is classroom, not cafe)
      },
    });

    const turnRes = await app.request("/api/chat/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        characterId: "hana",
        message: "Want to go to the cafe together?",
      }),
    });
    expect(turnRes.status).toBe(200);
    const turn = (await turnRes.json()) as ChatTurnResult;
    expect(turn.moveSuggestion).toBeDefined();
    expect(turn.moveSuggestion!.locationId).toBe("cafe");
    expect(turn.moveSuggestion!.locationName).toBe("Corner Cafe");

    // Accept move together -> moves to cafe and brings Hana along despite 08:45 routine
    const moveRes = await app.request("/api/world/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetLocationId: turn.moveSuggestion!.locationId,
        companionCharacterId: "hana",
      }),
    });
    expect(moveRes.status).toBe(200);
    const nextScene = (await moveRes.json()) as {
      location: { id: string };
      presentNpcs: Array<{ characterId: string }>;
    };
    expect(nextScene.location.id).toBe("cafe");
    expect(nextScene.presentNpcs.some((n) => n.characterId === "hana")).toBe(true);
  });
});
