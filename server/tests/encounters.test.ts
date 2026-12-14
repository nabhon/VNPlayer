import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { seedWorld } from "./seedWorld.ts";
import { TestStubProvider } from "./testProvider.ts";
import type { EncounterRecord, RoamSceneState } from "@vnplayer/shared";

async function seedPair(root: string) {
  await seedWorld(root);
  const character = await Bun.file(join(root, "characters/hana/character.json")).json();
  for (const id of ["hana", "mei"]) {
    await mkdir(join(root, "characters", id), { recursive: true });
    await writeFile(join(root, "characters", id, "character.json"), JSON.stringify({
      ...character, id, name: id, routine: [{ days: ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],
        from: "00:00", to: "23:59", locationId: "canteen", activityId: "reading" }],
    }));
  }
  const cafe = await Bun.file(join(root, "locations/cafe/location.json")).json();
  await mkdir(join(root, "locations/canteen"));
  await writeFile(join(root, "locations/canteen/location.json"), JSON.stringify({
    ...cafe, id: "canteen", name: "Canteen", slots: [...cafe.slots, { ...cafe.slots[0], id: "other" }],
  }));
}

for (const trigger of ["wait", "skip", "sleep", "talk", "group", "call", "talkMove", "arrival", "talkArrival"] as const) {
  test("encounter trigger: " + trigger, async () => {
    const root = await mkdtemp(join(tmpdir(), "roam-roll-"));
    const db = openDatabase(":memory:");
    try {
      await seedPair(root);
      const trip = trigger === "arrival" || trigger === "talkArrival";
      if (trip) {
        const file = join(root, "characters/mei/character.json");
        const mei = await Bun.file(file).json();
        Object.assign(mei.routine[0], { flexible: true, locationId: "cafe" });
        await writeFile(file, JSON.stringify(mei));
      }
      const app = createApp({ db, dataRoot: root, provider: new TestStubProvider(), worldStateOptions: {
        initialLocationId: trigger === "talkMove" ? "cafe" : "canteen",
        initialMinuteOfDay: 510, rng: () => trigger === "skip" ? 0.24 : 0.19,
      } });
      const post = async (path: string, body = {}) => {
        const res = await app.request("/api/" + path, { method: "POST", body: JSON.stringify(body) });
        expect(res.status).toBe(200);
        return res.json();
      };
      const rolls = () => db.query("SELECT status FROM operator_encounters").all();
      if (trip) {
        db.run("INSERT INTO autonomy_settings VALUES('slot_default','normal')");
        db.run("INSERT INTO npc_overrides VALUES('slot_default','mei',505,555,?)", [JSON.stringify({
          actor: "mei", from: "cafe", to: "canteen", departure: 505, arrival: 515, leave: 545, end: 555,
        })]);
      }
      await app.request("/api/world/scene");
      expect(rolls()).toHaveLength(0);
      if (trigger === "wait") {
        await post("world/wait", { minutes: 15 });
        expect(rolls()).toHaveLength(0);
        await post("world/wait", { minutes: 30 });
      } else if (trigger === "arrival") await post("world/wait", { minutes: 10 });
      else if (trigger === "skip") await post("world/skip-period", { period: "evening" });
      else if (trigger === "sleep") await post("world/sleep");
      else if (trigger === "talkMove") await post("world/move", { targetLocationId: "canteen", inConversation: true });
      else if (trigger === "group") await post("chat/group/turn", { participantIds: ["hana", "mei"], message: "Hi", autoChain: 0 });
      else await post("chat/turn", { characterId: "hana", message: "Hi", isRemoteCall: trigger === "call" });
      const scene = await (await app.request("/api/world/scene")).json() as RoamSceneState;
      expect(scene.presentNpcs).toHaveLength(2);
      const offered = ["wait", "arrival", "skip", "sleep"].includes(trigger);
      expect(!!scene.operatorEncounter).toBe(offered);
      expect(rolls()).toHaveLength(offered ? 1 : 0);
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("group choices address the selected participant within the current scene", async () => {
  const root = await mkdtemp(join(tmpdir(), "group-choices-"));
  const db = openDatabase(":memory:");
  try {
    await seedPair(root);
    const provider = new TestStubProvider();
    const prompts: string[] = [];
    provider.summarize = async (messages) => {
      prompts.push(messages[0].content);
      return '["One", "Two", "Three"]';
    };
    const app = createApp({ db, dataRoot: root, provider, worldStateOptions: { initialLocationId: "canteen" } });
    const response = await app.request("/api/chat/choices", { method: "POST", body: JSON.stringify({
      participantIds: ["hana", "mei"], targetSpeakerId: "mei", interaction: "assist",
    }) });
    expect(response.status).toBe(200);
    expect(prompts).toHaveLength(1);
    for (const text of ["assist:", "Address: mei", "Canteen"]) expect(prompts[0]).toContain(text);
    const intimate = await app.request("/api/chat/choices", { method: "POST", body: JSON.stringify({
      participantIds: ["hana", "mei"], targetSpeakerId: "mei", interaction: "intimate",
    }) });
    expect(intimate.status).toBe(200);
    expect(prompts).toHaveLength(2);
    for (const text of ["intimate:", "Address: mei", "avoid private disclosures"]) expect(prompts[1]).toContain(text);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("group targeting overrides mentions and stop lets only the current speaker finish", async () => {
  const root = await mkdtemp(join(tmpdir(), "group-target-"));
  const db = openDatabase(":memory:");
  try {
    await seedPair(root);
    const provider = new TestStubProvider();
    const app = createApp({ db, dataRoot: root, provider, worldStateOptions: {
      initialLocationId: "canteen", rng: () => 0.9,
    } });
    const post = (path: string, body = {}) => app.request("/api/chat/group/" + path, {
      method: "POST", body: JSON.stringify(body),
    });
    const speakers: string[] = [];
    provider.generateTurn = async ({ character }) => {
      speakers.push(character.id);
      if (speakers.length === 1) {
        expect(await (await post("stop/current")).json()).toEqual({ stopped: true });
      }
      return { rawText: '<beat face="happy">Hi<reaction character="hana" fx="nod" /></beat><next speaker="hana" />' };
    };
    const request = { chainId: "current", participantIds: ["hana", "mei"],
      targetSpeakerId: "mei", message: "Hi Hana!", autoChain: 1 };
    const first = await post("turn", request);
    expect(await first.json()).toMatchObject({ speakerCharacterId: "mei",
      beats: [{ dialogue: "Hi", reaction: { characterId: "hana", fx: "nod" } }] });
    expect(speakers).toEqual(["mei"]);
    expect(await (await post("stop/current")).json()).toEqual({ stopped: false });
    expect((await post("turn", request)).status).toBe(200);
    expect(speakers).toEqual(["mei", "mei", "hana"]);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

for (const action of ["listen", "ignore", "expire", "invalid", "travel"] as const) {
  test("operator encounters: " + action, async () => {
    const root = await mkdtemp(join(tmpdir(), "encounters-"));
    const db = openDatabase(":memory:");
    try {
      await seedPair(root);
      let calls = 0;
      const provider = new TestStubProvider();
      const gate = Promise.withResolvers<void>();
      provider.summarize = async () => {
        calls++;
        if (action === "travel") await gate.promise;
        if (action === "invalid") return "{}";
        return JSON.stringify({
          transcript: ["hana","mei","hana","mei"].map((speaker) => ({ speaker, text: "Hello" })),
          summary: "Shared a book",
          changes: [{ from: "hana", to: "mei", delta: 7, reason: "Kind" },
            { from: "mei", to: "doctor", delta: 1, reason: "Ignore" }],
        });
      };
      const app = createApp({ db, dataRoot: root, provider, worldStateOptions: {
        initialLocationId: "cafe", rng: () => 0,
      } });
      const post = (url: string, body = {}) => app.request("/api/" + url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const move = (targetLocationId: string) => post("world/move", { targetLocationId });
      const read = async () => (await app.request("/api/world/scene")).json() as Promise<RoamSceneState>;
      expect((await read()).operatorEncounter).toBeUndefined();
      await move("canteen");
      const s = await read();
      expect(s.presentNpcs[0].activity).toBe("Reading");
      const base = "encounters/" + s.operatorEncounter!.id + "/";
      expect(calls).toBe(0);
      if (action === "listen") {
        const results = await Promise.all([post(base + action), post(base + action)]);
        for (const response of results) expect(response.status).toBe(200);
        const replay = await (await post(base + action)).json() as EncounterRecord;
        expect(replay.changes).toEqual([{ from: "hana", to: "mei", delta: 2, reason: "Kind" }]);
        expect((await read()).clock).toEqual(s.clock);
        expect(db.query("SELECT affinity FROM character_relationships").all()).toEqual([{ affinity: 2 }]);
        const messages: string[] = [];
        provider.generateTurn = async (ctx) => {
          messages.push(ctx.playerMessage);
          return { rawText: '<beat face="happy">Welcome!</beat>' };
        };
        const turn = { participantIds: replay.pair, message: "Mind if I join?", autoChain: 0 };
        expect((await post("chat/group/turn", { ...turn, encounterId: replay.id })).status).toBe(200);
        expect((await post("chat/group/turn", { ...turn, message: "Thanks!" })).status).toBe(200);
        expect(messages).toHaveLength(2);
        expect(messages[0]).toContain(JSON.stringify(replay.transcript));
        expect(messages[1]).toBe("Thanks!");
        expect(db.query("SELECT affinity FROM character_relationships").all()).toEqual([{ affinity: 2 }]);
      } else if (action === "travel") {
        const pending = post(base + "listen");
        while (!calls) await Bun.sleep(1);
        await move("cafe");
        gate.resolve();
        expect((await pending).ok).toBe(false);
      } else if (action === "invalid") {
        expect((await post(base + "listen")).status).toBe(502);
      } else {
        if (action === "ignore") await post(base + action);
        else await post("world/wait", { minutes: 16 });
        expect((await post(base + "listen")).status).toBe(409);
      }
      expect(calls).toBe(["ignore", "expire"].includes(action) ? 0 : 1);
      expect(await (await app.request("/api/encounters")).json()).toHaveLength(action === "listen" ? 1 : 0);
      expect(await (await app.request("/api/memory/reports")).json()).toHaveLength(action === "listen" ? 1 : 0);
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}
