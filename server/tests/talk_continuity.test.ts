import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { TestStubProvider } from "./testProvider.ts";
import { legacyWorld } from "./legacyWorld.ts";
import { loadCharacters } from "../src/loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn } from "../src/engine/parser.ts";
import { parseOptions } from "../src/engine/conversationContext.ts";
import type { ChatMessagePayload, LoadedCharacter } from "@vnplayer/shared";

const dataRoot = await legacyWorld();
const [speaker] = await loadCharacters(dataRoot);
const other: LoadedCharacter = { ...speaker, id: "mei", name: "Mei" };

test("tags and tools bound delivery cues and validate group-only listener reactions", () => {
  const tags = '<beat face="happy" pause="5000" speed="slow">Hello<reaction character="mei" face="blush" fx="nod" /></beat>';
  const args = { beats: [{ face: "happy", dialogue: "Hello", pauseBeforeMs: 5000, speed: "slow",
    reaction: { character: "mei", face: "blush", fx: "nod" } }] };
  const group = [speaker, other];
  const tag = parseTagTurn(tags, speaker, "default", 3, "neutral", [], "cafe", false, null, group);
  const tool = parseToolTurn(args, speaker, "default", 3, "neutral", [], "cafe", false, null, group);
  expect(tag.beats).toEqual(tool.beats);
  expect(tag.beats[0]).toMatchObject({ dialogue: "Hello", speed: "slow", pauseBeforeMs: 1200,
    reaction: { characterId: "mei", face: "blush", fx: "nod" } });
  expect(parseTagTurn(tags, speaker, "default").beats[0].reaction).toBeUndefined();
  expect(parseToolTurn(args, speaker, "default", 3, "neutral", [], "cafe", true, null, group)
    .beats[0].reaction).toBeUndefined();
  const self = tags.replace("mei", "hana");
  expect(parseTagTurn(self, speaker, "default", 3, "neutral", [], "cafe", false, null, group)
    .beats[0].reaction).toBeUndefined();
  expect(parseTagTurn(tags.repeat(3), speaker, "default", 3, "neutral", [], "cafe", false, null, group)
    .beats.filter((b) => b.reaction)).toHaveLength(2);
});

test("Choices returns replies and interactions from one read-only generation", async () => {
  const provider = new TestStubProvider();
  let calls = 0;
  provider.summarize = async (messages: readonly ChatMessagePayload[]) => {
    calls++;
    expect(messages[0].content).toContain("Classroom");
    return JSON.stringify({ choices: ["One", "Two", "Three"], interactions: ["*I wave.*", "*I smile.*"] });
  };
  const app = createApp({ dataRoot, provider });
  const response = await app.request("/api/chat/choices", { method: "POST",
    body: JSON.stringify({ characterId: "hana" }) });
  expect(await response.json()).toEqual({ choices: ["One", "Two", "Three"], interactions: ["*I wave.*", "*I smile.*"] });
  expect(calls).toBe(1);
  expect(parseOptions('["old","old"]').choices).toEqual(["old"]);
  expect(parseOptions('{"choices":null}').choices).toHaveLength(0);
});

test("interaction choices use recent dialogue and validate category, call mode and addressee before generation", async () => {
  const provider = new TestStubProvider();
  const prompts: string[] = [];
  const temps: Array<number | undefined> = [];
  provider.summarize = async (messages, _maxTokens, temperature) => {
    prompts.push(messages.map((m) => m.content).join("\n"));
    temps.push(temperature);
    return JSON.stringify({ choices: ["One", "Two", "Three"], interactions: ["Unrelated"] });
  };
  const app = createApp({ dataRoot, provider });
  const post = (path: string, body: object) => app.request("/api/chat/" + path, {
    method: "POST", body: JSON.stringify({ characterId: "hana", ...body }),
  });
  expect((await post("turn", { message: "How was the report?" })).status).toBe(200);
  for (const invalid of [
    { interaction: "unknown" }, { interaction: "gesture", isRemoteCall: true },
    { interaction: "invite", targetSpeakerId: "missing" },
  ]) {
    expect((await post("choices", invalid)).status).toBe(400);
  }
  expect(prompts).toHaveLength(0);
  const response = await post("choices", { interaction: "comfort", isRemoteCall: true });
  expect(await response.json()).toEqual({ choices: ["One", "Two", "Three"] });
  expect(prompts).toHaveLength(1);
  for (const text of ["comfort:", "How was the report?", "Remote call", "Classroom"]) {
    expect(prompts[0]).toContain(text);
  }
  for (const isRemoteCall of [false, true]) {
    const intimate = await post("choices", { interaction: "intimate", isRemoteCall });
    expect(await intimate.json()).toEqual({ choices: ["One", "Two", "Three"] });
    const prompt = prompts.at(-1)!;
    for (const text of ["intimate:", "How was the report?", "mood", "trust", "Personality:", "consent",
      isRemoteCall ? "words alone" : "Public setting"]) expect(prompt).toContain(text);
  }
  expect(prompts).toHaveLength(3);
  expect(temps).toEqual([0.85, 0.85, 0.85]);
  expect(prompts[0]).toContain("[COMFORT]");
});

test("movement survives reload and previews, applies once, and regenerates with the same context", async () => {
  const db = openDatabase(":memory:");
  try {
    const provider = new TestStubProvider();
    let app = createApp({ dataRoot, provider, db });
    const post = (path: string, body: object) => app.request("/api/" + path, { method: "POST", body: JSON.stringify(body) });
    const msg = { characterId: "hana", message: "What next?" };
    const move = await post("world/move", { targetLocationId: "cafe", companionCharacterIds: ["hana"] });
    expect(move.status).toBe(200);
    app = createApp({ dataRoot, provider, db });
    let captured = "";
    provider.summarize = async (messages) => { captured = messages[0].content; return '["Hello"]'; };
    await post("chat/choices", { ...msg, interaction: "observe" });
    expect(captured).toContain("Travelled together");
    for (const [path, expected] of [
      ["turn", true], ["regenerate", true], ["regenerate", true], ["turn", false],
    ] as const) {
      const result = await post("chat/" + path, msg);
      expect(result.status).toBe(200);
      const data = await result.json() as { debug: { messages: ChatMessagePayload[] } };
      const used = data.debug.messages.some((m) => m.content.includes("Travelled together"));
      expect(used).toBe(expected);
    }
  } finally { db.close(); }
});

test("no preset on disk uses a non-writing starter and generates a playable turn", async () => {
  const temp = await mkdtemp(join(tmpdir(), "no-preset-"));
  try {
    const { seedWorld } = await import("./seedWorld.ts");
    await seedWorld(temp);
    const path = join(temp, "presets", "default_vn.json");
    await rm(path);
    const app = createApp({ dataRoot: temp, provider: new TestStubProvider() });
    const res = await app.request("/api/chat/turn", { method: "POST", body: JSON.stringify({ characterId: "hana", message: "Hi!" }) });
    expect(res.status).toBe(200);
    const data = await res.json() as { debug: { messages: ChatMessagePayload[] } };
    expect(data.debug.messages[0].content).toContain("Play Hana Sato");
    expect(await Bun.file(join(temp, "presets/arknights.json")).exists()).toBe(false);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
