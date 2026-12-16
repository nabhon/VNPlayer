import { useRef, useState } from "react";
import type { Appointment } from "@vnplayer/shared";

const button = "cursor-pointer border border-neutral-400/50 bg-neutral-800/85 px-3 py-2 text-xs text-neutral-100 hover:border-neutral-200 hover:bg-neutral-700/90 disabled:opacity-40";
const iconButton = "relative flex h-14 w-14 sm:h-15 sm:w-15 items-center justify-center rounded-full border-2 border-white/30 bg-black/80 text-white backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)] transition cursor-pointer hover:border-cyan-400 hover:bg-black/95 hover:text-cyan-200 disabled:opacity-50";
const time = (n: number) => "D" + (Math.floor(n / 1440) + 1) + " " +
  String(Math.floor(n / 60) % 24).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
const statuses = { pending: "รอตอบ", confirmed: "ยืนยันแล้ว", canceled: "ยกเลิก", declined: "ปฏิเสธ",
  expired: "หมดเวลา", skipped: "พลาดนัด", attended: "เข้าร่วมแล้ว", blocked: "ไม่พร้อม" };

export function Calendar({ thai, reminder, proposalId, iconOnly = false, onMove, onSuggest, onChange }: {
  thai: boolean;
  reminder?: Appointment;
  proposalId?: string;
  iconOnly?: boolean;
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
  const label = (pending ? (thai ? "นัดหมายใหม่" : "New invitation") : thai ? "ปฏิทิน" : "Calendar")
    + (reminder ? " · " + time(reminder.start) + " · " + reminder.venue : "");
  return <>
    <button
      className={iconOnly ? iconButton : button}
      type="button"
      disabled={busy}
      title={label}
      aria-label={label}
      onClick={() => {
        setItems([]);
        dialog.current?.showModal();
        void load();
      }}
    >
      {iconOnly ? (
        <>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="square"
            strokeLinejoin="miter"
            className="h-5 w-5"
          >
            <rect x="3" y="4" width="18" height="17" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="16" y1="2" x2="16" y2="6" />
          </svg>
          {(pending || reminder) && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 h-2.5 w-2.5 rounded-full bg-cyan-400 ring-2 ring-black"
            />
          )}
        </>
      ) : (
        label
      )}
    </button>
    <dialog
      ref={dialog}
      onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}
      className="m-auto max-h-[85dvh] w-[min(94vw,34rem)] overflow-auto border border-neutral-400/60 bg-gradient-to-r from-[#242424]/95 via-[#2e2e2e]/95 to-[#222222]/95 p-4 text-neutral-100 shadow-[0_8px_28px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-md backdrop:bg-black/60"
    >
      <header className="flex items-center justify-between text-neutral-100">
        {thai ? "ปฏิทิน" : "Calendar"}
        <button className={button} onClick={() => dialog.current?.close()}>{thai ? "ปิด" : "Close"}</button>
      </header>
      {error && <p role="alert" className="my-3 text-rose-200">{error}</p>}
      {busy ? <p role="status" className="mt-4 text-neutral-300">…</p> : !items.length && !error && <p className="mt-4 text-neutral-300">{thai ? "ไม่มีนัด" : "No meetings"}</p>}
      {items.map((a) => <article key={a.id} className="mt-4 space-y-2 border-t border-neutral-400/25 pt-3 text-sm">
        <div className="font-medium text-neutral-200">{time(a.start)} – {time(a.end)} · {thai ? statuses[a.status] : a.status}</div>
        <p className="text-neutral-100">{a.activity} · {a.names.join(", ")}</p>
        <p className="text-neutral-300">{a.venue} · {a.travel} {thai ? "นาทีจากจุดที่นัด" : "min from booking location"} {a.reason}</p>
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
