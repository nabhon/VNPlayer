import { useRef, useState } from "react";
import type { CharacterDirectoryEntry, EncounterRecord, PresentNpc, RoamSceneState } from "@vnplayer/shared";

export type ListenHandler = (record: EncounterRecord, roster: PresentNpc[], replay: boolean) => void;

export function EncounterPanel({ scene, disabled, onListen }: {
  scene: RoamSceneState;
  disabled: boolean;
  onListen: ListenHandler;
}) {
  const offer = scene.operatorEncounter;
  const [dismissed, setDismissed] = useState("");
  const [records, setRecords] = useState<EncounterRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const thai = scene.responseLanguage === "th";
  const npc = (id: string) => scene.presentNpcs.find((p) => p.characterId === id);
  const name = (id: string) => npc(id)?.name ?? id;
  const show = offer && !scene.incomingCall && offer.id !== dismissed;
  const style = "border border-cyan-200/40 bg-black/80 px-3 py-2 text-xs text-cyan-100 hover:bg-cyan-900 disabled:opacity-50 cursor-pointer";
  const iconButton = "relative flex h-14 w-14 sm:h-15 sm:w-15 shrink-0 items-center justify-center rounded-full border-2 border-white/30 bg-black/80 text-white backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)] transition cursor-pointer hover:border-cyan-400 hover:bg-black/95 hover:text-cyan-200 disabled:opacity-50";

  async function play(record: EncounterRecord, replay: boolean) {
    const roster: PresentNpc[] = [];
    let directory: CharacterDirectoryEntry[] = [];
    if (replay && !record.pair.every(npc)) {
      const response = await fetch("/api/world/characters");
      if (!response.ok) throw new Error();
      directory = (await response.json()).characters;
    }
    for (const id of record.pair) {
      const here = npc(id);
      const actor = directory.find((p) => p.characterId === id);
      if (here) roster.push(here);
      else if (actor) roster.push({ ...actor, slot: { id, xPercent: 50, yPercent: 80, scale: 1, zIndex: 1 } });
    }
    if (!dialog.current || (replay && !dialog.current.open)) return;
    dialog.current.close();
    if (roster.length !== 2 || !record.transcript.length) throw new Error();
    onListen(record, roster, replay);
  }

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
      if (action === "listen") return await play(data, false);
      setRecords(data);
      dialog.current?.showModal();
    } catch {
      setError(true);
    } finally { setBusy(false); }
  }

  return <>
    <div className="fixed left-4 sm:left-6 bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-6 z-30 flex max-w-[calc(100vw-7rem)] flex-wrap items-center gap-2">
      <button
        type="button"
        className={iconButton}
        disabled={busy || disabled}
        title={thai ? "บันทึกบทสนทนา" : "Encounters"}
        aria-label={thai ? "บันทึกบทสนทนา" : "Encounters"}
        onClick={() => request("log")}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="square"
          className="h-5 w-5"
        >
          <line x1="12" y1="5" x2="12" y2="14" />
          <line x1="12" y1="18.5" x2="12" y2="19.5" />
        </svg>
        {show && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 h-2.5 w-2.5 rounded-full bg-cyan-400 ring-2 ring-black"
          />
        )}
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
      <div className="mt-4 space-y-2">
        {!records.length && (thai ? "ยังไม่มีบทสนทนา" : "No conversations recorded yet.")}
        {records.map((item) => <button key={item.id} className="block w-full border-l-2 border-cyan-400 bg-white/5 p-3 text-left"
          disabled={busy} onClick={async () => {
            setBusy(true);
            try { await play(item, true); }
            catch { dialog.current?.close(); setError(true); }
            finally { setBusy(false); }
          }}>
          <span className="block text-xs text-cyan-200">{item.day} · {item.locationId} · {item.pair.map(name).join(" / ")}</span>
          {item.summary}
          {item.changes.map((c) => <span className="block text-xs text-slate-300" key={c.from}>
            {name(c.from)} → {name(c.to)} {c.delta > 0 ? "+" : ""}{c.delta} · {c.reason}
          </span>)}
        </button>)}
      </div>
    </dialog>
  </>;
}
