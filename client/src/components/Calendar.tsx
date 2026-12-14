import { useRef, useState } from "react";
import type { Appointment } from "@vnplayer/shared";

const button = "cursor-pointer border border-cyan-200/35 bg-black/75 px-3 py-2 text-xs text-cyan-100 hover:border-cyan-200 disabled:opacity-40";
const time = (n: number) => "D" + (Math.floor(n / 1440) + 1) + " " +
  String(Math.floor(n / 60) % 24).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
const statuses = { pending: "รอตอบ", confirmed: "ยืนยันแล้ว", canceled: "ยกเลิก", declined: "ปฏิเสธ",
  expired: "หมดเวลา", skipped: "พลาดนัด", attended: "เข้าร่วมแล้ว", blocked: "ไม่พร้อม" };

export function Calendar({ thai, reminder, proposalId, onMove, onSuggest, onChange }: {
  thai: boolean;
  reminder?: Appointment;
  proposalId?: string;
  onMove?: (where: string) => void;
  onSuggest?: (text: string) => void;
  onChange?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Appointment[]>([]);
  const [saveId, setSave] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [handled, setHandled] = useState("");
  const pending = proposalId && handled !== proposalId;
  async function load(item?: Appointment, action?: string) {
    setBusy(true);
    setError("");
    try {
      if (item) {
        const res = await fetch("/api/appointments/" + item.id + (action === "cancel" ? "/cancel" : "/respond"), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ saveId, action }),
        });
        if (!res.ok) throw new Error((await res.json()).error);
        setHandled(item.id);
        onChange?.();
      }
      const response = await fetch("/api/appointments");
      if (!response.ok) throw new Error("Calendar unavailable");
      const data = await response.json() as { saveId: string; appointments: Appointment[] };
      setSave(data.saveId);
      const priority = (a: Appointment) => a.id === proposalId ? 0 :
        a.status === "pending" || a.status === "confirmed" ? 1 : 2;
      setItems(data.appointments.sort((a, b) => priority(a) - priority(b) || (priority(a) === 2 ? b.start - a.start : a.start - b.start)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Calendar unavailable");
    } finally { setBusy(false); }
  }
  return <>
    <button className={button} type="button" disabled={busy} onClick={() => {
      setItems([]);
      dialog.current?.showModal();
      void load();
    }}>
      {pending ? (thai ? "นัดหมายใหม่" : "New invitation") : thai ? "ปฏิทิน" : "Calendar"}
      {reminder && " · " + time(reminder.start) + " · " + reminder.venue}
    </button>
    <dialog ref={dialog} className="m-auto max-h-[85dvh] w-[min(94vw,34rem)] overflow-auto border border-cyan-100/30 bg-slate-950 p-4 text-white backdrop:bg-black/60">
      <header className="flex items-center justify-between">
        {thai ? "ปฏิทิน" : "Calendar"}
        <button className={button} onClick={() => dialog.current?.close()}>{thai ? "ปิด" : "Close"}</button>
      </header>
      {error && <p role="alert" className="my-3 text-rose-200">{error}</p>}
      {busy ? <p role="status">…</p> : !items.length && !error && <p className="mt-4">{thai ? "ไม่มีนัด" : "No meetings"}</p>}
      {items.map((a) => <article key={a.id} className="mt-4 space-y-2 border-t border-white/15 pt-3 text-sm">
        <div className="text-cyan-200">{time(a.start)} – {time(a.end)} · {thai ? statuses[a.status] : a.status}</div>
        <p>{a.activity} · {a.names.join(", ")}</p>
        <p>{a.venue} · {a.travel} {thai ? "นาทีจากจุดที่นัด" : "min from booking location"} {a.reason}</p>
        <div className="flex flex-wrap gap-2">
          {a.status === "pending" && <>
            <button className={button} disabled={busy} onClick={() => load(a, "accept")}>{thai ? "ยืนยัน" : "Accept"}</button>
            {onSuggest && <button className={button} onClick={() => {
              dialog.current?.close();
              onSuggest(thai ? "สำหรับ " + a.activity + " เปลี่ยนเวลาเป็น " : "For " + a.activity + ", could we meet instead at ");
            }}>{thai ? "เสนอเวลาอื่น" : "Suggest another time"}</button>}
            <button className={button} disabled={busy} onClick={() => load(a, "decline")}>{thai ? "ปฏิเสธ" : "Decline"}</button>
          </>}
          {a.status === "confirmed" && <>
            {onMove && <button className={button} disabled={busy} onClick={() => {
              dialog.current?.close();
              onMove(a.locationId);
            }}>{thai ? "เดินทาง" : "Travel"}</button>}
            <button className={button} disabled={busy} onClick={() => load(a, "cancel")}>{thai ? "ยกเลิกนัด" : "Cancel meeting"}</button>
          </>}
        </div>
      </article>)}
    </dialog>
  </>;
}
