import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Appointment, RoamSceneState } from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import { parseToolTurn } from "../src/engine/parser.ts";
import { loadCharacters } from "../src/loaders/dataLoader.ts";
import { openDatabase } from "../src/db/connection.ts";
import { TestStubProvider } from "./testProvider.ts";
import { seedWorld } from "./seedWorld.ts";

for (const variant of ["attend", "sleep", "cancel", "replace", "conflict", "midnight", "private"] as const) {
  test("appointments: " + variant, async () => {
    const root = await mkdtemp(join(tmpdir(), "agenda-"));
    const path = join(root, "game.sqlite");
    let db = openDatabase(path);
    try {
      await seedWorld(root);
      const provider = new TestStubProvider();
      const config = { dataRoot: root, provider, worldStateOptions: {
        initialLocationId: "cafe", initialMinuteOfDay: variant === "midnight" ? 1438 : 510,
      } };
      let app = createApp({ ...config, db });
      const post = (url: string, body = {}) => app.request("/api/" + url, {
        method: "POST", body: JSON.stringify(body),
      });
      const list = async () => (await (await app.request("/api/appointments")).json() as {
        appointments: Appointment[];
      }).appointments;
      const msg = { characterId: "hana", message: "Coffee later?" };
      const proposal = { location: variant === "private" ? "room_hana" : "cafe",
        time: variant === "midnight" ? "00:30" : "09:00", duration: 30, activity: "Coffee",
        dayOffset: variant === "midnight" ? 1 : 0 };
      const [actor] = await loadCharacters(root);
      const tool = parseToolTurn({ beats: [{ dialogue: "Coffee?" }], appointment: proposal }, actor, "default");
      expect(tool.appointment).toEqual(proposal);
      provider.generateTurn = async () => ({ rawText: '<beat face="happy">Coffee?</beat>' +
        '<appointment ' + Object.entries(proposal).map(([k,v]) => k + '="' + v + '"').join(" ") + ' />' });
      expect((await post("chat/turn", msg)).status).toBe(200);
      const meetings = await list();
      if (variant === "private") {
        expect(meetings).toHaveLength(0);
        return;
      }
      expect(meetings).toHaveLength(1);
      const item = meetings[0];
      expect(item.start).toBe(variant === "midnight" ? 1470 : 540);
      const respond = (id = item.id, action = "accept") =>
        post("appointments/" + id + "/respond", { action, saveId: "slot_default" });
      if (variant === "replace") {
        await post("chat/regenerate", msg);
        expect((await respond()).status).toBe(409);
        expect((await list()).filter((a) => a.status === "pending")).toHaveLength(1);
        return;
      }
      if (variant === "conflict") await post("chat/turn", msg);
      expect((await respond()).status).toBe(200);
      expect((await respond()).status).toBe(200);
      if (variant === "conflict") {
        const second = (await list()).find((a) => a.id !== item.id)!;
        expect((await respond(second.id)).status).toBe(409);
        return;
      }
      if (variant === "cancel") {
        await post("appointments/" + item.id + "/cancel", { saveId: "slot_default" });
        expect((await list())[0].status).toBe("canceled");
        return;
      }
      await post("chat/regenerate", msg);
      expect(await list()).toHaveLength(1);
      db.close();
      db = openDatabase(path);
      app = createApp({ ...config, db });
      expect((await list())[0].status).toBe("confirmed");
      if (variant === "sleep") {
        await post("world/sleep");
        expect((await list())[0].status).toBe("skipped");
        expect(await (await app.request("/api/memory/reports")).json()).toHaveLength(0);
        return;
      }
      const soon = await (await post("world/wait", { minutes: 15 })).json() as RoamSceneState;
      expect(soon.reminder?.id).toBe(item.id);
      const here = await (await post("world/wait", { minutes: 15 })).json() as RoamSceneState;
      expect(here.presentNpcs[0].characterId).toBe("hana");
      await post("world/wait", { minutes: 30 });
      expect((await list())[0].status).toBe("attended");
      expect(await (await app.request("/api/memory/reports")).json()).toHaveLength(1);
      await post("saves", { name: "Second", startingLocationId: "cafe" });
      expect(await list()).toHaveLength(0);
      expect(await (await app.request("/api/memory/reports")).json()).toHaveLength(0);
      expect((await respond()).status).toBe(409);
      await app.request("/api/saves/slot_default", { method: "DELETE" });
      expect(db.query("SELECT * FROM appointment_members").all()).toHaveLength(0);
      expect(db.query("SELECT * FROM fact_knowledge").all()).toHaveLength(0);
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}
