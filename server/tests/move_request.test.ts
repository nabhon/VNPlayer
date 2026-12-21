import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatTurnResult, GroupTurnResult } from "@vnplayer/shared";
import { createApp } from "../src/app.ts";
import type {
  LLMProvider,
  ProviderTurnContext,
  ProviderTurnOutput,
} from "../src/providers/types.ts";

class MoveRequestTestProvider implements LLMProvider {
  readonly kind = "test-move-request";
  readonly model = "test-v1";
  lastCtx: ProviderTurnContext | null = null;
  nextRawText = '<beat face="happy">"Sure, let\'s head over!"</beat>';

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    this.lastCtx = ctx;
    return { rawText: this.nextRawText };
  }

  async summarize() {
    return "- Summary";
  }

  async testConnection() {
    return { ok: true, message: "ok" };
  }
}

async function seedWorld(dir: string) {
  const makeChar = async (id: string, name: string) => {
    const charDir = join(dir, "characters", id);
    await mkdir(join(charDir, "sprites", "base"), { recursive: true });
    await mkdir(join(charDir, "sprites", "face"), { recursive: true });
    await writeFile(
      join(charDir, "character.json"),
      JSON.stringify({
        id,
        name,
        shortDescription: `${name} operator`,
        attributes: {
          gender: "Female",
          species: "Human",
          age: "20",
          height: "165 cm",
          weight: "52 kg",
          eyeColor: "Amber",
          hairColor: "Brown",
          hairStyle: "Long",
          likes: ["Tea"],
          dislikes: [],
          personality: "Calm",
          speechStyle: "Polite",
          backstory: "Test",
        },
        defaultMood: { mood: "calm", energy: 70, trust: 75, note: "" },
        routine: [
          {
            days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
            from: "00:00",
            to: "24:00",
            locationId: "office",
            base: "default",
          },
        ],
      }),
      "utf-8"
    );
    await writeFile(join(charDir, "sprites", "base", "default.webp"), new Uint8Array([1, 2, 3]));
    await writeFile(join(charDir, "sprites", "face", "neutral.webp"), new Uint8Array([4, 5, 6]));
    await writeFile(join(charDir, "sprites", "face", "happy.webp"), new Uint8Array([7, 8, 9]));
  };

  await makeChar("hana", "Hana Sato");
  await makeChar("amiya", "Amiya");

  const makeLoc = async (loc: Record<string, unknown>) => {
    const locDir = join(dir, "locations", String(loc.id));
    await mkdir(locDir, { recursive: true });
    await writeFile(join(locDir, "location.json"), JSON.stringify(loc), "utf-8");
    await writeFile(join(locDir, "bg.webp"), new Uint8Array([9, 9, 9]));
  };

  await makeLoc({
    id: "office",
    name: "Doctor's Office",
    description: "Command office",
    background: "bg.webp",
    connectedLocationIds: ["cafeteria"],
    slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
  });
  await makeLoc({
    id: "cafeteria",
    name: "Cafeteria",
    description: "Dining hall",
    background: "bg.webp",
    connectedLocationIds: ["office"],
    travelMinutes: 8,
    slots: [{ id: "s1", xPercent: 50, yPercent: 60, scale: 1, zIndex: 1 }],
  });
}

describe("in-chat move button requestedMoveLocationId flow", () => {
  test("injects move directive, preserves AI <move> reason, and falls back when LLM omits <move> for public rooms", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-move-req-"));
    try {
      await seedWorld(dir);
      const provider = new MoveRequestTestProvider();
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: { initialLocationId: "office" },
      });

      // Case 1: LLM emits <move> with an in-character reason
      provider.nextRawText =
        '<beat face="happy">"Coffee sounds great."</beat>\n<move location="cafeteria" reason="Grabbing coffee together." />';
      const res1 = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Want to head over to Cafeteria?",
          requestedMoveLocationId: "cafeteria",
        }),
      });
      expect(res1.status).toBe(200);
      const data1 = (await res1.json()) as ChatTurnResult;
      expect(data1.moveSuggestion).toEqual({
        locationId: "cafeteria",
        locationName: "Cafeteria",
        reason: "Grabbing coffee together.",
      });
      const promptText = provider.lastCtx?.messages.map((m) => m.content).join("\n") ?? "";
      expect(promptText).toContain("[Location Move Request]");
      expect(promptText).toContain('location="cafeteria"');

      // Case 2: LLM agrees in dialogue but forgets <move> tag -> server fallback synthesizes moveSuggestion
      provider.nextRawText = '<beat face="happy">"Sure, lead the way!"</beat>';
      const res2 = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Want to head over to Cafeteria?",
          requestedMoveLocationId: "cafeteria",
        }),
      });
      expect(res2.status).toBe(200);
      const data2 = (await res2.json()) as ChatTurnResult;
      expect(data2.moveSuggestion).toEqual({
        locationId: "cafeteria",
        locationName: "Cafeteria",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("private room requests require AI <move> consent and do not force-grant invite", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-move-pvt-"));
    try {
      await seedWorld(dir);
      const provider = new MoveRequestTestProvider();
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: { initialLocationId: "office" },
      });

      // Declined (no <move> tag) -> no moveSuggestion, move API remains blocked
      provider.nextRawText = '<beat face="neutral">"Maybe another time, Doctor."</beat>';
      const declineRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Want to head over to Hana Sato's Room?",
          requestedMoveLocationId: "room_hana",
        }),
      });
      expect(declineRes.status).toBe(200);
      const declineData = (await declineRes.json()) as ChatTurnResult;
      expect(declineData.moveSuggestion).toBeUndefined();
      const promptText = provider.lastCtx?.messages.map((m) => m.content).join("\n") ?? "";
      expect(promptText).toContain("[Location Move Request — Your Private Quarters]");

      const blockedMove = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetLocationId: "room_hana",
          companionCharacterIds: ["hana"],
          inConversation: true,
        }),
      });
      expect(blockedMove.status).toBe(400);

      // Accepted (AI emits <move location="room_hana" />) -> grants invite and move succeeds
      provider.nextRawText =
        '<beat face="happy">"Alright, come on in."</beat>\n<move location="room_hana" reason="Come in for tea." />';
      const acceptRes = await app.request("/api/chat/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: "hana",
          message: "Want to head over to Hana Sato's Room?",
          requestedMoveLocationId: "room_hana",
        }),
      });
      expect(acceptRes.status).toBe(200);
      const acceptData = (await acceptRes.json()) as ChatTurnResult;
      expect(acceptData.moveSuggestion?.locationId).toBe("room_hana");

      const allowedMove = await app.request("/api/world/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetLocationId: "room_hana",
          companionCharacterIds: ["hana"],
          inConversation: true,
        }),
      });
      expect(allowedMove.status).toBe(200);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("group turn routes private room requests to room owner and falls back on public room requests", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vnplayer-move-grp-"));
    try {
      await seedWorld(dir);
      const provider = new MoveRequestTestProvider();
      const app = createApp({
        dataRoot: dir,
        dbPath: ":memory:",
        provider,
        worldStateOptions: { initialLocationId: "office" },
      });

      // Private room of Amiya in group [hana, amiya] -> Amiya speaks first even though Hana is first in array
      provider.nextRawText =
        '<beat face="happy">"Sure, we can talk in my room."</beat>\n<move location="room_amiya" reason="Head to Amiya\'s room." />';
      const pvtRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "amiya"],
          message: "Want to head over to Amiya's Room?",
          requestedMoveLocationId: "room_amiya",
          autoChain: 0,
        }),
      });
      expect(pvtRes.status).toBe(200);
      const pvtData = (await pvtRes.json()) as GroupTurnResult;
      expect(pvtData.speakerCharacterId).toBe("amiya");
      expect(pvtData.moveSuggestion?.locationId).toBe("room_amiya");

      // Public room fallback in group turn when LLM omits <move>
      provider.nextRawText = '<beat face="happy">"Let\'s all go to the cafeteria!"</beat>';
      const pubRes = await app.request("/api/chat/group/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantIds: ["hana", "amiya"],
          message: "Want to head over to Cafeteria?",
          requestedMoveLocationId: "cafeteria",
          autoChain: 0,
        }),
      });
      expect(pubRes.status).toBe(200);
      const pubData = (await pubRes.json()) as GroupTurnResult;
      expect(pubData.moveSuggestion).toEqual({
        locationId: "cafeteria",
        locationName: "Cafeteria",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
