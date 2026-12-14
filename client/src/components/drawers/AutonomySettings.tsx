import { useEffect, useState } from "react";
import { AUTONOMY_MODES, type AutonomyMode, type AutonomyPreview } from "@vnplayer/shared";

export function AutonomySettings({ onChange }: { onChange?: () => void }) {
  const [data, setData] = useState<AutonomyPreview>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/world/autonomy", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setData(await res.json() as AutonomyPreview);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);

  async function change(mode: AutonomyMode) {
    setSaving(true);
    setError(false);
    try {
      const response = await fetch("/api/world/autonomy", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saveId: data?.saveId, mode }),
      });
      if (!response.ok) throw new Error();
      setData(await response.json() as AutonomyPreview);
      onChange?.();
    } catch {
      setError(true);
    } finally { setSaving(false); }
  }

  return <section className="space-y-3 border border-white/15 bg-black/30 p-4 text-sm text-white">
    <h3>Free-time autonomy · current save</h3>
    <p className="text-xs leading-relaxed text-neutral-300">
      Light allows breaks when energy is low. Normal also allows visits to friends.
      Off restores usual schedules and keeps confirmed meetings.
    </p>
    {error && <p role="alert" className="text-rose-200">Couldn’t load or save autonomy. Reopen Settings to retry.</p>}
    {data && <>
      <div className="flex gap-2">
        {AUTONOMY_MODES.map((mode) => <button type="button" key={mode}
          className="cursor-pointer border border-white/20 px-3 py-2 capitalize aria-pressed:border-cyan-300 aria-pressed:text-cyan-200"
          aria-pressed={mode === data.mode} disabled={saving} onClick={() => change(mode)}>{mode}</button>)}
      </div>
      <details>
        <summary className="cursor-pointer text-cyan-100">{data.mode === "off" ? "Preview Normal" : "Current trips and preview"}</summary>
        <ul className="mt-2 max-h-48 space-y-2 overflow-auto text-xs text-neutral-300">
          {data.decisions.map((d, i) => <li key={i}><b>{d.actor}</b> · {d.active ? "Active · " : ""}{d.reason}</li>)}
        </ul>
      </details>
    </>}
  </section>;
}
