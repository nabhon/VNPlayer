import { useEffect, useState } from "react";
import type {
  LorebookConfig,
  LorebookEntry,
  LorebookPosition,
  SelectiveLogic,
  TriggeredLoreDebug,
} from "@vnplayer/shared";

export interface LorebookDrawerProps {
  open: boolean;
  onClose: () => void;
}

function emptyLorebook(): LorebookConfig {
  return {
    id: `lore_${String(Date.now()).slice(-4)}`,
    name: "New Lorebook",
    description: "",
    enabled: true,
    scanDepth: 4,
    tokenBudget: 1024,
    recursiveScanning: true,
    entries: [],
  };
}

function emptyEntry(nextUid: number): LorebookEntry {
  return {
    uid: nextUid,
    key: [],
    keysecondary: [],
    comment: `Entry ${nextUid + 1}`,
    content: "",
    constant: false,
    selective: false,
    selectiveLogic: 0,
    order: 100,
    position: 1,
    depth: 4,
    disable: false,
    probability: 100,
  };
}

export function LorebookDrawer({ open, onClose }: LorebookDrawerProps) {
  const [books, setBooks] = useState<LorebookConfig[]>([]);
  const [draft, setDraft] = useState<LorebookConfig | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [entryFilter, setEntryFilter] = useState("");
  const [testInput, setTestInput] = useState("");
  const [testAllEnabled, setTestAllEnabled] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{
    triggered: TriggeredLoreDebug[];
    totalEstimatedTokens: number;
  } | null>(null);

  async function refresh(selectId?: string) {
    const res = await fetch("/api/lorebooks");
    if (!res.ok) return;
    const data = (await res.json()) as { lorebooks: LorebookConfig[] };
    setBooks(data.lorebooks);
    const target =
      data.lorebooks.find((b) => b.id === (selectId ?? draft?.id)) ??
      data.lorebooks[0] ??
      null;
    if (target) {
      setDraft(target);
      setIsNew(false);
    } else if (!draft) {
      setDraft(emptyLorebook());
      setIsNew(true);
    }
  }

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function handleSave() {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    try {
      const url = isNew
        ? "/api/lorebooks"
        : `/api/lorebooks/${encodeURIComponent(draft.id)}`;
      const res = await fetch(url, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await res.json()) as {
        lorebook?: LorebookConfig;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Failed to save lorebook");
      await refresh(data.lorebook?.id);
      setNotice({ ok: true, text: `Saved lorebook "${data.lorebook?.name}".` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!draft || isNew) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/lorebooks/${encodeURIComponent(draft.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Failed to delete lorebook");
      setDraft(null);
      await refresh();
      setNotice({ ok: true, text: "Lorebook deleted." });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Delete failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleImportST(file: File) {
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/lorebooks/import-st", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        lorebook?: LorebookConfig;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Import failed");
      await refresh(data.lorebook?.id);
      setNotice({
        ok: true,
        text: `Imported SillyTavern lorebook "${data.lorebook?.name}" (${data.lorebook?.entries.length ?? 0} entries)!`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Import failed",
      });
    } finally {
      setBusy(false);
    }
  }

  function handleExportST() {
    if (!draft || isNew) return;
    window.open(
      `/api/lorebooks/${encodeURIComponent(draft.id)}/export-st`,
      "_blank"
    );
  }

  async function handleRunTriggerTest(e?: React.FormEvent) {
    e?.preventDefault();
    if (!testInput.trim()) return;
    setTestBusy(true);
    try {
      const res = await fetch("/api/lorebooks/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: testInput,
          draftBook: !testAllEnabled && draft ? draft : undefined,
          testAllEnabled,
        }),
      });
      if (!res.ok) throw new Error("Trigger test failed");
      const data = (await res.json()) as {
        triggered: TriggeredLoreDebug[];
        totalEstimatedTokens: number;
      };
      setTestResult(data);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Trigger test failed",
      });
    } finally {
      setTestBusy(false);
    }
  }

  function addEntry() {
    if (!draft) return;
    const maxUid = draft.entries.reduce((m, e) => Math.max(m, e.uid), -1);
    setDraft({
      ...draft,
      entries: [...draft.entries, emptyEntry(maxUid + 1)],
    });
  }

  function updateEntry(idx: number, patch: Partial<LorebookEntry>) {
    if (!draft) return;
    const next = [...draft.entries];
    next[idx] = { ...next[idx]!, ...patch };
    setDraft({ ...draft, entries: next });
  }

  function removeEntry(idx: number) {
    if (!draft) return;
    setDraft({
      ...draft,
      entries: draft.entries.filter((_, i) => i !== idx),
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Lorebooks (SillyTavern World Info Compatible)
            </h2>
            <p className="text-xs text-slate-400">
              Keyword & regex-triggered lore injected automatically into prompts. Import or export SillyTavern .json directly.
            </p>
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

        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <select
              value={isNew ? "__new__" : draft?.id ?? "__new__"}
              onChange={(e) => {
                if (e.target.value === "__new__") {
                  setDraft(emptyLorebook());
                  setIsNew(true);
                } else {
                  const found = books.find((b) => b.id === e.target.value);
                  if (found) {
                    setDraft(found);
                    setIsNew(false);
                  }
                }
              }}
              className="flex-1 min-w-[180px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.enabled ? "● " : "○ "}
                  {b.name} ({b.entries.length} entries)
                </option>
              ))}
              <option value="__new__">+ New Lorebook</option>
            </select>

            <button
              onClick={() => {
                setDraft(emptyLorebook());
                setIsNew(true);
              }}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              + New
            </button>

            <label className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-1.5 font-medium text-emerald-200 hover:bg-emerald-900/60 cursor-pointer">
              Import ST .json
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportST(f);
                  e.target.value = "";
                }}
              />
            </label>

            {draft && !isNew && (
              <button
                onClick={handleExportST}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                Export ST .json
              </button>
            )}

            <button
              disabled={busy || !draft}
              onClick={handleSave}
              className="rounded-lg bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
            >
              Save
            </button>

            {draft && !isNew && (
              <button
                disabled={busy}
                onClick={handleDelete}
                className="rounded-lg bg-rose-950/70 px-3 py-1.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
              >
                Delete
              </button>
            )}
          </div>

          {draft && (
            <>
              {/* Lorebook Metadata & Scanner Config */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div>
                  <label className="block text-slate-400 mb-1">ID (slug)</label>
                  <input
                    type="text"
                    disabled={!isNew}
                    value={draft.id}
                    onChange={(e) => setDraft({ ...draft, id: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-400 mb-1">Name</label>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Scan Depth</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={draft.scanDepth}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        scanDepth: Math.max(1, Number(e.target.value) || 4),
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Token Budget</label>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    step={64}
                    value={draft.tokenBudget}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tokenBudget: Math.max(64, Number(e.target.value) || 1024),
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                  />
                </div>

                <div className="col-span-full flex flex-wrap items-center gap-5 pt-1">
                  <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) =>
                        setDraft({ ...draft, enabled: e.target.checked })
                      }
                      className="accent-sky-500"
                    />
                    Enabled (Active in conversations)
                  </label>
                  <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.recursiveScanning}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          recursiveScanning: e.target.checked,
                        })
                      }
                      className="accent-sky-500"
                    />
                    Recursive scanning (entry A can trigger entry B)
                  </label>
                </div>
              </div>

              {/* Live Trigger Tester */}
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/15 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wider text-cyan-300 text-[11px]">
                    Live Trigger Tester (EN / TH / Regex)
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={testAllEnabled}
                      onChange={(e) => setTestAllEnabled(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    Test across all enabled lorebooks
                  </label>
                </div>
                <form onSubmit={handleRunTriggerTest} className="flex gap-2">
                  <input
                    type="text"
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    placeholder="Type a sample Thai or English message (e.g. จะมีนมไหม? / ควยหมา...)"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={testBusy || !testInput.trim()}
                    className="rounded-lg bg-cyan-600/80 px-3.5 py-1.5 font-semibold text-white hover:bg-cyan-500 disabled:opacity-45 cursor-pointer"
                  >
                    {testBusy ? "Testing..." : "Test"}
                  </button>
                </form>
                {testResult && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        Matched:{" "}
                        <strong className="text-cyan-200">
                          {testResult.triggered.length}
                        </strong>{" "}
                        entry(ies)
                      </span>
                      <span className="font-mono">
                        ~{testResult.totalEstimatedTokens} tokens
                      </span>
                    </div>
                    {testResult.triggered.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No entries triggered for this message.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {testResult.triggered.map((item, i) => (
                          <span
                            key={`${item.lorebookId}-${item.uid}-${i}`}
                            className="inline-flex items-center gap-1.5 rounded border border-cyan-500/35 bg-cyan-950/50 px-2 py-0.5 font-mono text-[10px] text-cyan-100"
                          >
                            <span className="font-semibold">{item.comment}</span>
                            <span className="text-cyan-300/80">
                              [{item.matchedBy}
                              {item.matchedKeyword ? `: ${item.matchedKeyword}` : ""}]
                            </span>
                            <span className="text-slate-400">
                              ~{item.estimatedTokens}t
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Entries List */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Entries ({draft.entries.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={entryFilter}
                      onChange={(e) => setEntryFilter(e.target.value)}
                      placeholder="Filter entries or keywords..."
                      className="w-52 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                    />
                    <button
                      onClick={addEntry}
                      className="rounded-lg bg-sky-600/20 border border-sky-500/40 px-3 py-1 font-medium text-sky-200 hover:bg-sky-600/35 cursor-pointer"
                    >
                      + Add Entry
                    </button>
                  </div>
                </div>

                {draft.entries.length === 0 ? (
                  <p className="rounded-xl border border-slate-800 bg-slate-950/40 py-8 text-center text-slate-500">
                    No entries yet. Click "+ Add Entry" or import a SillyTavern .json lorebook.
                  </p>
                ) : (
                  draft.entries
                    .map((entry, idx) => ({ entry, idx }))
                    .filter(({ entry }) => {
                      const q = entryFilter.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        entry.comment.toLowerCase().includes(q) ||
                        entry.key.some((k) => k.toLowerCase().includes(q)) ||
                        entry.content.toLowerCase().includes(q)
                      );
                    })
                    .map(({ entry, idx }) => (
                    <div
                      key={`${entry.uid}-${idx}`}
                      className={`rounded-xl border p-4 space-y-3 ${
                        entry.disable
                          ? "border-slate-800/70 bg-slate-950/30 opacity-60"
                          : "border-slate-700 bg-slate-950/75"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={entry.comment}
                            onChange={(e) =>
                              updateEntry(idx, { comment: e.target.value })
                            }
                            placeholder="Entry Title"
                            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-white"
                          />
                          <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={entry.constant}
                              onChange={(e) =>
                                updateEntry(idx, { constant: e.target.checked })
                              }
                              className="accent-sky-500"
                            />
                            Constant
                          </label>
                          <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={entry.selective}
                              onChange={(e) =>
                                updateEntry(idx, { selective: e.target.checked })
                              }
                              className="accent-sky-500"
                            />
                            Selective
                          </label>
                            <label className="flex items-center gap-1 text-slate-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(entry.matchWholeWords)}
                              onChange={(e) =>
                                updateEntry(idx, { matchWholeWords: e.target.checked })
                              }
                              className="accent-sky-500"
                            />
                            Whole Words
                          </label>
                          <label className="flex items-center gap-1 text-slate-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={entry.disable}
                              onChange={(e) =>
                                updateEntry(idx, { disable: e.target.checked })
                              }
                              className="accent-rose-500"
                            />
                            Disabled
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={entry.position}
                            onChange={(e) =>
                              updateEntry(idx, {
                                position: Number(e.target.value) as LorebookPosition,
                              })
                            }
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-sky-200"
                          >
                            <option value={0}>Before Char</option>
                            <option value={1}>After Char</option>
                            <option value={4}>At Depth</option>
                          </select>
                          {entry.position === 4 && (
                            <input
                              type="number"
                              min={0}
                              max={20}
                              value={entry.depth ?? 4}
                              onChange={(e) =>
                                updateEntry(idx, { depth: Number(e.target.value) })
                              }
                              title="Depth from end of history"
                              className="w-12 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                            />
                          )}
                          <input
                            type="number"
                            min={0}
                            max={30}
                            value={entry.sticky ?? 0}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              updateEntry(idx, { sticky: v > 0 ? v : undefined });
                            }}
                            title="Sticky turns (keep active for N turns after trigger)"
                            placeholder="Sticky"
                            className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-cyan-200"
                          />
                          <input
                            type="number"
                            min={0}
                            max={20}
                            value={entry.scanDepth ?? ""}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              updateEntry(idx, {
                                scanDepth: v > 0 ? v : undefined,
                              });
                            }}
                            title="Per-entry scan depth override (blank = book default)"
                            placeholder="Depth"
                            className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-200"
                          />
                          <input
                            type="number"
                            value={entry.order}
                            onChange={(e) =>
                              updateEntry(idx, { order: Number(e.target.value) })
                            }
                            title="Order"
                            className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
                          />
                          <button
                            onClick={() => removeEntry(idx)}
                            className="rounded bg-rose-950/70 px-2 py-1 text-rose-200 hover:bg-rose-900 cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      {!entry.constant && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Primary Keywords (comma-sep, supports /regex/i)
                            </label>
                            <input
                              type="text"
                              value={entry.key.join(", ")}
                              onChange={(e) =>
                                updateEntry(idx, {
                                  key: e.target.value
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="academy, student council, /dragon/i"
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          {entry.selective && (
                            <div className="flex gap-2">
                              <div className="flex-1">
                                <label className="block text-[11px] text-slate-400 mb-1">
                                  Secondary Keywords
                                </label>
                                <input
                                  type="text"
                                  value={entry.keysecondary.join(", ")}
                                  onChange={(e) =>
                                    updateEntry(idx, {
                                      keysecondary: e.target.value
                                        .split(",")
                                        .map((s) => s.trim())
                                        .filter(Boolean),
                                    })
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">
                                  Logic
                                </label>
                                <select
                                  value={entry.selectiveLogic}
                                  onChange={(e) =>
                                    updateEntry(idx, {
                                      selectiveLogic: Number(
                                        e.target.value
                                      ) as SelectiveLogic,
                                    })
                                  }
                                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
                                >
                                  <option value={0}>AND ANY</option>
                                  <option value={3}>AND ALL</option>
                                  <option value={2}>NOT ANY</option>
                                  <option value={1}>NOT ALL</option>
                                </select>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <textarea
                        rows={3}
                        value={entry.content}
                        onChange={(e) =>
                          updateEntry(idx, { content: e.target.value })
                        }
                        placeholder="Lore text injected when triggered..."
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2.5 font-mono text-slate-200 focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
