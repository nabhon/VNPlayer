import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { LorebookConfig } from "@vnplayer/shared";
import { evaluateLorebooks } from "../src/engine/lorebook.ts";

describe("Thai/EN explicit & fantasy anatomy on-demand lorebook", () => {
  test("triggers accurately on Thai and English keywords without false positives on normal chat", async () => {
    const raw = await readFile(
      resolve(import.meta.dir, "../../data/lorebooks/explicit_rp_and_fantasy_anatomy.json"),
      "utf-8"
    );
    const book = JSON.parse(raw) as LorebookConfig;
    expect(book.entries.length).toBe(16);

    const evalMsg = (playerMessage: string) =>
      evaluateLorebooks({
        lorebooks: [book],
        playerMessage,
        history: [],
        locationName: "Doctor's Office",
        locationDescription: "Command office",
        characterNames: ["Amiya"],
      })
        .map((t) => t.entry.uid)
        .sort((a, b) => a - b);

    // Normal everyday chat triggers 0 entries (zero token overhead)
    expect(evalMsg("สวัสดีตอนเช้าครับ ไปกินกาแฟที่โรงอาหารกันไหม")).toEqual([]);

    // ASCII whole-word boundary prevents false positives (e.g. "peacock" must not trigger "cock")
    expect(evalMsg("I saw a colorful peacock in the garden today.")).toEqual([]);

    // Thai on-the-fly canine anatomy triggers register (0) + canine/knotting (1)
    expect(evalMsg("ควยหมาของเธอใหญ่จัง ปมเริ่มบวมแล้ว")).toEqual([0, 1]);

    // English equine anatomy triggers register (0) + equine/size (2)
    expect(evalMsg("His massive horse cock flared wide.")).toEqual([0, 2]);

    // Arknights halo / tail / heat traits trigger demi-human entry (4)
    expect(evalMsg("อย่าดึงหางสิ แล้วก็อย่าจับวงแหวนด้วย")).toEqual([4]);

    // Oral & anal Thai keywords trigger register (0) + oral (5) / anal (6)
    expect(evalMsg("อมควยให้หน่อยแล้วค่อยเย็ดตูดนะ")).toEqual([0, 5, 6]);

    // Dom/Sub + Bondage keywords trigger (9) + (10)
    expect(evalMsg("คุกเข่าลงสิเด็กดี เดี๋ยวฉันจะมัดมือแล้วปิดตาไว้")).toEqual([9, 10]);

    // Watersports Thai keywords trigger register (0) + watersports (14)
    expect(evalMsg("อั้นไม่ไหวแล้วจะเยี่ยวราดแล้ว")).toEqual([0, 14]);

    // Aftercare triggers (15)
    expect(evalMsg("เสร็จแล้วมานอนกอดกันนะ")).toEqual([15]);
  });
});
