import type { Database } from "bun:sqlite";
import type { Appointment, EncounterRecord } from "@vnplayer/shared";

type Fact = { source: string; minute: number; location: string; summary: string; participants: string };
type Audience = { actor: string; basis: string };

// Only completed, observed outcomes produce facts. Never infer witnesses from a room roster.
export class Knowledge {
  constructor(private db: Database) {}

  backfill() {
    this.db.transaction(() => {
      const encounters = this.db.query<{save_id: string; minute: number; result: string}, []>(
        `SELECT save_id,minute,result FROM operator_encounters e WHERE status='completed' AND result IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM memory_facts WHERE save_id=e.save_id AND source='encounter:'||e.id)`
      ).all();
      for (const e of encounters) this.encounter(e.save_id, e.minute, JSON.parse(e.result));
      const meetings = this.db.query<{save_id: string; payload: string}, []>(
        `SELECT save_id,payload FROM appointments a WHERE status='attended'
         AND NOT EXISTS (SELECT 1 FROM memory_facts WHERE save_id=a.save_id AND source='appointment:'||a.id)`
      ).all();
      for (const a of meetings) this.appointment(a.save_id, JSON.parse(a.payload));
    })();
  }

  private remember(save: string, source: string, at: number, location: string, summary: string,
    actors: string[], player: "participant" | "witness") {
    this.db.run("INSERT OR IGNORE INTO memory_facts VALUES(?,?,?,?,?,?)",
      [save, source, at, location, summary, JSON.stringify(actors)]);
    for (const actor of [...actors, "@player"]) {
      this.db.run("INSERT OR IGNORE INTO fact_knowledge VALUES(?,?,?,?,?)",
        [save, source, actor, at, actor === "@player" ? player : "participant"]);
    }
  }

  encounter(save: string, at: number, record: EncounterRecord) {
    this.remember(save, "encounter:" + record.id, at, record.locationId,
      record.summary, record.pair, "witness");
  }

  appointment(save: string, item: Appointment) {
    if (item.status !== "attended") return;
    const count = this.db.query<{n: number}, [string,string]>(
      "SELECT count(*) AS n FROM appointment_members WHERE save_id=? AND appointment_id=? AND arrived IS NOT NULL"
    ).get(save, item.id);
    if (count?.n !== item.participants.length + 1) return;
    this.remember(save, "appointment:" + item.id, item.end, item.locationId,
      "The player met " + item.names.join(", ") + " at " + item.venue + " for " + item.activity + ".",
      item.participants, "participant");
  }

  private recent(save: string, now: number) {
    return this.db.query<Fact, [string, number]>(
      "SELECT * FROM memory_facts WHERE save_id=? AND minute<=? ORDER BY minute DESC,source LIMIT 50"
    ).all(save, now);
  }

  // A report is learned only when the player actually sends its full text.
  reports(save: string, now: number) {
    return this.recent(save, now).map((r) => ({
      source: r.source,
      text: "[Day " + (Math.floor(r.minute / 1440) + 1) + " · " +
        JSON.parse(r.participants).join(", ") + "] " + r.summary,
    }));
  }

  learn(save: string, now: number, actors: string[], message: string) {
    if (!message.includes("[Day ")) return;
    for (const report of this.reports(save, now)) {
      if (!message.includes(report.text)) continue;
      for (const actor of actors) {
        this.db.run("INSERT OR IGNORE INTO fact_knowledge VALUES(?,?,?,?,?)",
          [save, report.source, actor, now, "reported"]);
      }
    }
  }

  recall(
    save: string,
    now: number,
    actors: string[],
    message: string,
    venue?: string,
    userName = "Doctor",
    maxFacts = 3
  ) {
    if (!actors.length) return;
    const lower = message.toLowerCase();
    const candidates = this.db.query<Fact & { audience: string }, [string, number, number, string, number]>(
      `SELECT f.*, json_group_array(json_object('actor',k.actor,'basis',k.basis)) AS audience
       FROM memory_facts f JOIN fact_knowledge k USING(save_id,source)
       WHERE f.save_id=? AND f.minute<=? AND k.learned<=?
       AND k.actor IN (SELECT value FROM json_each(?))
       GROUP BY f.source HAVING count(*)=? ORDER BY f.minute DESC,f.source LIMIT 50`
    ).all(save, now, now, JSON.stringify(actors), actors.length);
    const scored: Array<{ score: number; minute: number; text: string }> = [];
    for (const fact of candidates) {
      const participants: string[] = JSON.parse(fact.participants);
      const mentioned = participants.some((id) => !actors.includes(id) && lower.includes(id.toLowerCase()));
      const topic = fact.summary.toLowerCase().match(/[\p{L}\p{M}]{4,}/gu)?.some((word) =>
        !["player", "doctor", "with", "that", "they", "this", "from", "have", "were", "about", "their"].includes(word) && lower.includes(word));
      const sameGroup = actors.length > 1 && participants.every((id) => actors.includes(id));
      const local = venue === fact.location && now - fact.minute < 1440;
      const score = Number(!!topic) * 8 + Number(mentioned) * 4 + Number(sameGroup) * 2 + Number(local);
      if (score <= 0) continue;
      const known: Audience[] = JSON.parse(fact.audience);
      const reported = known.filter((k) => k.basis === "reported" && actors.includes(k.actor));
      const summaryText = fact.summary.replace(/^The player\b/, userName);
      const text = "Earlier on Day " + (Math.floor(fact.minute / 1440) + 1) + " involving " +
        participants.join(", ") + ": " + JSON.stringify(summaryText) + "." +
        (reported.length ? " " + reported.map((r) => r.actor).join(", ") +
          " learned this secondhand from " + userName + ". Never claim they attended." : "") +
        (fact.source.startsWith("encounter:") ? " Do not assume " + userName + " was noticed listening." : "");
      scored.push({ score, minute: fact.minute, text });
    }
    scored.sort((a, b) => b.score - a.score || b.minute - a.minute);
    return scored.slice(0, Math.max(1, maxFacts)).map((s) => s.text).join("\n");
  }
}
