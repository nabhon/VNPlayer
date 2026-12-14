import { expect, test } from "bun:test";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { Knowledge } from "../src/engine/knowledge.ts";
import { TestStubProvider } from "./testProvider.ts";
import { legacyWorld } from "./legacyWorld.ts";

const dataRoot = await legacyWorld();

test("only informed participants recall a fact, with secondhand attribution and save isolation", async () => {
  const db = openDatabase(":memory:");
  try {
    const provider = new TestStubProvider();
    const app = createApp({ dataRoot, db, provider });
    const memory = new Knowledge(db);
    const save = "slot_default";
    const summary = "They compared recipes for pumpkin soup.";
    memory.encounter(save, 500, {
      id: "lunch", day: 1, locationId: "cafe", pair: ["lin", "mei"], summary, changes: [], transcript: [],
    });
    const recall = (actors: string[]) => memory.recall(save, 550, actors, "What about the pumpkin?");
    expect(recall(["lin"])).toContain(summary);
    expect(recall(["lin", "mei"])).toContain(summary);
    expect(recall(["lin", "hana"])).toBe("");
    expect(memory.recall(save, 550, ["lin"], "Good morning")).toBe("");
    expect(memory.recall("other", 550, ["lin"], "pumpkin")).toBe("");
    const reports = await (await app.request("/api/memory/reports")).json() as { text: string }[];
    expect(recall(["hana"])).toBe("");
    const prompts: string[] = [];
    provider.summarize = async (messages) => {
      prompts.push(messages[0].content);
      return '["OK"]';
    };
    const post = (path: string, message = "") => app.request("/api/chat/" + path, { method: "POST",
      body: JSON.stringify({ characterId: "hana", message }) });
    await post("choices");
    expect(prompts[0]).not.toContain(summary);
    await post("turn", reports[0].text);
    expect(recall(["hana", "lin"])).toContain("secondhand");
    expect(recall(["lin"])).not.toContain("secondhand");
    await post("choices");
    expect(prompts[1]).toContain(summary);
    expect(prompts).toHaveLength(2);
    expect(new Knowledge(db).recall(save, 550, ["hana"], "pumpkin")).toContain("secondhand");
    expect(memory.recall(save, 501, ["hana"], "pumpkin")).toBe("");
  } finally { db.close(); }
});
