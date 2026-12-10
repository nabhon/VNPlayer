import { useEffect, useState } from "react";
import type {
  LoadedCharacter,
  LoadedLocation,
  LorebookConfig,
  PresetConfig,
} from "@vnplayer/shared";

export interface WorldPackDrawerProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

type PackTab = "export" | "import";
type ConflictMode = "skip" | "overwrite" | "rename";

interface InspectPreview {
  manifest: {
    name: string;
    author: string;
    description: string;
    exportedAt: string;
    characters: string[];
    locations: string[];
    presets: string[];
    lorebooks?: string[];
  };
  fileCount: number;
  conflicts: {
    characters: string[];
    locations: string[];
    presets: string[];
    lorebooks?: string[];
  };
}

export function WorldPackDrawer({
  open,
  onClose,
  onImported,
}: WorldPackDrawerProps) {
  const [tab, setTab] = useState<PackTab>("export");
  const [characters, setCharacters] = useState<LoadedCharacter[]>([]);
  const [locations, setLocations] = useState<LoadedLocation[]>([]);
  const [presets, setPresets] = useState<PresetConfig[]>([]);
  const [lorebooks, setLorebooks] = useState<LorebookConfig[]>([]);

  // Export selections
  const [packName, setPackName] = useState("My VNPlayer World");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [selChars, setSelChars] = useState<string[]>([]);
  const [selLocs, setSelLocs] = useState<string[]>([]);
  const [selPresets, setSelPresets] = useState<string[]>([]);
  const [selLorebooks, setSelLorebooks] = useState<string[]>([]);

  // Import state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<InspectPreview | null>(null);
  const [conflictMode, setConflictMode] = useState<ConflictMode>("skip");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    async function load() {
      const [cRes, lRes, pRes, bRes] = await Promise.all([
        fetch("/api/characters"),
        fetch("/api/locations"),
        fetch("/api/presets"),
        fetch("/api/lorebooks"),
      ]);
      if (cRes.ok) {
        const d = (await cRes.json()) as { characters: LoadedCharacter[] };
        setCharacters(d.characters);
        setSelChars(d.characters.map((c) => c.id));
      }
      if (lRes.ok) {
        const d = (await lRes.json()) as { locations: LoadedLocation[] };
        setLocations(d.locations);
        setSelLocs(d.locations.map((l) => l.id));
      }
      if (pRes.ok) {
        const d = (await pRes.json()) as { presets: PresetConfig[] };
        setPresets(d.presets);
        setSelPresets(d.presets.map((p) => p.id));
      }
      if (bRes.ok) {
        const d = (await bRes.json()) as { lorebooks: LorebookConfig[] };
        setLorebooks(d.lorebooks);
        setSelLorebooks(d.lorebooks.map((b) => b.id));
      }
    }
    load();
  }, [open]);

  if (!open) return null;

  function toggleId(list: string[], id: string, setter: (v: string[]) => void) {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  async function handleExport() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/packs/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packName,
          author,
          description,
          characterIds: selChars,
          locationIds: selLocs,
          presetIds: selPresets,
          lorebookIds: selLorebooks,
        }),
      });
      if (!res.ok) throw new Error("Failed to export world pack");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const slug =
        packName
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "_")
          .replace(/^_+|_+$/g, "") || "vnplayer_world_pack";
      a.href = url;
      a.download = `${slug}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ ok: true, text: `Downloaded "${slug}.zip"!` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Export failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSelect(file: File) {
    setSelectedFile(file);
    setPreview(null);
    setNotice(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/packs/inspect", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as InspectPreview & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to inspect .zip");
      setPreview(data);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Invalid .zip file",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    if (!selectedFile) return;
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("conflictMode", conflictMode);
      const res = await fetch("/api/packs/import", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        imported?: { characters: string[]; locations: string[]; presets: string[] };
        skipped?: { characters: string[]; locations: string[]; presets: string[] };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Import failed");
      const imp = data.imported!;
      setNotice({
        ok: true,
        text: `Imported ${imp.characters.length} character(s), ${imp.locations.length} location(s), and ${imp.presets.length} preset(s)!`,
      });
      onImported();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Import failed",
      });
    } finally {
      setBusy(false);
    }
  }

  const totalConflicts = preview
    ? preview.conflicts.characters.length +
      preview.conflicts.locations.length +
      preview.conflicts.presets.length
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-semibold text-white">
              World Packs (.zip)
            </h2>
            <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
              <button
                onClick={() => setTab("export")}
                className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                  tab === "export"
                    ? "bg-sky-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Export .zip
              </button>
              <button
                onClick={() => setTab("import")}
                className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                  tab === "import"
                    ? "bg-sky-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Import .zip
              </button>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        {notice && (
          <div
            className={`mx-6 mt-3 rounded-lg border px-3.5 py-2 text-xs ${
              notice.ok
                ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-200"
                : "border-rose-500/40 bg-rose-950/50 text-rose-200"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6 text-xs space-y-5">
          {tab === "export" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Pack Name</label>
                  <input
                    type="text"
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Author</label>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short note about this world pack..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </div>

              {/* Selection Lists */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <div className="font-semibold uppercase text-slate-400">
                    Characters ({selChars.length}/{characters.length})
                  </div>
                  {characters.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selChars.includes(c.id)}
                        onChange={() => toggleId(selChars, c.id, setSelChars)}
                        className="accent-sky-500"
                      />
                      <span>{c.name}</span>
                    </label>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <div className="font-semibold uppercase text-slate-400">
                    Locations ({selLocs.length}/{locations.length})
                  </div>
                  {locations.map((l) => (
                    <label key={l.id} className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selLocs.includes(l.id)}
                        onChange={() => toggleId(selLocs, l.id, setSelLocs)}
                        className="accent-sky-500"
                      />
                      <span>{l.name}</span>
                    </label>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <div className="font-semibold uppercase text-slate-400">
                    Presets ({selPresets.length}/{presets.length})
                  </div>
                  {presets.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selPresets.includes(p.id)}
                        onChange={() => toggleId(selPresets, p.id, setSelPresets)}
                        className="accent-sky-500"
                      />
                      <span>{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              {lorebooks.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <div className="font-semibold uppercase text-slate-400">
                    Lorebooks ({selLorebooks.length}/{lorebooks.length})
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {lorebooks.map((b) => (
                      <label key={b.id} className="flex items-center gap-2 text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selLorebooks.includes(b.id)}
                          onChange={() =>
                            toggleId(selLorebooks, b.id, setSelLorebooks)
                          }
                          className="accent-sky-500"
                        />
                        <span>{b.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <button
                disabled={
                  busy ||
                  (selChars.length === 0 &&
                    selLocs.length === 0 &&
                    selPresets.length === 0)
                }
                onClick={handleExport}
                className="w-full rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
              >
                {busy ? "Building .zip..." : "Download Full World Pack (.zip)"}
              </button>
            </>
          ) : (
            <>
              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 py-8 text-center hover:border-sky-400 cursor-pointer transition">
                <span className="text-sm font-semibold text-white">
                  {selectedFile
                    ? selectedFile.name
                    : "Click to choose a World Pack .zip file"}
                </span>
                <span className="mt-1 text-slate-400">
                  Includes characters, .webp sprites, locations, backgrounds, and presets.
                </span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileSelect(f);
                    e.target.value = "";
                  }}
                />
              </label>

              {preview && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {preview.manifest.name}
                      </div>
                      <div className="text-slate-400">
                        By {preview.manifest.author} · {preview.fileCount} files
                      </div>
                    </div>
                    {totalConflicts > 0 && (
                      <span className="rounded-full border border-amber-400/40 bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                        {totalConflicts} conflict(s)
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg bg-slate-900 p-2.5">
                      <div className="text-slate-400">Characters</div>
                      <div className="font-mono text-white mt-0.5">
                        {preview.manifest.characters.join(", ") || "None"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-900 p-2.5">
                      <div className="text-slate-400">Locations</div>
                      <div className="font-mono text-white mt-0.5">
                        {preview.manifest.locations.join(", ") || "None"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-900 p-2.5">
                      <div className="text-slate-400">Presets</div>
                      <div className="font-mono text-white mt-0.5">
                        {preview.manifest.presets.join(", ") || "None"}
                      </div>
                    </div>
                  </div>

                  {/* Conflict Strategy */}
                  <div className="space-y-1.5 pt-1">
                    <span className="block text-slate-400 font-semibold">
                      If an ID already exists:
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["skip", "Skip Existing"],
                          ["overwrite", "Overwrite"],
                          ["rename", "Keep Both (Rename)"],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setConflictMode(mode)}
                          className={`rounded-lg border py-1.5 font-medium cursor-pointer ${
                            conflictMode === mode
                              ? "border-sky-400 bg-sky-950/50 text-white"
                              : "border-slate-800 bg-slate-900 text-slate-300"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    disabled={busy}
                    onClick={handleImport}
                    className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                  >
                    {busy ? "Importing..." : "Import World Pack"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
