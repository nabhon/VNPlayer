import { Knowledge } from "./knowledge.ts";
import type { Database } from "bun:sqlite";
import type {
  CharacterRelationshipState, EncounterRecord, LoadedCharacter, OperatorEncounter, RoamSceneState,
} from "@vnplayer/shared";
import type { DatabaseRepository } from "../db/repository.ts";
import type { LLMProvider } from "../providers/types.ts";
import { resolveRelationshipState } from "./relationships.ts";

type Row = { id: string; location_id: string; minute: number; pair: string; result: string | null };
const now = (s: RoamSceneState) => (s.clock.day - 1) * 1440 + s.clock.minuteOfDay;
const eligible = (s: RoamSceneState) => !s.incomingCall && !s.activeScenario &&
  !s.location.isPrivateRoom && s.location.id !== "doctor_quarters";
const key = (a: string, b: string) => JSON.stringify([a, b].sort());

function parseExchange(raw: string, offer: OperatorEncounter, actors: LoadedCharacter[]): EncounterRecord {
  const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  if (!Array.isArray(parsed?.transcript) || parsed.transcript.length < 4 ||
      parsed.transcript.length > 8 || typeof parsed.summary !== "string" || !parsed.summary.trim()) {
    throw new Error("Incomplete exchange");
  }
  const speakers = new Set<string>();
  const transcript = parsed.transcript.map((line: Record<string, unknown>) => {
    const actor = actors.find((a) => a.id === line?.speaker);
    if (!actor || typeof line.text !== "string" || !line.text.trim()) throw new Error("Invalid speaker or line");
    speakers.add(actor.id);
    return { speaker: actor.id, text: line.text.trim().slice(0, 600),
      face: actor.availableFaces.find((face) => face === line.face) };
  });
  if (speakers.size !== 2) throw new Error("Missing speaker");
  const changes: EncounterRecord["changes"] = [];
  for (const change of Array.isArray(parsed.changes) ? parsed.changes : []) {
    if (!speakers.has(change?.from) || !speakers.has(change.to) || change.from === change.to ||
        !Number.isInteger(change.delta) || !change.delta || typeof change.reason !== "string" || !change.reason.trim() ||
        changes.some((c) => c.from === change.from)) continue;
    changes.push({ from: change.from, to: change.to, delta: Math.max(-2, Math.min(2, change.delta)),
      reason: change.reason.trim().slice(0, 200) });
  }
  return { ...offer, transcript, summary: parsed.summary.trim().slice(0, 400), changes };
}

export class Encounters {
  private flights = new Map<string, Promise<EncounterRecord>>();

  constructor(private db: Database, private repo: DatabaseRepository, private random = Math.random) {}

  dismiss(save: string, id?: string) {
    this.db.run(`UPDATE operator_encounters SET status='ignored'
      WHERE save_id=? AND (? IS NULL OR id=?) AND status IN ('pending','generating')`,
      [save, id ?? null, id ?? null]);
  }

  roll(save: string, scene: RoamSceneState, characters: readonly LoadedCharacter[],
    relationships: ReadonlyMap<string, CharacterRelationshipState>, chance: number) {
    if (!eligible(scene) || scene.operatorEncounter) return;
    const local = scene.presentNpcs.filter((n) => !n.resting);
    if (local.length < 2) return;
    const minute = now(scene);
    const dayStart = minute - scene.clock.minuteOfDay;
    const rows = this.db.query<Row, [string, number]>(
      "SELECT location_id, minute, pair FROM operator_encounters WHERE save_id=? AND minute>=?"
    ).all(save, dayStart - 30);
    if (rows.some((r) => r.location_id === scene.location.id && minute - r.minute < 30)) return;
    const seen = new Set(rows.filter((r) => r.pair && r.minute >= dayStart).map((r) => r.pair));
    if (seen.size >= 3) return;
    let pair: string | null = null;
    if (this.random() < chance) {
      // Weighted reservoir sampling, restricted to operators already in this scene.
      let weight = 0;
      const actors = local.map((n) => characters.find((c) => c.id === n.characterId)!);
      for (const [i, a] of actors.entries()) {
        for (const [j, b] of actors.entries()) {
          if (j <= i || seen.has(key(a.id, b.id))) continue;
          const affinity = Math.abs(resolveRelationshipState(a, b.id, relationships).affinity) +
            Math.abs(resolveRelationshipState(b, a.id, relationships).affinity);
          const score = 1 + affinity / 100 + (local[i].activity && local[i].activity === local[j].activity ? 1 : 0);
          weight += score;
          if (this.random() * weight < score) pair = key(a.id, b.id);
        }
      }
    }
    this.db.run("DELETE FROM operator_encounters WHERE save_id=? AND minute<? AND result IS NULL",
      [save, dayStart - 30]);
    this.db.run(`INSERT INTO operator_encounters(id,save_id,location_id,minute,pair,status)
      VALUES (?,?,?,?,?,?)`, [crypto.randomUUID(), save, scene.location.id, minute, pair, pair ? "pending" : "miss"]);
  }

  pending(save: string, scene: RoamSceneState): OperatorEncounter | undefined {
    if (!eligible(scene)) return;
    const row = this.db.query<Row, [string, string, number]>(`SELECT * FROM operator_encounters
      WHERE save_id=? AND location_id=? AND minute>? AND status IN ('pending','generating')`)
      .get(save, scene.location.id, now(scene) - 15);
    if (!row) return;
    const pair: OperatorEncounter["pair"] = JSON.parse(row.pair);
    if (!pair.every((id) => scene.presentNpcs.some((n) => n.characterId === id && !n.resting))) return;
    return { id: row.id, locationId: row.location_id, day: Math.floor(row.minute / 1440) + 1, pair };
  }

  history(save: string, pair?: string): EncounterRecord[] {
    return this.db.query<Row, [string, string | null, string | null, number]>(`SELECT result FROM operator_encounters
      WHERE save_id=? AND result IS NOT NULL AND (? IS NULL OR pair=?) ORDER BY minute DESC LIMIT ?`)
      .all(save, pair ?? null, pair ?? null, pair ? 2 : 20).map((r) => JSON.parse(r.result!));
  }

  listen(save: string, id: string, scene: RoamSceneState, chars: LoadedCharacter[],
    live: Map<string, CharacterRelationshipState>, provider: LLMProvider, stillValid: () => boolean) {
    const existing = this.db.query<Row, [string, string]>(
      "SELECT result FROM operator_encounters WHERE save_id=? AND id=?"
    ).get(save, id);
    if (existing?.result) return Promise.resolve(JSON.parse(existing.result) as EncounterRecord);
    const offer = scene.operatorEncounter;
    if (!offer || offer.id !== id) return null;
    const flight = this.flights.get(id);
    if (flight) return flight;
    const token = crypto.randomUUID();
    const claimed = this.db.run(`UPDATE operator_encounters SET status='generating', claim=?, claimed_at=?
      WHERE save_id=? AND id=? AND (status='pending' OR (status='generating' AND claimed_at<?))`,
      [token, Date.now(), save, id, Date.now() - 90000]);
    if (!claimed.changes) return null;

    const generate = async () => {
      const actors = offer.pair.map((cid) => chars.find((a) => a.id === cid)!);
      const participants = actors.map((a, i) => {
        const npc = scene.presentNpcs.find((n) => n.characterId === a.id)!;
        return { id: a.id, name: a.name, description: a.shortDescription, voice: a.attributes.speechStyle,
          personality: a.attributes.personality, faces: a.availableFaces, mood: npc.mood, activity: npc.activity,
          relationship: resolveRelationshipState(a, actors[1-i].id, live) };
      });
      const recent = this.history(save, key(...offer.pair)).map((r) => r.summary);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let raw: string;
      try {
        raw = await Promise.race([
          provider.summarize([
            { role: "system", content: `Write 4-8 short lines of natural conversation between both operators in ${scene.responseLanguage === "th" ? "Thai" : "English"}. The player is only observing. Do not address them or change the world. Avoid repeating recent topics. Return only JSON: {"transcript":[{"speaker":"operator_id","text":"...","face":"neutral"}],"summary":"one factual sentence","changes":[{"from":"operator_id","to":"other_id","delta":1,"reason":"why"}]}. Use exact IDs. Changes are optional and directional, -2 to 2. Default to [] for ordinary exchanges.` },
            { role: "user", content: JSON.stringify({ participants, recent, location: scene.location.name,
              description: scene.location.description, clock: scene.clock }) },
          ], 1500),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Timeout")), 75000); }),
        ]);
      } finally { clearTimeout(timer); }
      const record = parseExchange(raw, offer, actors);
      if (!stillValid()) throw new Error("Scene changed");
      const updates = record.changes.map((change) => {
        const before = resolveRelationshipState(actors.find((a) => a.id === change.from)!, change.to, live);
        const affinity = Math.min(100, Math.max(-100, before.affinity + change.delta));
        change.delta = affinity - before.affinity;
        return { ...before, affinity, updatedDay: scene.clock.day };
      });
      this.db.transaction(() => {
        const saved = this.db.run(`UPDATE operator_encounters SET result=?,status='completed',claim=NULL
          WHERE save_id=? AND id=? AND claim=? AND status='generating'`, [JSON.stringify(record), save, id, token]);
        if (!saved.changes) throw new Error("Offer expired");
        new Knowledge(this.db).encounter(save, now(scene), record);
        for (const update of updates) this.repo.upsertRelationship(save, update);
      })();
      for (const u of updates) live.set(u.fromCharacterId + "::" + u.toCharacterId, u);
      return record;
    };
    const pending = generate().catch((error) => {
      this.db.run("UPDATE operator_encounters SET status='pending',claim=NULL WHERE id=? AND claim=?", [id, token]);
      throw error;
    }).finally(() => this.flights.delete(id));
    this.flights.set(id, pending);
    return pending;
  }
}
