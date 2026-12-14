import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/connection.ts";
import { seedWorld } from "./seedWorld.ts";
import { TestStubProvider } from "./testProvider.ts";
import type { AutonomyPreview, RoamSceneState } from "@vnplayer/shared";

for (const scenario of ["off", "compete", "protected", "closed", "friend", "scenario", "reload",
  "skip", "meeting", "return", "isolation", "blocked_route"] as const) {
  test("autonomy: " + scenario, async () => {
    const root = await mkdtemp(join(tmpdir(), "autonomy-"));
    const path = join(root, "game.sqlite");
    let db = openDatabase(path);
    try {
      await seedWorld(root);
      const cafe = await Bun.file(join(root, "locations/cafe/location.json")).json();
      if (scenario === "blocked_route") {
        await writeFile(join(root, "locations/cafe/location.json"), JSON.stringify({
          ...cafe, connectedLocationIds: ["doctor_quarters"],
        }));
      }
      const actor = await Bun.file(join(root, "characters/hana/character.json")).json();
      const friend = scenario === "friend";
      await mkdir(join(root, "locations/lounge"));
      await writeFile(join(root, "locations/lounge/location.json"), JSON.stringify({
        ...cafe, id: "lounge", name: "Lounge", isRestLocation: !friend,
        accessHours: scenario === "closed" ? { from: "14:00", to: "15:00" } : undefined,
        slots: friend ? [...cafe.slots, { ...cafe.slots[0], id: "seat2" }] : cafe.slots,
      }));
      for (const id of ["hana", "mei"]) {
        await mkdir(join(root, "characters", id), { recursive: true });
        await writeFile(join(root, "characters", id, "character.json"), JSON.stringify({
          ...actor, id, name: id, defaultMood: { ...actor.defaultMood, energy: friend ? 90 : 10 },
          relationships: friend ? { [id === "hana" ? "mei" : "hana"]: { affinity: 60 } } : {},
          routine: [{ days: ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"], from: "06:00", to: "20:00",
            locationId: friend && id === "mei" ? "lounge" : "cafe",
            flexible: scenario !== "protected" && (id === "hana" || scenario === "compete") }],
        }));
      }
      let calls = 0;
      const provider = new TestStubProvider();
      provider.generateTurn = async () => {
        calls++;
        return { rawText: '<beat>Lunch?</beat><appointment dayOffset="0" time="09:15" location="cafe" activity="Lunch" duration="30" />' };
      };
      provider.summarize = async () => { calls++; return ""; };
      const config = { provider, dataRoot: root, worldStateOptions: { initialLocationId: "lounge", rng: () => 0.99 } };
      let app = createApp({ ...config, db });
      const post = (url: string, body: object, method = "POST") =>
        app.request("/api/" + url, { method, body: JSON.stringify(body) });
      const mode = (mode: string) => post("world/autonomy", { mode, saveId: "slot_default" }, "PUT");
      const preview = async () => (await app.request("/api/world/autonomy")).json() as Promise<AutonomyPreview>;
      const wait = async (minutes: number) => (await post("world/wait", { minutes })).json() as Promise<RoamSceneState>;
      const where = async () => {
        const result = await (await app.request("/api/world/characters")).json() as {
          characters: { characterId: string; currentLocationId: string | null }[];
        };
        return result.characters.find((a) => a.characterId === "hana")?.currentLocationId;
      };
      expect((await preview()).mode).toBe("off");
      expect(db.query("SELECT * FROM npc_overrides").all()).toHaveLength(0);
      if (scenario === "meeting") {
        await post("chat/turn", { characterId: "hana", message: "Coffee?" });
        const meeting = db.query<{id: string}, []>("SELECT id FROM appointments").get()!;
        expect((await post("appointments/" + meeting.id + "/respond", {
          action: "accept", saveId: "slot_default",
        })).status).toBe(200);
      }
      if (scenario !== "off") expect((await mode(friend ? "normal" : "light")).status).toBe(200);
      await wait(30);
      if (scenario === "off" || scenario === "closed" || scenario === "protected" ||
          scenario === "blocked_route" || scenario === "meeting") {
        expect(await where()).toBe("cafe");
        expect((await preview()).decisions.some((d) => d.active)).toBe(false);
        if (scenario === "meeting") {
          await mode("off");
          expect(db.query("SELECT status FROM appointments").get()).toEqual({ status: "confirmed" });
        }
      } else {
        expect(await where()).toBeNull();
        expect((await preview()).decisions.filter((d) => d.active)).toHaveLength(1);
        if (scenario === "reload") {
          db.close();
          db = openDatabase(path);
          app = createApp({ ...config, db });
          expect(await where()).toBeNull();
          expect((await preview()).mode).toBe("light");
        }
        if (scenario === "scenario") {
          await post("world/scenario/start", { locationId: "cafe", characterIds: ["hana"],
            prompt: "Morning briefing", targetTime: "09:05" });
          expect(await where()).toBe("cafe");
        } else if (scenario === "return") {
          await wait(10);
          expect(await where()).toBe("lounge");
          await wait(30);
          expect(await where()).toBeNull();
          await wait(10);
          expect(await where()).toBe("cafe");
          await wait(10);
          expect((await preview()).decisions.some((d) => d.active)).toBe(false);
        } else if (scenario === "isolation") {
          await post("saves", { name: "other", startingLocationId: "cafe" });
          expect((await preview()).mode).toBe("off");
          expect((await mode("normal")).status).toBe(409);
          await wait(180);
          await post("saves/slot_default/load", {});
          expect((await preview()).mode).toBe("light");
          expect(await where()).toBeNull();
        } else if (scenario === "skip") {
          await wait(780);
          expect((await preview()).decisions.some((d) => d.active)).toBe(false);
        } else {
          expect((await wait(10)).presentNpcs.filter((n) => n.characterId === "hana")).toHaveLength(1);
          expect(await where()).toBe("lounge");
          await mode("off");
          expect(await where()).toBe("cafe");
        }
      }
      expect(calls).toBe(scenario === "meeting" ? 1 : 0);
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}
