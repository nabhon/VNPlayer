import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { LorebookConfig } from "@vnplayer/shared";
import { evaluateLorebooks } from "../src/engine/lorebook.ts";

describe("Thai/EN explicit, fantasy anatomy, and scent/musk/smegma on-demand lorebooks", () => {
  test("triggers accurately on casual Thai and English keywords without tone bleed or false positives", async () => {
    const rawMain = await readFile(
      resolve(import.meta.dir, "../../data/lorebooks/explicit_rp_and_fantasy_anatomy.json"),
      "utf-8"
    );
    const rawScent = await readFile(
      resolve(import.meta.dir, "../../data/lorebooks/scent_musk_and_smegma_play.json"),
      "utf-8"
    );
    const mainBook = JSON.parse(rawMain) as LorebookConfig;
    const scentBook = JSON.parse(rawScent) as LorebookConfig;

    expect(mainBook.entries.length).toBe(34);
    expect(scentBook.entries.length).toBe(3);

    const evalBook = (book: LorebookConfig, playerMessage: string) =>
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

    // Normal everyday chat triggers 0 entries in both lorebooks
    expect(evalBook(mainBook, "สวัสดีตอนเช้าครับ ไปกินกาแฟที่โรงอาหารกันไหม")).toEqual([]);
    expect(evalBook(scentBook, "สวัสดีตอนเช้าครับ ไปกินกาแฟที่โรงอาหารกันไหม")).toEqual([]);

    // ASCII whole-word boundary prevents false positives (e.g. "peacock" must not trigger "cock")
    expect(evalBook(mainBook, "I saw a colorful peacock in the garden today.")).toEqual([]);

    // Split entries stay isolated (no tone bleed!)
    expect(evalBook(mainBook, "นี่ครั้งแรกของฉันเลยนะ ยังซิงอยู่")).toEqual([29]);
    expect(evalBook(mainBook, "แป๊บเดียวก็แตกแล้ว แตกไวจัง")).toEqual([30]);
    expect(evalBook(mainBook, "เมาแล้วอ่ะ มึนเหล้าจัง")).toEqual([25]);
    expect(evalBook(mainBook, "ห้ามไปหาใครนะ เป็นของฉันคนเดียว")).toEqual([26]);
    expect(evalBook(mainBook, "เธอเป็นสาวดุ้นเหรอ")).toEqual([0, 4]);

    // Natural Thai slang triggers accurately
    expect(evalBook(mainBook, "ควยหมาของเธอใหญ่จัง ปมบวมแล้ว")).toEqual([0, 1]);
    expect(evalBook(mainBook, "โม๊คให้หน่อย มิดด้ามเลยนะ")).toEqual([0, 6]);
    expect(evalBook(mainBook, "แหวกกกนแล้วใส่ไข่สั่นเข้าไป")).toEqual([12, 13]);
    expect(evalBook(mainBook, "ใช้ตีนเขี่ยหน่อยสิ เลียตีนให้")).toEqual([18]);
    expect(evalBook(mainBook, "ขึ้นมานั่งทับหน้าฉันเลย")).toEqual([19]);
    expect(evalBook(mainBook, "โดนยาโป๊จนตาเหลือกน้ำลายยืดเลย")).toEqual([33]);

    // Dedicated scent / musk / smegma lorebook triggers accurately on casual Thai
    expect(evalBook(scentBook, "ขอดมจั๊กกับกลิ่นเหงื่อหน่อย เหม็นหืนดีจัง")).toEqual([0]);
    expect(evalBook(scentBook, "ขอดมกกนใช้แล้วหน่อยสิ")).toEqual([0, 1]);
    expect(evalBook(scentBook, "ไม่ได้ล้างเลยมีขี้เปียกติดหนังหุ้มปลาย")).toEqual([2]);
  });
});
