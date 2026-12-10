import { useEffect, useState } from "react";
import type { UserPersona } from "@vnplayer/shared";

function makeNewPersona(): UserPersona {
  return {
    id: `persona_${String(Date.now()).slice(-4)}`,
    name: "",
    gender: "",
    species: "Human",
    appearance: "",
    personality: "",
    notes: "",
  };
}

export function PersonaEditor() {
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [activeId, setActiveId] = useState("default");
  const [draft, setDraft] = useState<UserPersona>(makeNewPersona());
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh(selectId?: string) {
    const res = await fetch("/api/personas");
    if (!res.ok) return;
    const data = (await res.json()) as {
      personas: UserPersona[];
      activePersonaId: string;
    };
    setPersonas(data.personas);
    setActiveId(data.activePersonaId);
    const target =
      data.personas.find((p) => p.id === (selectId ?? data.activePersonaId)) ??
      data.personas[0];
    if (target) {
      setDraft(target);
      setIsNew(false);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSelect(personaId: string) {
    if (personaId === "__new__") {
      setDraft(makeNewPersona());
      setIsNew(true);
      setNotice(null);
      return;
    }
    const found = personas.find((p) => p.id === personaId);
    if (!found) return;
    setDraft(found);
    setIsNew(false);
    setNotice(null);

    // Immediately switch active persona when picked
    const res = await fetch("/api/personas/active", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: found.id }),
    });
    if (res.ok) {
      setActiveId(found.id);
      setNotice(`Switched active persona to "${found.name}".`);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const url = isNew
        ? "/api/personas"
        : `/api/personas/${encodeURIComponent(draft.id)}`;
      const res = await fetch(url, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isNew ? { ...draft, activate: true } : draft),
      });
      const data = (await res.json()) as {
        persona?: UserPersona;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Failed to save persona");
      await refresh(data.persona?.id);
      setNotice(`Saved persona "${data.persona?.name}" (active).`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (isNew || personas.length <= 1) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/personas/${encodeURIComponent(draft.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Delete failed");
      await refresh();
      setNotice("Persona deleted.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">User Personas</h3>
          <p className="text-slate-400">
            Create & switch between multiple player personas (injected into{" "}
            <code className="text-sky-300">{"{{user}}"}</code> and{" "}
            <code className="text-sky-300">{"{{userPersona}}"}</code>).
          </p>
        </div>
      </div>

      {/* Persona Switcher Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
        <select
          value={isNew ? "__new__" : draft.id}
          onChange={(e) => handleSelect(e.target.value)}
          className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
        >
          {personas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === activeId ? "● " : ""}
              {p.name} ({p.id})
            </option>
          ))}
          <option value="__new__">+ New Persona</option>
        </select>

        <button
          type="button"
          onClick={() => handleSelect("__new__")}
          className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
        >
          + New
        </button>

        {!isNew && personas.length > 1 && (
          <button
            type="button"
            disabled={busy}
            onClick={handleDelete}
            className="rounded-lg bg-rose-950/70 px-3 py-1.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
          >
            Delete
          </button>
        )}
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label className="block text-slate-400 mb-1">ID (slug)</label>
          <input
            type="text"
            disabled={!isNew}
            value={draft.id}
            onChange={(e) => setDraft({ ...draft, id: e.target.value })}
            placeholder="e.g. kaito"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-white disabled:opacity-60"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Name</label>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="Player"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Gender</label>
          <input
            type="text"
            value={draft.gender}
            onChange={(e) => setDraft({ ...draft, gender: e.target.value })}
            placeholder="e.g. Male / Female"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Species</label>
          <input
            type="text"
            value={draft.species}
            onChange={(e) => setDraft({ ...draft, species: e.target.value })}
            placeholder="Human"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
        </div>
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Appearance</label>
        <textarea
          rows={2}
          value={draft.appearance}
          onChange={(e) => setDraft({ ...draft, appearance: e.target.value })}
          placeholder="Short black hair, dark jacket, tired eyes..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Personality</label>
        <textarea
          rows={2}
          value={draft.personality}
          onChange={(e) => setDraft({ ...draft, personality: e.target.value })}
          placeholder="Quiet, observant, kind to friends..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <div>
        <label className="block text-slate-400 mb-1">Background / Notes</label>
        <textarea
          rows={2}
          value={draft.notes}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
          placeholder="Transfer student who just moved into town..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
        />
      </div>

      <button
        disabled={busy}
        type="submit"
        className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
      >
        {busy ? "Saving..." : isNew ? "Create & Activate Persona" : "Save Persona"}
      </button>
    </form>
  );
}
