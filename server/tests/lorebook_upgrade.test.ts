import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import type { ChatHistoryEntry, LorebookConfig } from "@vnplayer/shared";
import {
  evaluateLorebooks,
  normalizeLoreSearchText,
} from "../src/engine/lorebook.ts";
import { createApp } from "../src/app.ts";

function makeHistory(messages: string[]): ChatHistoryEntry[] {
  return messages.map((rawText, idx) => ({
    id: idx + 1,
    characterId: "amiya",
    role: idx % 2 === 0 ? "user" : "assistant",
    rawText,
    day: 1,
    formattedTime: "12:00",
    locationId: "office",
  }));
}

describe("Lorebook system upgrade", () => {
  test("normalizes elongated Thai/EN words without breaking double letters", () => {
    expect(normalizeLoreSearchText("เสียววววมาก")).toBe("เสียวมาก");
    expect(normalizeLoreSearchText("นมไหลลลล")).toBe("นมไหล");
    expect(normalizeLoreSearchText("soooo good pussy")).toBe("so good pussy");
  });

  test("flexible Thai regexes match natural phrasing variations without false positives", async () => {
    const raw = await readFile(
      resolve(import.meta.dir, "../../data/lorebooks/explicit_rp_and_fantasy_anatomy.json"),
      "utf-8"
    );
    const book = JSON.parse(raw) as LorebookConfig;

    const evalMsg = (playerMessage: string) =>
      evaluateLorebooks({
        lorebooks: [book],
        playerMessage,
        history: [],
        locationName: "Office",
        locationDescription: "",
        characterNames: ["Amiya"],
      });

    // Natural lactation phrasing ("จะมีนมไหม?") triggers uid 20 via regex
    const lact = evalMsg("จะมีนมไหม?");
    expect(lact.map((t) => t.entry.uid)).toContain(20);
    expect(lact.find((t) => t.entry.uid === 20)?.matchedBy).toBe("regex");

    // Ordinary "ดูดนม" stays Breast Play (14) and does NOT false-trigger Lactation (20)
    const breastOnly = evalMsg("ขอเธอช่วยดูดนมหน่อย");
    expect(breastOnly.map((t) => t.entry.uid)).toContain(14);
    expect(breastOnly.map((t) => t.entry.uid)).not.toContain(20);

    // Foot phrasing variation ("เอาตีนมาเขี่ยหน่อย") triggers uid 18
    expect(evalMsg("เอาตีนมาเขี่ยหน่อยสิ").map((t) => t.entry.uid)).toContain(18);

    // Elongated Thai slang ("เสียววววมาก ควยหมาาา") still triggers uid 0 & 1
    expect(evalMsg("เสียววววมาก ควยหมาาา").map((t) => t.entry.uid).sort((a, b) => a - b)).toEqual([0, 1]);
  });

  test("stateless sticky keeps entries active past scanDepth and expires after sticky window", () => {
    const book: LorebookConfig = {
      id: "sticky_test",
      name: "Sticky Test",
      enabled: true,
      scanDepth: 2,
      tokenBudget: 1024,
      recursiveScanning: false,
      entries: [
        {
          uid: 1,
          key: ["ควยหมา"],
          keysecondary: [],
          comment: "Canine",
          content: "Canine anatomy details",
          constant: false,
          selective: false,
          selectiveLogic: 0,
          order: 10,
          position: 4,
          depth: 1,
          disable: false,
          sticky: 4, // 4 turns = 8 messages
        },
      ],
    };

    // Triggered 6 messages ago (past scanDepth=2, within sticky=4*2=8)
    const active = evaluateLorebooks({
      lorebooks: [book],
      playerMessage: "อือ แรงอีกหน่อย",
      history: makeHistory([
        "ควยหมาของเธอใหญ่จัง",
        "reply 1",
        "msg 2",
        "reply 2",
        "msg 3",
        "reply 3",
      ]),
      locationName: "Room",
      locationDescription: "",
      characterNames: ["Amiya"],
    });
    expect(active).toHaveLength(1);
    expect(active[0]?.matchedBy).toBe("sticky");

    // Triggered 10 messages ago (past sticky=8 messages) -> expired
    const expired = evaluateLorebooks({
      lorebooks: [book],
      playerMessage: "อือ แรงอีกหน่อย",
      history: makeHistory([
        "ควยหมาของเธอใหญ่จัง",
        "r1",
        "m2",
        "r2",
        "m3",
        "r3",
        "m4",
        "r4",
        "m5",
        "r5",
      ]),
      locationName: "Room",
      locationDescription: "",
      characterNames: ["Amiya"],
    });
    expect(expired).toHaveLength(0);
  });

  test("honors per-entry scanDepth and prioritizes current-turn hits over stale matches in tokenBudget", () => {
    const book: LorebookConfig = {
      id: "rank_test",
      name: "Rank Test",
      enabled: true,
      scanDepth: 2,
      tokenBudget: 80, // only room for 1 entry (~60 tokens each)
      recursiveScanning: false,
      entries: [
        {
          uid: 1,
          key: ["oldtopic"],
          keysecondary: [],
          comment: "Stale Low Order Entry",
          content: "A".repeat(220),
          constant: false,
          selective: false,
          selectiveLogic: 0,
          order: 1, // lower static order, but only matched in old history!
          position: 1,
          disable: false,
          scanDepth: 6, // overrides book scanDepth=2
        },
        {
          uid: 2,
          key: ["newtopic"],
          keysecondary: [],
          comment: "Current Turn Hit",
          content: "B".repeat(220),
          constant: false,
          selective: false,
          selectiveLogic: 0,
          order: 100, // higher order, but matched right now in playerMessage!
          position: 1,
          disable: false,
        },
      ],
    };

    // With only oldtopic in message 5 ago, per-entry scanDepth=6 finds uid 1
    const depthCheck = evaluateLorebooks({
      lorebooks: [book],
      playerMessage: "just chatting",
      history: makeHistory(["oldtopic", "r1", "m2", "r2", "m3"]),
      locationName: "Office",
      locationDescription: "",
      characterNames: ["Amiya"],
    });
    expect(depthCheck.map((t) => t.entry.uid)).toEqual([1]);

    // When both match and budget only fits 1, current-turn hit (uid 2) beats stale hit (uid 1)
    const ranked = evaluateLorebooks({
      lorebooks: [book],
      playerMessage: "let's talk about newtopic now",
      history: makeHistory(["oldtopic", "r1", "m2", "r2", "m3"]),
      locationName: "Office",
      locationDescription: "",
      characterNames: ["Amiya"],
    });
    expect(ranked.map((t) => t.entry.uid)).toEqual([2]);
    expect(ranked[0]?.inCurrentMessage).toBe(true);
  });

  test("POST /api/lorebooks/test evaluates draft lorebook and returns match diagnostics", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-lore-test-"));
    try {
      const app = createApp({ dataRoot: dir, dbPath: ":memory:" });
      const res = await app.request("/api/lorebooks/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "จะมีนมไหม?",
          draftBook: {
            id: "draft",
            name: "Draft",
            enabled: false,
            scanDepth: 4,
            tokenBudget: 1024,
            recursiveScanning: false,
            entries: [
              {
                uid: 20,
                key: ["/(มี|กิน|ดื่ม|รีด).{0,6}นม/"],
                keysecondary: [],
                comment: "Lactation",
                content: "Lactation details",
                constant: false,
                selective: false,
                selectiveLogic: 0,
                order: 100,
                position: 4,
                depth: 1,
                disable: false,
              },
            ],
          },
        }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        triggered: Array<{ uid: number; matchedBy: string; comment: string }>;
        totalEstimatedTokens: number;
      };
      expect(data.triggered).toHaveLength(1);
      expect(data.triggered[0]?.uid).toBe(20);
      expect(data.triggered[0]?.matchedBy).toBe("regex");
      expect(data.totalEstimatedTokens).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
