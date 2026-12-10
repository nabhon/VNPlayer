import { useEffect, useState } from "react";
import type {
  ContextSettings,
  PresetConfig,
  PromptBlock,
  PromptBlockRole,
  ProviderConfig,
  ProviderKind,
} from "@vnplayer/shared";

export interface PresetEditorProps {
  open: boolean;
  onClose: () => void;
}

type EditorTab = "connection" | "sampler" | "prompts";

const DEFAULT_CONTEXT: ContextSettings = {
  maxContextTokens: 8192,
  maxHistoryMessages: 24,
  autoSummarize: true,
  summarizeThreshold: 12,
  keepRecentMessages: 6,
  enableMemoryRecall: true,
  maxRecalledMemories: 3,
};

const TEMPLATE_HINTS = [
  "{{char}}",
  "{{user}}",
  "{{userPersona}}",
  "{{day}}",
  "{{weekday}}",
  "{{time}}",
  "{{period}}",
  "{{locationName}}",
  "{{availableLocations}}",
  "{{nearbyNpcs}}",
  "{{mood}}",
  "{{trust}}",
  "{{faction}}",
  "{{operatorClass}}",
  "{{branch}}",
  "{{race}}",
  "{{infectionStatus}}",
  "{{gender}}",
  "{{baseLabels}}",
  "{{memorySummary}}",
  "{{recalledMemory}}",
];

export function PresetEditor({ open, onClose }: PresetEditorProps) {
  const [tab, setTab] = useState<EditorTab>("connection");
  const [provider, setProvider] = useState<ProviderConfig>({
    kind: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemini-2.5-flash",
    apiKey: "",
  });
  const [showKey, setShowKey] = useState(false);

  const [presets, setPresets] = useState<PresetConfig[]>([]);
  const [activePresetId, setActivePresetId] = useState("default_vn");
  const [draft, setDraft] = useState<PresetConfig | null>(null);

  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    async function load() {
      try {
        const [provRes, presRes] = await Promise.all([
          fetch("/api/provider"),
          fetch("/api/presets"),
        ]);
        if (provRes.ok) {
          const pData = (await provRes.json()) as { provider: ProviderConfig };
          setProvider(pData.provider);
        }
        if (presRes.ok) {
          const prData = (await presRes.json()) as {
            presets: PresetConfig[];
            activePresetId: string;
          };
          setPresets(prData.presets);
          setActivePresetId(prData.activePresetId);
          const current =
            prData.presets.find((p) => p.id === prData.activePresetId) ??
            prData.presets[0] ??
            null;
          if (current) {
            setDraft({
              ...current,
              context: { ...DEFAULT_CONTEXT, ...(current.context ?? {}) },
            });
          }
        }
      } catch {
        setStatusMsg({ ok: false, text: "Failed to load provider/presets." });
      }
    }
    load();
  }, [open]);

  if (!open) return null;

  async function saveProvider() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/provider", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider),
      });
      if (!res.ok) throw new Error("Failed to save provider settings");
      const data = (await res.json()) as { provider: ProviderConfig };
      setProvider(data.provider);
      setStatusMsg({ ok: true, text: `Provider saved (${data.provider.kind}).` });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setBusy(true);
    setStatusMsg(null);
    try {
      await fetch("/api/provider", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider),
      });
      const res = await fetch("/api/provider/test", { method: "POST" });
      const data = (await res.json()) as { ok: boolean; message: string };
      setStatusMsg({ ok: data.ok, text: data.message });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Test failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function selectPreset(presetId: string) {
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(presetId);
    setDraft({
      ...found,
      context: { ...DEFAULT_CONTEXT, ...(found.context ?? {}) },
    });
    await fetch("/api/presets/active", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId }),
    });
    setStatusMsg({ ok: true, text: `Active preset: ${found.name}` });
  }

  async function saveDraftPreset() {
    if (!draft) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/presets/${encodeURIComponent(draft.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!res.ok) throw new Error("Failed to save preset");
      const { preset } = (await res.json()) as { preset: PresetConfig };
      setPresets((prev) =>
        prev.some((p) => p.id === preset.id)
          ? prev.map((p) => (p.id === preset.id ? preset : p))
          : [...prev, preset]
      );
      setStatusMsg({ ok: true, text: `Saved preset "${preset.name}".` });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function duplicatePreset() {
    if (!draft) return;
    const suffix = String(Date.now()).slice(-4);
    const copy: PresetConfig = {
      ...draft,
      id: `${draft.id}_${suffix}`,
      name: `${draft.name} (Copy)`,
    };
    const res = await fetch("/api/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(copy),
    });
    if (!res.ok) return;
    const { preset } = (await res.json()) as { preset: PresetConfig };
    setPresets((prev) => [...prev, preset]);
    setActivePresetId(preset.id);
    setDraft(preset);
    await fetch("/api/presets/active", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: preset.id }),
    });
    setStatusMsg({ ok: true, text: `Created preset "${preset.name}".` });
  }

  async function deleteCurrentPreset() {
    if (!draft || draft.id === "default_vn") return;
    const res = await fetch(`/api/presets/${encodeURIComponent(draft.id)}`, {
      method: "DELETE",
    });
    if (!res.ok) return;
    const remaining = presets.filter((p) => p.id !== draft.id);
    setPresets(remaining);
    const next = remaining.find((p) => p.id === "default_vn") ?? remaining[0];
    if (next) {
      setActivePresetId(next.id);
      setDraft({ ...next, context: { ...DEFAULT_CONTEXT, ...(next.context ?? {}) } });
    }
    setStatusMsg({ ok: true, text: `Deleted preset "${draft.name}".` });
  }

  function exportPreset() {
    if (!draft) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${draft.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importPreset(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as PresetConfig;
        if (!parsed.id || !parsed.name || !Array.isArray(parsed.blocks)) {
          throw new Error("Invalid preset JSON format");
        }
        const res = await fetch("/api/presets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed),
        });
        if (!res.ok) throw new Error("Server rejected preset");
        const { preset } = (await res.json()) as { preset: PresetConfig };
        setPresets((prev) =>
          prev.some((p) => p.id === preset.id)
            ? prev.map((p) => (p.id === preset.id ? preset : p))
            : [...prev, preset]
        );
        setActivePresetId(preset.id);
        setDraft({
          ...preset,
          context: { ...DEFAULT_CONTEXT, ...(preset.context ?? {}) },
        });
        setStatusMsg({ ok: true, text: `Imported preset "${preset.name}".` });
      } catch (err) {
        setStatusMsg({
          ok: false,
          text: err instanceof Error ? err.message : "Import failed",
        });
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function updateBlock(index: number, patch: Partial<PromptBlock>) {
    if (!draft) return;
    const next = [...draft.blocks];
    next[index] = { ...next[index]!, ...patch };
    setDraft({ ...draft, blocks: next });
  }

  function moveBlock(index: number, delta: -1 | 1) {
    if (!draft) return;
    const target = index + delta;
    if (target < 0 || target >= draft.blocks.length) return;
    const next = [...draft.blocks];
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    setDraft({ ...draft, blocks: next });
  }

  function addCustomBlock() {
    if (!draft) return;
    const block: PromptBlock = {
      id: `custom_${Date.now()}`,
      name: "Custom Instruction",
      role: "system",
      enabled: true,
      content: "",
    };
    setDraft({ ...draft, blocks: [...draft.blocks, block] });
  }

  function removeBlock(index: number) {
    if (!draft) return;
    const block = draft.blocks[index];
    if (block?.role === "history") return; // keep history marker
    setDraft({
      ...draft,
      blocks: draft.blocks.filter((_, i) => i !== index),
    });
  }

  const ctx = draft?.context ?? DEFAULT_CONTEXT;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              AI Connection & SillyTavern-Style Preset Editor
            </h2>
            <p className="text-xs text-slate-400">
              Configure OpenRouter / custom APIs, samplers, context budget, and ordered prompt blocks.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-slate-800 px-6 pt-3 text-xs font-medium">
          {(
            [
              ["connection", "1. Connection"],
              ["sampler", "2. Sampler & Context"],
              ["prompts", "3. Prompt Manager"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-t-lg px-4 py-2 transition cursor-pointer ${
                tab === id
                  ? "bg-slate-800 text-indigo-300 border-t border-x border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Status Banner */}
        {statusMsg && (
          <div
            className={`mx-6 mt-3 rounded-lg border px-3.5 py-2 text-xs ${
              statusMsg.ok
                ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-200"
                : "border-rose-500/40 bg-rose-950/50 text-rose-200"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
          {tab === "connection" && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-400 mb-1.5">
                  Provider Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["openrouter", "OpenRouter"],
                      ["custom", "Custom OpenAI-Compatible"],
                    ] as Array<[ProviderKind, string]>
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() =>
                        setProvider((prev) => ({
                          ...prev,
                          kind,
                          baseUrl:
                            kind === "openrouter"
                              ? "https://openrouter.ai/api/v1"
                              : prev.baseUrl,
                        }))
                      }
                      className={`rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                        provider.kind === kind
                          ? "border-cyan-400 bg-cyan-600/20 text-white"
                          : "border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {provider.kind === "openrouter" && !provider.apiKey?.trim() && (
                <div className="border border-amber-400/45 bg-amber-950/35 px-3.5 py-2 text-xs text-amber-200">
                  Enter an OpenRouter API key (or set <code>OPENROUTER_API_KEY</code> in the environment) to enable AI responses.
                </div>
              )}

              <>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      API Base URL
                    </label>
                    <input
                      type="text"
                      value={provider.baseUrl}
                      onChange={(e) =>
                        setProvider({ ...provider, baseUrl: e.target.value })
                      }
                      placeholder="https://openrouter.ai/api/v1"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Model ID
                    </label>
                    <input
                      type="text"
                      value={provider.model}
                      onChange={(e) =>
                        setProvider({ ...provider, model: e.target.value })
                      }
                      placeholder="google/gemini-2.5-flash"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      API Key (or set OPENROUTER_API_KEY in .env)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type={showKey ? "text" : "password"}
                        value={provider.apiKey ?? ""}
                        onChange={(e) =>
                          setProvider({ ...provider, apiKey: e.target.value })
                        }
                        placeholder="sk-or-v1-..."
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-300 cursor-pointer"
                      >
                        {showKey ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>
                </>

              <div className="flex gap-2 pt-2">
                <button
                  disabled={busy}
                  onClick={saveProvider}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                >
                  Save Connection
                </button>
                <button
                  disabled={busy}
                  onClick={testConnection}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  Test Connection
                </button>
              </div>
            </div>
          )}

          {tab === "sampler" && draft && (
            <div className="space-y-6">
              {/* Control Mode & Max Beats */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    AI Control Mode
                  </label>
                  <select
                    value={draft.controlMode}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        controlMode: e.target.value as PresetConfig["controlMode"],
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="tags">Tags (&lt;beat&gt; — Best for RP)</option>
                    <option value="tools">Function Calling (deliver_vn_turn)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Max Beats Per Turn (1–3)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={draft.maxBeats}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        maxBeats: Math.max(1, Math.min(3, Number(e.target.value) || 3)),
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>

              {/* Sampler Sliders */}
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Sampler Settings
                </h3>
                {(
                  [
                    ["temperature", "Temperature", 0, 2, 0.05],
                    ["top_p", "Top P", 0, 1, 0.05],
                    ["min_p", "Min P", 0, 1, 0.01],
                    ["frequency_penalty", "Frequency Penalty", -2, 2, 0.05],
                    ["presence_penalty", "Presence Penalty", -2, 2, 0.05],
                  ] as const
                ).map(([key, label, min, max, step]) => (
                  <div key={key} className="grid grid-cols-[150px_1fr_64px] items-center gap-3">
                    <span className="text-xs text-slate-300">{label}</span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={draft.sampler[key]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          sampler: {
                            ...draft.sampler,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                      className="accent-indigo-500"
                    />
                    <span className="text-right font-mono text-xs text-indigo-300">
                      {draft.sampler[key]}
                    </span>
                  </div>
                ))}

                <div className="grid grid-cols-[150px_1fr] items-center gap-3 pt-1">
                  <span className="text-xs text-slate-300">Max Tokens</span>
                  <input
                    type="number"
                    min={64}
                    max={4096}
                    step={64}
                    value={draft.sampler.max_tokens}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        sampler: {
                          ...draft.sampler,
                          max_tokens: Number(e.target.value) || 512,
                        },
                      })
                    }
                    className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-mono text-white"
                  />
                </div>
              </div>

              {/* Context & Auto-Summarize Settings */}
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Context Budget & Auto-Summarize
                </h3>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Max Context Tokens
                    </label>
                    <input
                      type="number"
                      min={1024}
                      max={128000}
                      step={512}
                      value={ctx.maxContextTokens}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          context: {
                            ...ctx,
                            maxContextTokens: Number(e.target.value) || 8192,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Max History Messages
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={ctx.maxHistoryMessages}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          context: {
                            ...ctx,
                            maxHistoryMessages: Number(e.target.value) || 24,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-white"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-200 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ctx.autoSummarize}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        context: { ...ctx, autoSummarize: e.target.checked },
                      })
                    }
                    className="accent-indigo-500"
                  />
                  Auto-summarize older messages into Timeline Memory
                </label>

                {ctx.autoSummarize && (
                  <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                    <div>
                      <label className="block text-slate-400 mb-1">
                        Trigger Threshold (msgs)
                      </label>
                      <input
                        type="number"
                        min={6}
                        max={100}
                        value={ctx.summarizeThreshold}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            context: {
                              ...ctx,
                              summarizeThreshold: Number(e.target.value) || 12,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">
                        Keep Recent Verbatim
                      </label>
                      <input
                        type="number"
                        min={2}
                        max={50}
                        value={ctx.keepRecentMessages}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            context: {
                              ...ctx,
                              keepRecentMessages: Number(e.target.value) || 6,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-white"
                      />
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-slate-200 pt-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ctx.enableMemoryRecall !== false}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        context: { ...ctx, enableMemoryRecall: e.target.checked },
                      })
                    }
                    className="accent-indigo-500"
                  />
                  Enable lightweight FTS5 keyword memory recall ({"{{recalledMemory}}"})
                </label>

                {ctx.enableMemoryRecall !== false && (
                  <div className="flex items-center gap-3 text-xs pt-1">
                    <span className="text-slate-400">Max recalled entries:</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={ctx.maxRecalledMemories ?? 3}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          context: {
                            ...ctx,
                            maxRecalledMemories: Math.max(
                              1,
                              Math.min(8, Number(e.target.value) || 3)
                            ),
                          },
                        })
                      }
                      className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-white"
                    />
                  </div>
                )}
              </div>

              <button
                disabled={busy}
                onClick={saveDraftPreset}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 cursor-pointer"
              >
                Save Preset Settings
              </button>
            </div>
          )}

          {tab === "prompts" && draft && (
            <div className="space-y-4">
              {/* Preset Selector & Toolbar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <select
                  value={activePresetId}
                  onChange={(e) => selectPreset(e.target.value)}
                  className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id})
                    </option>
                  ))}
                </select>
                <button
                  onClick={saveDraftPreset}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 cursor-pointer"
                >
                  Save
                </button>
                <button
                  onClick={duplicatePreset}
                  className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Duplicate
                </button>
                <button
                  onClick={exportPreset}
                  className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Export
                </button>
                <label className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer">
                  Import
                  <input
                    type="file"
                    accept=".json"
                    onChange={importPreset}
                    className="hidden"
                  />
                </label>
                {draft.id !== "default_vn" && (
                  <button
                    onClick={deleteCurrentPreset}
                    className="rounded-lg bg-rose-900/60 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-800 cursor-pointer"
                  >
                    Delete
                  </button>
                )}
              </div>

              {/* Preset Display Name */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Preset Name
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                />
              </div>

              {/* Template Variable Chips */}
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATE_HINTS.map((v) => (
                  <span
                    key={v}
                    className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300"
                  >
                    {v}
                  </span>
                ))}
              </div>

              {/* Ordered Prompt Blocks */}
              <div className="space-y-3">
                {draft.blocks.map((block, idx) => (
                  <div
                    key={block.id}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      block.enabled
                        ? "border-slate-700 bg-slate-950/75"
                        : "border-slate-800/70 bg-slate-950/30 opacity-60"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={block.enabled}
                          onChange={(e) =>
                            updateBlock(idx, { enabled: e.target.checked })
                          }
                          className="accent-indigo-500"
                        />
                        <input
                          type="text"
                          value={block.name}
                          onChange={(e) =>
                            updateBlock(idx, { name: e.target.value })
                          }
                          className="rounded bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white border border-slate-800"
                        />
                        {block.role !== "history" ? (
                          <select
                            value={block.role}
                            onChange={(e) =>
                              updateBlock(idx, {
                                role: e.target.value as PromptBlockRole,
                              })
                            }
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-indigo-300"
                          >
                            <option value="system">system</option>
                            <option value="user">user</option>
                            <option value="assistant">assistant</option>
                          </select>
                        ) : (
                          <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[11px] font-mono text-indigo-200">
                            chat_history marker
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-xs">
                        <button
                          onClick={() => moveBlock(idx, -1)}
                          disabled={idx === 0}
                          className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                        >
                          ↑
                        </button>
                        <button
                          onClick={() => moveBlock(idx, 1)}
                          disabled={idx === draft.blocks.length - 1}
                          className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                        >
                          ↓
                        </button>
                        {block.role !== "history" && (
                          <button
                            onClick={() => removeBlock(idx)}
                            className="rounded bg-rose-950/70 px-2 py-0.5 text-rose-300 hover:bg-rose-900 cursor-pointer"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>

                    {block.role !== "history" && (
                      <textarea
                        rows={3}
                        value={block.content}
                        onChange={(e) =>
                          updateBlock(idx, { content: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-800 bg-slate-900/90 p-2.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                      />
                    )}
                  </div>
                ))}
              </div>

              <button
                onClick={addCustomBlock}
                className="w-full rounded-xl border border-dashed border-slate-700 py-2.5 text-xs font-medium text-slate-300 hover:border-indigo-400 hover:text-indigo-200 cursor-pointer"
              >
                + Add Custom Prompt Block
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
