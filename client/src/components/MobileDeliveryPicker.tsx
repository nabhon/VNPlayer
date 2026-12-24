import { useEffect, useRef, useState } from "react";
import { playerExpressions, playerMoods, type PlayerDelivery } from "@vnplayer/shared";

type Field = keyof PlayerDelivery;
type Groups = { [F in Field]: [string, string, NonNullable<PlayerDelivery[F]>[]][] };
const groups: Groups = {
  mood: [
    ["Natural", "ทั่วไป", ["calm", "serious"]],
    ["Positive", "เชิงบวก", ["happy", "playful", "affectionate"]],
    ["Vulnerable", "เปราะบาง", ["embarrassed", "nervous", "worried", "frightened"]],
    ["Low energy", "อ่อนล้าและเศร้า", ["sad", "lonely", "tired", "disappointed"]],
    ["Tense", "ตึงเครียด", ["annoyed", "angry", "cold", "sarcastic"]],
  ],
  expression: [
    ["Natural", "ทั่วไป", ["neutral", "expressionless"]],
    ["Smiling", "รอยยิ้ม", ["soft_smile", "bright_smile", "forced_smile", "smirk"]],
    ["Shy", "เขินอาย", ["blushing", "avoiding_eye_contact", "looking_down"]],
    ["Distressed", "ทุกข์ใจ", ["teary_eyed", "crying", "exhausted"]],
    ["Tense", "ตึงเครียด", ["serious", "frowning", "pouting", "glare"]],
    ["Reactive", "ปฏิกิริยา", ["surprised", "confused"]],
  ],
};

const thaiCues: { [F in Field]: Record<NonNullable<PlayerDelivery[F]>, string> } = {
  mood: {
    calm: "น้ำเสียงสงบนิ่ง", happy: "น้ำเสียงสดใส กระตือรือร้น", playful: "พูดหยอกล้อเบา ๆ",
    affectionate: "น้ำเสียงอบอุ่น ห่วงใย", embarrassed: "พูดติดขัดด้วยความเขิน", nervous: "พูดเว้นช่วงอย่างไม่สบายใจ",
    sad: "เสียงเบาและหม่นเศร้า", lonely: "น้ำเสียงแผ่วเบา โหยหา", tired: "น้ำเสียงอ่อนล้า ไร้เรี่ยวแรง",
    worried: "น้ำเสียงตึงเครียดและกังวล", serious: "พูดหนักแน่น ชัดถ้อยชัดคำ", annoyed: "พูดห้วนอย่างไม่สบอารมณ์",
    angry: "น้ำเสียงแข็งกร้าว ร้อนแรง", cold: "น้ำเสียงเย็นชา ห่างเหิน", sarcastic: "เน้นคำอย่างเหน็บแนม",
    frightened: "เสียงสั่นด้วยความกลัว", disappointed: "น้ำเสียงข่มความผิดหวัง",
  },
  expression: {
    neutral: "สีหน้าผ่อนคลาย", soft_smile: "ยิ้มบาง ๆ อย่างอ่อนโยน", bright_smile: "ยิ้มกว้างอย่างสดใส",
    forced_smile: "ยิ้มเกร็งอย่างเห็นได้ชัด", smirk: "ยกมุมปากข้างหนึ่ง", blushing: "แก้มแดง",
    avoiding_eye_contact: "คอยเบนสายตาหนี", looking_down: "หลุบตาลง", serious: "สีหน้านิ่งและจดจ่อ",
    frowning: "ขมวดคิ้วเข้าหากัน", pouting: "ยื่นริมฝีปากเล็กน้อย", surprised: "เบิกตากว้าง",
    confused: "มองอย่างสงสัย", teary_eyed: "น้ำตาเอ่อคลอ", crying: "น้ำตาไหลอาบแก้ม",
    exhausted: "หนังตาหนัก สีหน้าอ่อนล้า", expressionless: "สีหน้านิ่ง อ่านไม่ออก", glare: "จ้องเขม็งอย่างท้าทาย",
  },
};

const catalog = { mood: playerMoods, expression: playerExpressions };
const recentKey = "vn.delivery.recent";
type Recent = Record<Field, string[]>;
function readRecent(): Recent {
  const result: Recent = { mood: [], expression: [] };
  try {
    const stored = JSON.parse(localStorage.getItem(recentKey) ?? "null");
    for (const f of ["mood", "expression"] as const) {
      if (Array.isArray(stored?.[f])) result[f] = stored[f].filter(
        (id: unknown) => typeof id === "string" && Object.hasOwn(catalog[f], id)
      ).slice(0, 3);
    }
  } catch { /* Storage may be unavailable. */ }
  return result;
}

function Icon({ name }: { name: Field | "reset" }) {
  return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {name === "expression" ? <><circle cx="12" cy="12" r="9"/><path d="M9 9h.1M15 9h.1M8 14q4 5 8 0"/></>
      : name === "mood" ? <path d="M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"/>
      : <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8"/>}
  </svg>;
}

const selectable = "min-h-11 border px-2 py-1 border-white/15 bg-white/5 text-neutral-200 aria-pressed:border-cyan-300/70 aria-pressed:bg-cyan-400/10 aria-pressed:text-cyan-200";

export function MobileDeliveryPicker({ value, change, thai, voiceOnly, disabled }: {
  value: PlayerDelivery;
  change: (next: PlayerDelivery) => void;
  thai: boolean;
  voiceOnly: boolean;
  disabled: boolean;
}) {
  const [field, setField] = useState<Field | null>(null);
  const [draft, setDraft] = useState<PlayerDelivery>({});
  const [recent, setRecent] = useState<Recent>({ mood: [], expression: [] });
  const dialog = useRef<HTMLDialogElement>(null);
  const swipe = useRef<number | null>(null);
  const fields: Field[] = voiceOnly ? ["mood"] : ["mood", "expression"];
  const labels = thai ? { mood: "อารมณ์", expression: "สีหน้า" } : { mood: "Mood", expression: "Face" };
  const reset = thai ? "ล้าง" : "Reset";
  const auto = thai ? "อัตโนมัติ" : "Auto";
  const lang = thai ? 1 : 0;
  const open = field !== null;

  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    const desktop = window.matchMedia("(min-width: 40rem)");
    const dismiss = () => setField(null);
    desktop.addEventListener("change", dismiss);
    el.showModal();
    return () => {
      desktop.removeEventListener("change", dismiss);
      el.close();
    };
  }, [open]);

  function apply() {
    const next = { ...recent };
    for (const f of fields) {
      const id = draft[f];
      if (id && id !== value[f]) next[f] = [id, ...recent[f].filter(item => item !== id)].slice(0, 3);
    }
    try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch { /* Optional. */ }
    change(draft);
    setField(null);
  }

  function option(id: string) {
    if (!field) return null;
    const items: Record<string, readonly string[]> = catalog[field];
    const selected = (draft[field] ?? "") === id;
    return <button type="button" key={id} aria-pressed={selected}
      className={selectable + (id ? "" : " w-full")}
      onClick={() => setDraft({ ...draft, [field]: id || undefined })}>
      {selected && <span aria-hidden="true">✓ </span>}{id ? items[id][lang] : auto}
    </button>;
  }

  return <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
    className="flex sm:hidden items-center gap-1.5 text-xs">
    {fields.map(f => {
      const id = value[f];
      const items: Record<string, readonly string[]> = catalog[f];
      const name = id ? items[id][lang] : auto;
      return <button key={f} type="button" aria-label={labels[f] + " · " + name} aria-haspopup="dialog"
        disabled={disabled} className={"flex min-h-11 min-w-0 items-center disabled:opacity-50 " + (id ? "text-cyan-200" : "text-neutral-300")}
        onClick={() => {
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
          setRecent(readRecent());
          setDraft(value);
          setField(f);
        }}>
        <span className={"flex min-w-0 items-center gap-1.5 border px-2 py-1.5 " + (id ? "border-cyan-300/60 bg-cyan-400/10" : "border-white/20")}>
          <Icon name={f}/><span className="truncate">{id ? name : labels[f] + " · " + auto}</span>
        </span>
      </button>;
    })}
    {fields.some(f => value[f]) && <button type="button" className="ml-auto grid size-11 shrink-0 place-items-center text-cyan-200"
      aria-label={reset} disabled={disabled} onClick={() => change({})}><Icon name="reset"/></button>}

    {field && <dialog ref={dialog} aria-label={thai ? "การแสดงออก" : "Your delivery"}
      onCancel={e => { e.preventDefault(); setField(null); }}
      onClick={e => { if (e.target === e.currentTarget) setField(null); }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none bg-transparent text-sm text-white backdrop:bg-black/50">
      <div className="flex h-[65dvh] min-h-[min(26rem,90dvh)] flex-col border-t border-cyan-300/60 bg-[#10151c] px-3 pb-[max(.5rem,env(safe-area-inset-bottom))]">
        <div className="flex shrink-0 touch-none items-center gap-2 border-b border-white/15"
          onTouchStart={e => { swipe.current = e.touches[0].clientY; }}
          onTouchCancel={() => { swipe.current = null; }}
          onTouchEnd={e => {
            if (swipe.current !== null && e.changedTouches[0].clientY - swipe.current > 50) {
              e.preventDefault();
              setField(null);
            }
            swipe.current = null;
          }}>
          {fields.map(f => <button key={f} type="button" aria-pressed={field === f}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 border-b-2 border-transparent focus:not-focus-visible:outline-none aria-pressed:border-cyan-300 aria-pressed:text-cyan-200"
            onClick={() => setField(f)}><Icon name={f}/>{labels[f]}</button>)}
          <button type="button" aria-label={thai ? "ปิด" : "Close"} className="size-11 text-xl" onClick={() => setField(null)}>×</button>
        </div>
        <div aria-live="polite" className="space-y-1 py-2 text-xs text-neutral-300">
          {fields.map(f => {
            const id = draft[f];
            const items: Record<string, readonly string[]> = catalog[f];
            const translations: Record<string, string> = thaiCues[f];
            return <div key={f}><strong className="text-cyan-200">{id ? items[id][lang] : labels[f]}</strong>
              {" · "}{id ? (thai ? translations[id] : items[id][2]) : (thai ? "ตีความตามบทสนทนา" : "Inferred from context")}</div>;
          })}
        </div>
        <div key={field} className="ak-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3">
          {option("")}
          {recent[field].length > 0 && <>
            <h3 className="mt-3 mb-1 text-xs uppercase text-neutral-400">{thai ? "ล่าสุด" : "Recent"}</h3>
            <div className="grid grid-cols-3 gap-1 text-xs">{recent[field].map(option)}</div>
          </>}
          {groups[field].map(group => <section key={group[0]}>
            <h3 className="mt-3 mb-1 text-xs uppercase text-neutral-400">{group[lang]}</h3>
            <div className="grid grid-cols-2 gap-1.5">{group[2].map(option)}</div>
          </section>)}
        </div>
        <div className="flex shrink-0 gap-2 border-t border-white/15 pt-2">
          <button type="button" className={selectable + " flex-1"} onClick={() => setDraft({})}>{reset}</button>
          <button type="button" disabled={disabled} className="min-h-11 flex-[2] bg-cyan-300 font-semibold text-black disabled:opacity-50"
            onClick={apply}>{thai ? "เสร็จสิ้น" : "Done"}</button>
        </div>
      </div>
    </dialog>}
  </div>;
}
