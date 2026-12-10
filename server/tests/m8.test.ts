import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatTurnResult, MemoryEntry } from "@vnplayer/shared";
import { openDatabase } from "../src/db/connection.ts";
import { DatabaseRepository } from "../src/db/repository.ts";
import { createApp } from "../src/app.ts";
import { TestStubProvider } from "./testProvider.ts";

describe("Milestone 8: SQLite FTS5 Memory Index", () => {
  test("indexes memory entries, recalls by keyword, and cleans up on delete", () => {
    const db = openDatabase(":memory:");
    const repo = new DatabaseRepository(db);

    repo.createSave({
      id: "save_1",
      name: "Test",
      playerName: "Player",
      currentLocationId: "classroom",
      day: 1,
      weekdayIndex: 0,
      minuteOfDay: 510,
    });

    const e1 = repo.addMemoryEntry({
      saveId: "save_1",
      characterId: "hana",
      day: 1,
      locationId: "cafe",
      participants: "Player, Hana",
      content: "Hana showed her favorite watercolor sketchbook during the rainstorm.",
    });
    repo.addMemoryEntry({
      saveId: "save_1",
      characterId: "hana",
      day: 2,
      locationId: "classroom",
      participants: "Player, Hana, Gravel",
      content: "Debated whether iced matcha or espresso is better for exam cramming.",
    });

    const matchSketch = repo.searchMemories(
      "save_1",
      "hana",
      "Did you bring your sketchbook today?",
      3
    );
    expect(matchSketch.length).toBe(1);
    expect(matchSketch[0]!.id).toBe(e1.id);

    const noMatch = repo.searchMemories(
      "save_1",
      "hana",
      "Let's go play basketball on the roof!",
      3
    );
    expect(noMatch.length).toBe(0);

    // Delete single entry -> no longer recalled
    expect(repo.deleteMemoryEntry(e1.id)).toBe(true);
    expect(
      repo.searchMemories("save_1", "hana", "sketchbook", 3).length
    ).toBe(0);

    // Delete save -> cascades remaining FTS5 rows
    expect(repo.deleteSave("save_1")).toBe(true);
    expect(
      repo.searchMemories("save_1", "hana", "matcha espresso", 3).length
    ).toBe(0);

    db.close();
  });
});

describe("Milestone 8: Auto-Summary & FTS5 Recall in Chat Turn", () => {
  test("auto-summarizes after N messages and recalls indexed memories on keyword match", async () => {
    const tempData = await mkdtemp(join(tmpdir(), "vnplayer-m8-"));
    try {
      const charDir = join(tempData, "characters", "hana");
      await mkdir(join(charDir, "sprites", "base"), { recursive: true });
      await mkdir(join(charDir, "sprites", "face"), { recursive: true });
      await writeFile(
        join(charDir, "character.json"),
        JSON.stringify({
          id: "hana",
          name: "Hana Sato",
          shortDescription: "Cheerful classmate",
          attributes: {
            gender: "Female",
            species: "Human",
            age: "19",
            height: "162 cm",
            weight: "50 kg",
            eyeColor: "Amber",
            hairColor: "Brown",
            hairStyle: "Wavy",
            likes: ["Sketchbooks"],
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
        }),
        "utf-8"
      );

      const locDir = join(tempData, "locations", "classroom");
      await mkdir(locDir, { recursive: true });
      await writeFile(
        join(locDir, "location.json"),
        JSON.stringify({
          id: "classroom",
          name: "Classroom",
          description: "Sunlit room",
          background: "classroom.webp",
          slots: [{ id: "slot_1", xPercent: 50, yPercent: 60, scale: 0.75, zIndex: 2 }],
        }),
        "utf-8"
      );

      await mkdir(join(tempData, "presets"), { recursive: true });
      await writeFile(
        join(tempData, "presets", "default_vn.json"),
        JSON.stringify({
          id: "default_vn",
          name: "Auto Summary Test",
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
            maxHistoryMessages: 20,
            autoSummarize: true,
            summarizeThreshold: 4,
            keepRecentMessages: 2,
            enableMemoryRecall: true,
            maxRecalledMemories: 3,
          },
          blocks: [
            { id: "sys", name: "Sys", role: "system", enabled: true, content: "Roleplay as {{char}}." },
            { id: "mem", name: "Mem", role: "system", enabled: true, content: "{{memorySummary}}" },
            { id: "hist", name: "Hist", role: "history", enabled: true, content: "" },
          ],
        }),
        "utf-8"
      );

      const app = createApp({ dataRoot: tempData, dbPath: ":memory:", provider: new TestStubProvider() });

      // Send 3 turns (6 messages > threshold 4) — turn 1 mentions "telescope"
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "I brought my antique brass telescope for stargazing tonight!",
        }),
      });
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", message: "Class was really long today." }),
      });
      // On Turn 3, history has 4 unsummarized messages -> triggers auto-summarize!
      await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: "hana", message: "What's for lunch?" }),
      });

      const memRes = await app.request("/api/chat/memory/hana");
      expect(memRes.status).toBe(200);
      const memData = (await memRes.json()) as {
        memory: { summary: string; lastSummarizedMsgId: number };
        entries: MemoryEntry[];
      };
      expect(memData.memory.lastSummarizedMsgId).toBeGreaterThan(0);
      expect(memData.entries.length).toBeGreaterThanOrEqual(1);

      // Now mention "telescope" again -> FTS5 recalls the indexed memory into debug.messages!
      const recallTurnRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Remember the telescope I mentioned earlier?",
        }),
      });
      expect(recallTurnRes.status).toBe(200);
      const recallTurn = (await recallTurnRes.json()) as ChatTurnResult;
      const promptJoined = recallTurn.debug!.messages
        .map((m) => m.content)
        .join("\n");
      expect(promptJoined).toContain("[Recalled Past Memories]");
      expect(promptJoined.toLowerCase()).toContain("telescope");
    } finally {
      await rm(tempData, { recursive: true, force: true });
    }
  });
});
