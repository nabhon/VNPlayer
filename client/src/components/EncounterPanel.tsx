import { useRef, useState } from "react";
import type { EncounterRecord, RoamSceneState } from "@vnplayer/shared";
import { SpriteRenderer } from "./SpriteRenderer.tsx";

export function EncounterPanel({ scene, disabled, onJoin }: {
  scene: RoamSceneState;
  disabled: boolean;
  onJoin: (record: EncounterRecord) => void;
}) {
  const offer = scene.operatorEncounter;
  const [dismissed, setDismissed] = useState("");
  const [records, setRecords] = useState<EncounterRecord[]>([]);
  const [current, setCurrent] = useState<EncounterRecord>();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const thai = scene.responseLanguage === "th";
  const npc = (id: string) => scene.presentNpcs.find((p) => p.characterId === id);
  const name = (id: string) => npc(id)?.name ?? id;
  const line = current?.transcript[index];
  const last = current && index === current.transcript.length - 1;
  const show = offer && !scene.incomingCall && offer.id !== dismissed;
  const style = "border border-cyan-200/40 bg-black/80 px-3 py-2 text-xs text-cyan-100 hover:bg-cyan-900 disabled:opacity-50 cursor-pointer";

  async function request(action: "listen" | "ignore" | "log") {
    if (busy || disabled) return;
    setBusy(true);
    setError(false);
    try {
      const res = action === "log" ? await fetch("/api/encounters") :
        await fetch("/api/encounters/" + offer!.id + "/" + action, { method: "POST" });
      if (!res.ok) throw new Error();
      if (action !== "log") setDismissed(offer!.id);
      if (action === "ignore") return;
      const data = await res.json();
      if (action === "log") setRecords(data);
      setCurrent(action === "listen" ? data : undefined);
      setIndex(0);
      dialog.current?.showModal();
    } catch {
      setError(true);
    } finally { setBusy(false); }
  }

  return <>
    <div className="fixed left-4 bottom-5 z-30 flex max-w-[calc(100vw-7rem)] flex-wrap items-center gap-2">
      <button className={style} disabled={busy || disabled} onClick={() => request("log")}>
        {thai ? "บันทึก" : "ENCOUNTERS"}
      </button>
      {show && <>
        <span className="bg-black/80 p-2 text-sm text-white">{offer.pair.map(name).join(" · ")}</span>
        <button className={style} disabled={busy || disabled} onClick={() => request("listen")}>
          {busy ? "…" : thai ? "ฟัง" : "LISTEN"}
        </button>
        <button className={style} disabled={busy || disabled} onClick={() => request("ignore")}>
          {thai ? "ข้าม" : "IGNORE"}
        </button>
      </>}
      {error && <span role="alert" className="bg-black/90 p-2 text-xs text-rose-200">
        {thai ? "ไม่สำเร็จ การลองฟังอีกครั้งอาจใช้ API เพิ่ม" : "Unavailable. Retrying Listen may use another AI request."}
      </span>}
    </div>
    <dialog ref={dialog} className="m-auto w-[min(94vw,48rem)] max-h-[90dvh] overflow-auto border border-white/20 bg-slate-950/95 p-5 text-white backdrop:bg-black/60">
      <header className="flex items-center justify-between font-mono text-xs tracking-widest">
        {thai ? "บทสนทนา" : "ENCOUNTERS"}
        <button className={style} onClick={() => dialog.current?.close()}>{thai ? "ปิด" : "CLOSE"}</button>
      </header>
      {current && line ? <>
        <div className="flex justify-center overflow-hidden">
          {current.pair.map((id) => {
            const actor = npc(id);
            return actor && <SpriteRenderer key={id} {...actor} face={id === line.speaker ? line.face ?? actor.face : actor.face}
              className={"h-[38dvh] w-1/2 " + (line.speaker === id ? "" : "brightness-50")} />;
          })}
        </div>
        <button className="ak-choice-bar w-full p-5 text-left" onClick={() => !last && setIndex(index + 1)}>
          <span className="block text-cyan-200">{name(line.speaker)} · {index + 1}/{current.transcript.length}</span>
          {line.text} {!last && "▸"}
        </button>
        <div className="mt-3 flex justify-between">
          <button className={style} disabled={!index} onClick={() => setIndex(index - 1)}>{thai ? "ก่อนหน้า" : "BACK"}</button>
          {last && current.id === offer?.id && current.pair.every(npc) &&
            <button className={style} onClick={() => onJoin(current)}>{thai ? "เข้าร่วม" : "JOIN"}</button>}
        </div>
      </> : <div className="mt-4 space-y-2">
        {!records.length && (thai ? "ยังไม่มีบทสนทนา" : "No conversations recorded yet.")}
        {records.map((item) => <button key={item.id} className="block w-full border-l-2 border-cyan-400 bg-white/5 p-3 text-left"
          onClick={() => { setCurrent(item); setIndex(0); }}>
          <span className="block text-xs text-cyan-200">{item.day} · {item.locationId} · {item.pair.map(name).join(" / ")}</span>
          {item.summary}
          {item.changes.map((c) => <span className="block text-xs text-slate-300" key={c.from}>
            {name(c.from)} → {name(c.to)} {c.delta > 0 ? "+" : ""}{c.delta} · {c.reason}
          </span>)}
        </button>)}
      </div>}
    </dialog>
  </>;
}
