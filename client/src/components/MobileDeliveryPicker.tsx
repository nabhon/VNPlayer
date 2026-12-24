import { useEffect, useRef, useState } from "react";
import {
  playerDeliveryComboGroups,
  playerDeliveryGroups,
  playerExpressions,
  playerMoods,
  type PlayerDelivery,
} from "@vnplayer/shared";

type Field = keyof PlayerDelivery;
type Tab = Field | "combo";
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

function Icon({ name }: { name: Tab | "reset" }) {
  return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {name === "expression" ? <><circle cx="12" cy="12" r="9"/><path d="M9 9h.1M15 9h.1M8 14q4 5 8 0"/></>
      : name === "mood" ? <path d="M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"/>
      : name === "combo" ? <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/>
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
  const [tab, setTab] = useState<Tab | null>(null);
  const [draft, setDraft] = useState<PlayerDelivery>({});
  const [recent, setRecent] = useState<Recent>({ mood: [], expression: [] });
  const dialog = useRef<HTMLDialogElement>(null);
  const swipe = useRef<number | null>(null);
  const fields: Field[] = voiceOnly ? ["mood"] : ["mood", "expression"];
  const tabs: Tab[] = voiceOnly ? ["mood"] : ["combo", "mood", "expression"];
  const labels = thai
    ? { combo: "คอมโบ", mood: "อารมณ์", expression: "สีหน้า" }
    : { combo: "Combos", mood: "Mood", expression: "Face" };
  const reset = thai ? "ล้าง" : "Reset";
  const auto = thai ? "อัตโนมัติ" : "Auto";
  const lang = thai ? 1 : 0;
  const open = tab !== null;

  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    const desktop = window.matchMedia("(min-width: 40rem)");
    const dismiss = () => setTab(null);
    desktop.addEventListener("change", dismiss);
    el.showModal();
    return () => {
      desktop.removeEventListener("change", dismiss);
      el.close();
    };
  }, [open]);

  function openSheet(nextTab: Tab) {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    setRecent(readRecent());
    setDraft(value);
    setTab(nextTab);
  }

  function apply() {
    const next = { ...recent };
    for (const f of fields) {
      const id = draft[f];
      if (id && id !== value[f]) next[f] = [id, ...recent[f].filter(item => item !== id)].slice(0, 3);
    }
    try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch { /* Optional. */ }
    change(draft);
    setTab(null);
  }

  function option(id: string) {
    if (!tab || tab === "combo") return null;
    const items: Record<string, readonly string[]> = catalog[tab];
    const selected = (draft[tab] ?? "") === id;
    return <button type="button" key={id} aria-pressed={selected}
      className={selectable + (id ? "" : " w-full")}
      onClick={() => setDraft({ ...draft, [tab]: id || undefined })}>
      {selected && <span aria-hidden="true">✓ </span>}{id ? items[id][lang] : auto}
    </button>;
  }

  return <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
    className="flex sm:hidden items-center gap-1.5 text-xs">
    {!voiceOnly && (
      <button type="button" aria-label={labels.combo} aria-haspopup="dialog"
        disabled={disabled}
        className="flex min-h-11 shrink-0 items-center text-amber-200 disabled:opacity-50"
        onClick={() => openSheet("combo")}>
        <span className="flex items-center gap-1 border border-amber-400/45 bg-amber-500/10 px-2 py-1.5">
          <Icon name="combo" /><span className="truncate">{labels.combo}</span>
        </span>
      </button>
    )}
    {fields.map(f => {
      const id = value[f];
      const items: Record<string, readonly string[]> = catalog[f];
      const name = id ? items[id][lang] : auto;
      return <button key={f} type="button" aria-label={labels[f] + " · " + name} aria-haspopup="dialog"
        disabled={disabled} className={"flex min-h-11 min-w-0 items-center disabled:opacity-50 " + (id ? "text-cyan-200" : "text-neutral-300")}
        onClick={() => openSheet(f)}>
        <span className={"flex min-w-0 items-center gap-1.5 border px-2 py-1.5 " + (id ? "border-cyan-300/60 bg-cyan-400/10" : "border-white/20")}>
          <Icon name={f}/><span className="truncate">{id ? name : labels[f] + " · " + auto}</span>
        </span>
      </button>;
    })}
    {fields.some(f => value[f]) && <button type="button" className="ml-auto grid size-11 shrink-0 place-items-center text-cyan-200"
      aria-label={reset} disabled={disabled} onClick={() => change({})}><Icon name="reset"/></button>}

    {tab && <dialog ref={dialog} aria-label={thai ? "การแสดงออก" : "Your delivery"}
      onCancel={e => { e.preventDefault(); setTab(null); }}
      onClick={e => { if (e.target === e.currentTarget) setTab(null); }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none bg-transparent text-sm text-white backdrop:bg-black/50">
      <div className="flex h-[65dvh] min-h-[min(26rem,90dvh)] flex-col border-t border-cyan-300/60 bg-[#10151c] px-3 pb-[max(.5rem,env(safe-area-inset-bottom))]">
        <div className="flex shrink-0 touch-none items-center gap-2 border-b border-white/15"
          onTouchStart={e => { swipe.current = e.touches[0].clientY; }}
          onTouchCancel={() => { swipe.current = null; }}
          onTouchEnd={e => {
            if (swipe.current !== null && e.changedTouches[0].clientY - swipe.current > 50) {
              e.preventDefault();
              setTab(null);
            }
            swipe.current = null;
          }}>
          {tabs.map(t => <button key={t} type="button" aria-pressed={tab === t}
            className="flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-2 border-transparent focus:not-focus-visible:outline-none aria-pressed:border-cyan-300 aria-pressed:text-cyan-200"
            onClick={() => setTab(t)}><Icon name={t}/>{labels[t]}</button>)}
          <button type="button" aria-label={thai ? "ปิด" : "Close"} className="size-11 text-xl" onClick={() => setTab(null)}>×</button>
        </div>
        <div aria-live="polite" className="space-y-1 py-2 text-xs text-neutral-300">
          {fields.map(f => {
            const id = draft[f];
            const items: Record<string, readonly string[]> = catalog[f];
            return <div key={f}><strong className="text-cyan-200">{id ? items[id][lang] : labels[f]}</strong>
              {" · "}{id ? items[id][thai ? 3 : 2] : (thai ? "ตีความตามบทสนทนา" : "Inferred from context")}</div>;
          })}
        </div>
        <div key={tab} className="ak-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3">
          {tab === "combo" ? (
            playerDeliveryComboGroups.map(([enGroup, thGroup, list]) => (
              <section key={enGroup}>
                <h3 className="mt-3 mb-1 text-xs uppercase text-neutral-400">
                  {thai ? thGroup : enGroup}
                </h3>
                <div className="grid grid-cols-2 gap-1.5">
                  {list.map(combo => {
                    const selected =
                      draft.mood === combo.mood && draft.expression === combo.expression;
                    return (
                      <button
                        key={combo.id}
                        type="button"
                        aria-pressed={selected}
                        className={selectable + " flex flex-col items-start justify-center text-left"}
                        onClick={() =>
                          setDraft({ mood: combo.mood, expression: combo.expression })
                        }
                      >
                        <span className="font-medium leading-tight">
                          {selected && <span aria-hidden="true">✓ </span>}
                          {thai ? combo.th : combo.en}
                        </span>
                        <span className="mt-0.5 text-[10px] text-neutral-400 truncate w-full">
                          {playerMoods[combo.mood][lang]} · {playerExpressions[combo.expression][lang]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))
          ) : (
            <>
              {option("")}
              {recent[tab].length > 0 && <>
                <h3 className="mt-3 mb-1 text-xs uppercase text-neutral-400">{thai ? "ล่าสุด" : "Recent"}</h3>
                <div className="grid grid-cols-3 gap-1 text-xs">{recent[tab].map(option)}</div>
              </>}
              {playerDeliveryGroups[tab].map(group => <section key={group[0]}>
                <h3 className="mt-3 mb-1 text-xs uppercase text-neutral-400">{group[lang]}</h3>
                <div className="grid grid-cols-2 gap-1.5">{group[2].map(option)}</div>
              </section>)}
            </>
          )}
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
