import { useEffect, useState } from "react";
import type { UserPersona } from "@vnplayer/shared";

const EMPTY_PERSONA: UserPersona = {
  name: "Player",
  gender: "",
  species: "Human",
  appearance: "",
  personality: "",
  notes: "",
};

export function PersonaEditor() {
  const [persona, setPersona] = useState<UserPersona>(EMPTY_PERSONA);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const res = await fetch("/api/persona");
      if (!res.ok) return;
      const data = (await res.json()) as { persona: UserPersona };
      setPersona({ ...EMPTY_PERSONA, ...data.persona });
    }
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/persona", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(persona),
      });
      if (!res.ok) throw new Error("Failed to save persona");
      const data = (await res.json()) as { persona: UserPersona };
      setPersona(data.persona);
      setNotice("Persona saved — injected into {{user}} and {{userPersona}}.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4 text-xs">
      <div>
        <h3 className="text-sm font-semibold text-white">User Persona</h3>
        <p className="text-slate-400">
          Defines who you are in the world. Automatically injected into prompts via{" "}
          <code className="text-sky-300">{"{{user}}"}</code> and{" "}
          <code className="text-sky-300">{"{{userPersona}}"}</code>.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="block text-slate-400 mb-1">Name</label>
          <input
            type="text"
            value={persona.name}
            onChange={(e) => setPersona({ ...persona, name: e.target.value })}
            placeholder="Player"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Gender</label>
          <input
            type="text"
            value={persona.gender}
            onChange={(e) => setPersona({ ...persona, gender: e.target.value })}
            placeholder="e.g. Male / Female"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Species</label>
          <input
            type="text"
            value={persona.species}
            onChange={(e) => setPersona({ ...persona, species: e.target.value })}
            placeholder="Human"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Appearance</label>
        <textarea
          rows={2}
          value={persona.appearance}
          onChange={(e) => setPersona({ ...persona, appearance: e.target.value })}
          placeholder="Short black hair, dark jacket, tired eyes..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Personality</label>
        <textarea
          rows={2}
          value={persona.personality}
          onChange={(e) => setPersona({ ...persona, personality: e.target.value })}
          placeholder="Quiet, observant, kind to friends..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Background / Notes</label>
        <textarea
          rows={2}
          value={persona.notes}
          onChange={(e) => setPersona({ ...persona, notes: e.target.value })}
          placeholder="Transfer student who just moved into town..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <button
        disabled={busy}
        type="submit"
        className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
      >
        {busy ? "Saving..." : "Save Persona"}
      </button>
    </form>
  );
}
