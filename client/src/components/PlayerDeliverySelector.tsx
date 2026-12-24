import { useEffect, useState } from "react";
import { MobileDeliveryPicker } from "./MobileDeliveryPicker";
import {
  parseDelivery,
  playerDeliveryComboGroups,
  playerDeliveryCombos,
  playerDeliveryGroups,
  playerExpressions,
  playerMoods,
  type PlayerDelivery,
} from "@vnplayer/shared";

export function usePlayerDelivery(key: string, restored: boolean, voiceOnly: boolean) {
  const [value, setValue] = useState<PlayerDelivery>(() => {
    if (!restored) return {};
    try {
      const saved = JSON.parse(sessionStorage.getItem("vn.delivery") ?? "null");
      return saved?.key === key ? parseDelivery(saved.value, voiceOnly) ?? {} : {};
    } catch { return {}; }
  });
  const [thread, setThread] = useState(key);
  if (thread !== key) {
    setThread(key);
    setValue({});
  }
  useEffect(() => {
    try {
      sessionStorage.setItem("vn.delivery", JSON.stringify({ key, value }));
    } catch { /* Private browsing may block persistence. */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function deliveryLabel(value: PlayerDelivery, thai: boolean) {
  const i = thai ? 1 : 0;
  return [value.mood && playerMoods[value.mood]?.[i],
    value.expression && playerExpressions[value.expression]?.[i]].filter(Boolean).join(" · ");
}

export function PlayerDeliverySelector({ value, change, thai, voiceOnly, disabled }: {
  value: PlayerDelivery;
  change: (next: PlayerDelivery) => void;
  thai: boolean;
  voiceOnly: boolean;
  disabled: boolean;
}) {
  const clear = thai ? "ล้าง" : "Clear";
  const matchedComboId =
    !voiceOnly && value.mood && value.expression
      ? playerDeliveryCombos.find(
          c => c.mood === value.mood && c.expression === value.expression
        )?.id ?? ""
      : "";
  return (
    <>
    <MobileDeliveryPicker value={value} change={change} thai={thai} voiceOnly={voiceOnly} disabled={disabled} />
    <div className="hidden sm:flex min-w-0 items-center gap-2 pt-1 pb-1.5 text-xs" onClick={e => e.stopPropagation()}>
      {!voiceOnly && (
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-amber-300/90">
          <span className="shrink-0">{thai ? "คอมโบ" : "Combo"}</span>
          <select
            aria-label={thai ? "คอมโบ" : "Combo"}
            value={matchedComboId}
            disabled={disabled}
            onChange={e => {
              const found = playerDeliveryCombos.find(c => c.id === e.target.value);
              if (found) change({ mood: found.mood, expression: found.expression });
              else change({});
            }}
            className={`min-w-0 w-full sm:flex-1 cursor-pointer truncate border bg-neutral-950/90 px-1 py-2 disabled:opacity-50 ${
              matchedComboId
                ? "border-amber-400/60 text-amber-200"
                : "border-white/20 text-neutral-300"
            }`}
          >
            <option value="">
              {value.mood || value.expression
                ? thai ? "กำหนดเอง" : "Custom"
                : thai ? "เลือกคอมโบ..." : "Quick combo..."}
            </option>
            {playerDeliveryComboGroups.map(([enGroup, thGroup, list]) => (
              <optgroup key={enGroup} label={thai ? thGroup : enGroup}>
                {list.map(combo => (
                  <option key={combo.id} value={combo.id}>
                    {thai ? combo.th : combo.en}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {(["mood", "expression"] as const).map(field => {
        const mood = field === "mood";
        if (!mood && voiceOnly) return null;
        const label = mood ? (thai ? "อารมณ์" : "Mood") : (thai ? "สีหน้า" : "Face");
        return (
          <label key={field} className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5 sm:max-w-56">
            <span className="text-neutral-300">{label}</span>
            <select aria-label={label} value={value[field] ?? ""} disabled={disabled}
              onChange={e => change({ ...value, [field]: e.target.value || undefined })}
              className={`min-w-0 w-full sm:flex-1 cursor-pointer truncate border bg-neutral-950/90 px-1 py-2 disabled:opacity-50 ${value[field] ? "border-cyan-400/60 text-cyan-200" : "border-white/20 text-neutral-300"}`}>
              <option value="">{thai ? "อัตโนมัติ" : "Auto"}</option>
              {playerDeliveryGroups[field].map(([enGroup, thGroup, ids]) => {
                const items: Record<string, readonly string[]> = mood ? playerMoods : playerExpressions;
                return (
                  <optgroup key={enGroup} label={thai ? thGroup : enGroup}>
                    {ids.map(id => (
                      <option key={id} value={id}>{items[id]?.[thai ? 1 : 0] ?? id}</option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </label>
        );
      })}
      <button type="button" disabled={disabled || !(value.mood || value.expression)}
        onClick={() => change({})} className="shrink-0 cursor-pointer px-1 py-2 text-cyan-200 disabled:opacity-35">
        {clear}
      </button>
    </div>
    </>
  );
}
