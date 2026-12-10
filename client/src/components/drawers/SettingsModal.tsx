import { useEffect, useState } from "react";
import type {
  GroupChatMode,
  GroupChatSettings,
  WorldRoamingMode,
} from "@vnplayer/shared";
import { PersonaEditor } from "./PersonaEditor.tsx";

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenPresets: () => void;
  onOpenEditors: () => void;
  onOpenSaves: () => void;
  onOpenPacks: () => void;
  onOpenLorebooks: () => void;
  onRoamingModeChanged?: () => void;
}

const ROAMING_MODE_OPTIONS: Array<{
  mode: WorldRoamingMode;
  label: string;
  desc: string;
}> = [
  {
    mode: "routine",
    label: "Routine + Random Fallback",
    desc: "Follows each character's schedule; characters with no routine (or \"random\") roam freely.",
  },
  {
    mode: "random",
    label: "Full Random Roaming",
    desc: "Scatters every character randomly across locations each hour (or whenever you Shuffle).",
  },
];

const GROUP_MODE_OPTIONS: Array<{
  mode: GroupChatMode;
  label: string;
  desc: string;
}> = [
  {
    mode: "natural",
    label: "Natural (Recommended)",
    desc: "AI decides when another NPC jumps in or hands the floor back to you.",
  },
  {
    mode: "lively",
    label: "Lively",
    desc: "At least 1 other NPC chimes in, then AI decides whether to continue.",
  },
  {
    mode: "manual",
    label: "Manual",
    desc: "Always 1 reply; click 'Let NPC Reply' whenever you want banter.",
  },
];

export function SettingsModal({
  open,
  onClose,
  onOpenPresets,
  onOpenEditors,
  onOpenSaves,
  onOpenPacks,
  onOpenLorebooks,
  onRoamingModeChanged,
}: SettingsModalProps) {
  const [groupSettings, setGroupSettings] = useState<GroupChatSettings>({
    mode: "natural",
    maxFollowUps: 3,
  });
  const [groupSaved, setGroupSaved] = useState(false);
  const [roamingMode, setRoamingMode] = useState<WorldRoamingMode>("routine");
  const [roamingSaved, setRoamingSaved] = useState(false);

  useEffect(() => {
    if (!open) return;
    setGroupSaved(false);
    setRoamingSaved(false);
    async function load() {
      const [groupRes, roamRes] = await Promise.all([
        fetch("/api/group-settings"),
        fetch("/api/roaming-mode"),
      ]);
      if (groupRes.ok) {
        const data = (await groupRes.json()) as {
          groupSettings: GroupChatSettings;
        };
        setGroupSettings(data.groupSettings);
      }
      if (roamRes.ok) {
        const data = (await roamRes.json()) as {
          roamingMode: WorldRoamingMode;
        };
        setRoamingMode(data.roamingMode);
      }
    }
    load();
  }, [open]);

  if (!open) return null;

  async function updateRoamingMode(nextMode: WorldRoamingMode) {
    setRoamingMode(nextMode);
    setRoamingSaved(false);
    const res = await fetch("/api/roaming-mode", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roamingMode: nextMode }),
    });
    if (res.ok) {
      const data = (await res.json()) as { roamingMode: WorldRoamingMode };
      setRoamingMode(data.roamingMode);
      setRoamingSaved(true);
      onRoamingModeChanged?.();
    }
  }

  async function updateGroupSettings(patch: Partial<GroupChatSettings>) {
    const next = { ...groupSettings, ...patch };
    setGroupSettings(next);
    setGroupSaved(false);
    const res = await fetch("/api/group-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const data = (await res.json()) as { groupSettings: GroupChatSettings };
      setGroupSettings(data.groupSettings);
      setGroupSaved(true);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2.5 sm:p-4 backdrop-blur-sm">
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 sm:px-6 py-3.5 sm:py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Settings</h2>
            <p className="text-xs text-slate-400">
              Manage your persona, group conversation pacing, AI presets, characters, locations, and saves.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6">
          {/* Quick Tool Launchers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPresets();
              }}
              className="flex flex-col items-start rounded-xl border border-emerald-500/35 bg-emerald-950/30 p-4 text-left transition hover:border-emerald-400 hover:bg-emerald-950/50 cursor-pointer"
            >
              <span className="text-sm font-semibold text-emerald-200">
                AI & Prompt Presets
              </span>
              <span className="mt-1 text-xs text-slate-400">
                OpenRouter / API, samplers, context budget, SillyTavern prompt blocks.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEditors();
              }}
              className="flex flex-col items-start rounded-xl border border-violet-500/35 bg-violet-950/30 p-4 text-left transition hover:border-violet-400 hover:bg-violet-950/50 cursor-pointer"
            >
              <span className="text-sm font-semibold text-violet-200">
                Characters & Locations
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Add/edit characters, upload .webp sprites, routines, backgrounds & slots.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSaves();
              }}
              className="flex flex-col items-start rounded-xl border border-sky-500/35 bg-sky-950/30 p-4 text-left transition hover:border-sky-400 hover:bg-sky-950/50 cursor-pointer"
            >
              <span className="text-sm font-semibold text-sky-200">
                Save / Load Slots
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Switch playthroughs, create new timelines, or delete SQLite saves.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPacks();
              }}
              className="flex flex-col items-start rounded-xl border border-amber-500/35 bg-amber-950/30 p-4 text-left transition hover:border-amber-400 hover:bg-amber-950/50 cursor-pointer"
            >
              <span className="text-sm font-semibold text-amber-200">
                World Packs (.zip)
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Export or import full worlds (characters, .webp sprites, locations, presets & lorebooks).
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenLorebooks();
              }}
              className="sm:col-span-2 flex flex-col items-start rounded-xl border border-rose-500/35 bg-rose-950/25 p-4 text-left transition hover:border-rose-400 hover:bg-rose-950/45 cursor-pointer"
            >
              <span className="text-sm font-semibold text-rose-200">
                Lorebooks (SillyTavern World Info)
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Create or import/export SillyTavern .json lorebooks with keyword, regex, selective, and recursive triggers.
              </span>
            </button>
          </div>

          <hr className="border-slate-800" />

          {/* NPC Roaming Mode */}
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  NPC Roaming Mode
                </h3>
                <p className="text-slate-400">
                  Choose whether NPCs follow fixed time routines or wander to random locations.
                </p>
              </div>
              {roamingSaved && (
                <span className="text-emerald-300 font-medium">Saved</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ROAMING_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => updateRoamingMode(opt.mode)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition cursor-pointer ${
                    roamingMode === opt.mode
                      ? "border-amber-400 bg-amber-950/35 text-white"
                      : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <span className="font-semibold">{opt.label}</span>
                  <span className="mt-1 text-[11px] text-slate-400 leading-snug">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <hr className="border-slate-800" />

          {/* Group Conversation Pacing */}
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Group Conversation Pacing
                </h3>
                <p className="text-slate-400">
                  Controls how NPCs take turns talking to each other in group chats.
                </p>
              </div>
              {groupSaved && (
                <span className="text-emerald-300 font-medium">Saved</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {GROUP_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => updateGroupSettings({ mode: opt.mode })}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition cursor-pointer ${
                    groupSettings.mode === opt.mode
                      ? "border-sky-400 bg-sky-950/40 text-white"
                      : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <span className="font-semibold">{opt.label}</span>
                  <span className="mt-1 text-[11px] text-slate-400 leading-snug">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>

            {groupSettings.mode !== "manual" && (
              <div className="flex items-center gap-3 pt-1">
                <span className="text-slate-300">
                  Max NPC follow-ups per turn:
                </span>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={1}
                  value={groupSettings.maxFollowUps}
                  onChange={(e) =>
                    updateGroupSettings({
                      maxFollowUps: Number(e.target.value),
                    })
                  }
                  className="w-36 accent-sky-500"
                />
                <span className="font-mono font-semibold text-sky-300">
                  {groupSettings.maxFollowUps}
                </span>
              </div>
            )}
          </div>

          <hr className="border-slate-800" />

          {/* Inline User Persona Editor */}
          <PersonaEditor />
        </div>
      </div>
    </div>
  );
}
