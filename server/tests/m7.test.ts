import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ChatHistoryEntry,
  GroupTurnResult,
  LoadedCharacter,
} from "@vnplayer/shared";
import { makeGroupKey, pickNextGroupSpeaker } from "../src/engine/groupTurn.ts";
import { createApp } from "../src/app.ts";
import { TestStubProvider } from "./testProvider.ts";

function makeChar(id: string, name: string): LoadedCharacter {
  return {
    id,
    name,
    shortDescription: `${name} description`,
    attributes: {
      gender: "Female",
      species: "Human",
      age: "19",
      height: "160 cm",
      weight: "50 kg",
      eyeColor: "Brown",
      hairColor: "Black",
      hairStyle: "Short",
      likes: [],
      dislikes: [],
      personality: "Friendly",
      speechStyle: "Casual",
      backstory: "Test",
    },
    defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
    routine: [
      {
        days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        from: "08:00",
        to: "18:00",
        locationId: "classroom",
        base: "default",
      },
    ],
    availableBases: ["default"],
    availableFaces: ["neutral", "happy", "surprise", "blush"],
  };
}

describe("Milestone 7: Group Turn Manager", () => {
  const hana = makeChar("hana", "Hana Sato");
  const ren = makeChar("ren", "Ren Takahashi");
  const yuki = makeChar("yuki", "Yuki Mori");

  test("makeGroupKey produces stable order-independent keys", () => {
    expect(makeGroupKey(["hana", "ren"])).toBe("hana+ren");
    expect(makeGroupKey(["ren", "hana", "hana"])).toBe("hana+ren");
  });

  test("pickNextGroupSpeaker prioritizes explicit target, then name mention, then round-robin", () => {
    const group = [hana, ren, yuki];
    expect(pickNextGroupSpeaker(group, "hana", "Hey Yuki, what do you think?").id).toBe(
      "yuki"
    );
    expect(pickNextGroupSpeaker(group, "hana", "Hello everyone!", "ren").id).toBe(
      "ren"
    );
    expect(pickNextGroupSpeaker(group, "hana", "What a nice day!").id).toBe("ren");
    expect(pickNextGroupSpeaker(group, "ren", undefined).id).toBe("yuki");
    expect(pickNextGroupSpeaker(group, "yuki", undefined).id).toBe("hana");
  });
});

describe("Milestone 7: Group Chat API & NPC <-> NPC Exchanges", () => {
  test("supports group turn, NPC-to-NPC continue, regenerate, and multi-speaker SQLite history", async () => {
    const tempData = await mkdtemp(join(tmpdir(), "vnplayer-m7-"));
    try {
      // Seed 2 characters, 1 location, 1 preset in isolated temp dataRoot
      for (const c of [makeChar("hana", "Hana Sato"), makeChar("ren", "Ren Takahashi")]) {
        const dir = join(tempData, "characters", c.id);
        await mkdir(join(dir, "sprites", "base"), { recursive: true });
        await mkdir(join(dir, "sprites", "face"), { recursive: true });
        await writeFile(join(dir, "character.json"), JSON.stringify(c), "utf-8");
      }
      const locDir = join(tempData, "locations", "classroom");
      await mkdir(locDir, { recursive: true });
      await writeFile(
        join(locDir, "location.json"),
        JSON.stringify({
          id: "classroom",
          name: "Classroom",
          description: "Test room",
          background: "classroom.webp",
          slots: [
            { id: "slot_1", xPercent: 30, yPercent: 60, scale: 0.75, zIndex: 2 },
            { id: "slot_2", xPercent: 70, yPercent: 60, scale: 0.75, zIndex: 2 },
          ],
        }),
        "utf-8"
      );
      await mkdir(join(tempData, "presets"), { recursive: true });
      await writeFile(
        join(tempData, "presets", "default_vn.json"),
        JSON.stringify({
          id: "default_vn",
          name: "Default",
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
          blocks: [
            { id: "sys", name: "Sys", role: "system", enabled: true, content: "Roleplay as {{char}}." },
            { id: "hist", name: "Hist", role: "history", enabled: true, content: "" },
          ],
        }),
        "utf-8"
      );

      const app = createApp({
        provider: new TestStubProvider(),
        dataRoot: tempData,
        dbPath: ":memory:",
        worldStateOptions: {
          initialLocationId: "classroom",
          initialDay: 1,
          initialWeekdayIndex: 0,
          initialMinuteOfDay: 510, // 08:30
        },
      });

      // 1. Player addresses Ren in group chat -> Ren replies (+5m -> 08:35)
      const turnRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "ren"],
          message: "Ren, do you prefer coffee or tea?",
        }),
      });
      expect(turnRes.status).toBe(200);
      const turn = (await turnRes.json()) as GroupTurnResult;
      expect(turn.groupKey).toBe("hana+ren");
      expect(turn.speakerCharacterId).toBe("ren");
      expect(turn.clock.formattedTime).toBe("08:35");
      expect(
        turn.debug!.messages.some((m) =>
          m.content.includes("[Group Conversation Active]")
        )
      ).toBe(true);

      // 2. NPC <-> NPC exchange -> Hana responds directly to Ren (+2m -> 08:37)
      const contRes = await app.request("/api/chat/group/continue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "ren"],
          lastSpeakerId: "ren",
        }),
      });
      expect(contRes.status).toBe(200);
      const cont = (await contRes.json()) as GroupTurnResult;
      expect(cont.speakerCharacterId).toBe("hana");
      expect(cont.clock.formattedTime).toBe("08:37");
      expect(cont.beats.length).toBeGreaterThanOrEqual(1);
      // Hana's prompt should include Ren's previous line labeled [Ren Takahashi]
      expect(
        cont.debug!.messages.some((m) => m.content.includes("[Ren Takahashi]:"))
      ).toBe(true);

      // 3. Regenerate Hana's group reply -> clock stays 08:37, history stays 3 messages
      const regenRes = await app.request("/api/chat/group/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "ren"],
          speakerCharacterId: "hana",
        }),
      });
      expect(regenRes.status).toBe(200);
      const regen = (await regenRes.json()) as GroupTurnResult;
      expect(regen.clock.formattedTime).toBe("08:37");

      // 4. Verify group history has 3 messages: user -> ren -> hana
      const histRes = await app.request(
        "/api/chat/group/history?participants=ren,hana"
      );
      expect(histRes.status).toBe(200);
      const histData = (await histRes.json()) as {
        groupKey: string;
        history: ChatHistoryEntry[];
      };
      expect(histData.groupKey).toBe("hana+ren");
      expect(histData.history.length).toBe(3);
      expect(histData.history[0]!.role).toBe("user");
      expect(histData.history[1]!.speakerCharacterId).toBe("ren");
      expect(histData.history[2]!.speakerCharacterId).toBe("hana");

      // 5. Auto-chained group turn (autoChain: 2 -> A -> B -> A automatically!)
      const chainRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "ren"],
          message: "What do you both think about studying at the cafe?",
          lastSpeakerId: "hana",
          autoChain: 2,
          delivery: { mood: "sad", expression: "forced_smile" },
        }),
      });
      expect(chainRes.status).toBe(200);
      const chainData = (await chainRes.json()) as GroupTurnResult;
      expect(chainData.turns.length).toBe(3);
      const tail = chainData.debug!.messages.at(-1)!.content;
      expect(tail).toContain("line that started this exchange");
      expect(tail).toContain("strained smile");
      const retry = await app.request("/api/chat/group/regenerate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participantIds: ["ren", "hana"] }),
      });
      expect(retry.status).toBe(200);
      expect((await retry.json() as GroupTurnResult).debug!.messages.at(-1)!.content).toBe(tail);
      expect(chainData.turns.map((t) => t.speakerCharacterId)).toEqual([
        "ren",
        "hana",
        "ren",
      ]);

      // 6. Solo chat still injects [People Nearby in ...] even when preset omits {{nearbyNpcs}}
      const soloRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Who else is in the room with us?",
        }),
      });
      expect(soloRes.status).toBe(200);
      const soloData = (await soloRes.json()) as {
        debug: { messages: Array<{ content: string }> };
      };
      const soloPrompt = soloData.debug.messages.map((m) => m.content).join("\n");
      expect(soloPrompt).toContain("[People Nearby in Classroom]");
      expect(soloPrompt).toContain("Ren Takahashi");
      expect(soloPrompt).not.toContain("[Current player delivery]");
      const post = (route: string, body: object) => app.request("/api/chat/" + route, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", ...body }),
      });
      const message = "ไม่เป็นไร";
      const delivery = { mood: "sad", expression: "forced_smile" } as const;
      const invalid = await post("turn", { message, delivery: { mood: "toString" } });
      expect(invalid.status).toBe(400);
      const response = await post("turn", { message, delivery });
      expect(response.status).toBe(200);
      const messages = (await response.json() as typeof soloData).debug.messages;
      expect(messages.at(-1)!.content).toContain("subdued, heavy voice");
      expect(messages.at(-1)!.content).toContain("strained smile");
      expect(messages.some(m => m.content.includes(message) && m.content.includes("strained smile"))).toBe(true);
      const historyRes = await app.request("/api/chat/history/hana");
      const saved = (await historyRes.json() as { history: ChatHistoryEntry[] }).history.at(-2)!;
      expect(saved.rawText).toBe(message);
      expect(saved.delivery).toEqual(delivery);
      const soloRetry = await post("regenerate", { delivery: { mood: "happy" } });
      expect((await soloRetry.json() as typeof soloData).debug.messages.at(-1)).toEqual(messages.at(-1));
      const next = await post("turn", { message: "All good now." });
      const nextPrompt = (await next.json() as typeof soloData).debug.messages.map(m => m.content).join(" ");
      expect(nextPrompt).toContain("[Earlier delivery: Tone: Sad / Expression: Forced smile]");
      expect(nextPrompt).not.toContain("[Current player delivery]");
    } finally {
      await rm(tempData, { recursive: true, force: true });
    }
  });
});
