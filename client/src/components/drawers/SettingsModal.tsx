import { useEffect, useState } from "react";
import type {
  GroupChatMode,
  GroupChatSettings,
  ResponseLanguage,
  WorldRoamingMode,
} from "@vnplayer/shared";
import { PersonaEditor } from "./PersonaEditor.tsx";
import { AutonomySettings } from "./AutonomySettings.tsx";

const LANGUAGE_OPTIONS: Array<{
  lang: ResponseLanguage;
  label: string;
  desc: string;
}> = [
  {
    lang: "en",
    label: "English (Default)",
    desc: "Operators respond in natural English Arknights cutscene style.",
  },
  {
    lang: "th",
    label: "ภาษาไทย — Thai (Localized)",
    desc: "Operators speak & narrate in natural, localized Thai matching their personality.",
  },
];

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
  const [responseLanguage, setResponseLanguage] = useState<ResponseLanguage>("en");
  const [languageSaved, setLanguageSaved] = useState(false);

  useEffect(() => {
    if (!open) return;
    setGroupSaved(false);
    setRoamingSaved(false);
    setLanguageSaved(false);
    async function load() {
      const [groupRes, roamRes, langRes] = await Promise.all([
        fetch("/api/group-settings"),
        fetch("/api/roaming-mode"),
        fetch("/api/language"),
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
      if (langRes.ok) {
        const data = (await langRes.json()) as {
          responseLanguage: ResponseLanguage;
        };
        setResponseLanguage(data.responseLanguage);
      }
    }
    load();
  }, [open]);

  if (!open) return null;

  async function updateLanguage(nextLang: ResponseLanguage) {
    setResponseLanguage(nextLang);
    setLanguageSaved(false);
    const res = await fetch("/api/language", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ responseLanguage: nextLang }),
    });
    if (res.ok) {
      const data = (await res.json()) as { responseLanguage: ResponseLanguage };
      setResponseLanguage(data.responseLanguage);
      setLanguageSaved(true);
    }
  }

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden border border-white/15 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="ak-stripes flex items-center justify-between gap-2 border-b border-white/12 bg-black/40 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex items-stretch gap-3">
            <div className="w-1 bg-cyan-400" />
            <div>
              <div className="font-mono text-[10px] tracking-[0.22em] text-cyan-400 uppercase">
                PRTS // SYSTEM TERMINAL
              </div>
              <h2 className="text-base font-bold tracking-wide text-white uppercase">
                Rhodes Island Configuration
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="border border-white/20 bg-white/5 px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-neutral-300 transition hover:border-white/50 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            CLOSE
          </button>
        </div>

        {/* Body */}
        <div className="ak-scroll flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6">
          {/* Quick Module Launchers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPresets();
              }}
              className="group flex flex-col items-start border border-white/12 border-l-2 border-l-cyan-400 bg-[#151921] p-4 text-left transition hover:border-cyan-400/60 hover:bg-[#1a202b] cursor-pointer"
            >
              <span className="font-mono text-[10px] tracking-[0.18em] text-cyan-400 uppercase">
                01 // NEURAL LINK
              </span>
              <span className="mt-1 text-sm font-semibold text-white group-hover:text-cyan-200">
                PRTS AI & Prompt Config
              </span>
              <span className="mt-1 text-xs text-neutral-400">
                API endpoint, samplers, context budget, and Arknights system prompt.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEditors();
              }}
              className="group flex flex-col items-start border border-white/12 border-l-2 border-l-amber-400 bg-[#151921] p-4 text-left transition hover:border-amber-400/60 hover:bg-[#1a202b] cursor-pointer"
            >
              <span className="font-mono text-[10px] tracking-[0.18em] text-amber-400 uppercase">
                02 // PERSONNEL & SECTORS
              </span>
              <span className="mt-1 text-sm font-semibold text-white group-hover:text-amber-200">
                Operators & Locations
              </span>
              <span className="mt-1 text-xs text-neutral-400">
                Manage Operator files, sprites, schedules, and Rhodes Island sectors.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSaves();
              }}
              className="group flex flex-col items-start border border-white/12 border-l-2 border-l-sky-400 bg-[#151921] p-4 text-left transition hover:border-sky-400/60 hover:bg-[#1a202b] cursor-pointer"
            >
              <span className="font-mono text-[10px] tracking-[0.18em] text-sky-400 uppercase">
                03 // TIMELINE ARCHIVE
              </span>
              <span className="mt-1 text-sm font-semibold text-white group-hover:text-sky-200">
                Save / Load Records
              </span>
              <span className="mt-1 text-xs text-neutral-400">
                Switch operations, initialize new timelines, or clear SQLite slots.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPacks();
              }}
              className="group flex flex-col items-start border border-white/12 border-l-2 border-l-neutral-400 bg-[#151921] p-4 text-left transition hover:border-white/40 hover:bg-[#1a202b] cursor-pointer"
            >
              <span className="font-mono text-[10px] tracking-[0.18em] text-neutral-400 uppercase">
                04 // DATA PACKAGES
              </span>
              <span className="mt-1 text-sm font-semibold text-white">
                World Packs (.zip)
              </span>
              <span className="mt-1 text-xs text-neutral-400">
                Export or import bundled Operator assets, sectors, and lorebooks.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenLorebooks();
              }}
              className="group sm:col-span-2 flex flex-col items-start border border-white/12 border-l-2 border-l-rose-400 bg-[#151921] p-4 text-left transition hover:border-rose-400/60 hover:bg-[#1a202b] cursor-pointer"
            >
              <span className="font-mono text-[10px] tracking-[0.18em] text-rose-400 uppercase">
                05 // TERRA INTELLIGENCE
              </span>
              <span className="mt-1 text-sm font-semibold text-white group-hover:text-rose-200">
                Lorebooks (Terra World Info)
              </span>
              <span className="mt-1 text-xs text-neutral-400">
                Configure keyword, regex, and recursive lore triggers for factions, Oripathy, and Terra events.
              </span>
            </button>
          </div>

          <div className="h-px bg-white/10" />

          {/* Output Language */}
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-mono text-xs font-bold tracking-wider text-white uppercase">
                  Comms Output Language
                </h3>
                <p className="mt-0.5 text-neutral-400">
                  Choose whether Operators reply in English or natural localized Thai (system tags stay English).
                </p>
              </div>
              {languageSaved && (
                <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                  SAVED
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.lang}
                  type="button"
                  onClick={() => updateLanguage(opt.lang)}
                  className={`flex flex-col items-start border p-3 text-left transition cursor-pointer ${
                    responseLanguage === opt.lang
                      ? "border-cyan-400 bg-cyan-500/10 text-white"
                      : "border-white/10 bg-[#151921] text-neutral-300 hover:border-white/25"
                  }`}
                >
                  <span className="font-semibold">{opt.label}</span>
                  <span className="mt-1 text-[11px] text-neutral-400 leading-snug">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="h-px bg-white/10" />

          <label className="flex items-center justify-between gap-4 border border-white/15 bg-black/30 p-4 text-sm text-white">
            Reduce motion
            <input type="checkbox" defaultChecked={document.documentElement.dataset.motion === "reduced"}
              onChange={(e) => {
                const value = e.target.checked ? "reduced" : "auto";
                document.documentElement.dataset.motion = value;
                localStorage.setItem("vn.motion", value);
              }} />
          </label>
          <label className="flex items-center justify-between gap-4 border border-white/15 bg-black/30 p-4 text-sm text-white">
            Pause at punctuation
            <input type="checkbox" defaultChecked={localStorage.getItem("vn.punctuation") !== "off"}
              onChange={(e) => localStorage.setItem("vn.punctuation", e.target.checked ? "on" : "off")} />
          </label>
          <AutonomySettings onChange={onRoamingModeChanged} />
          {/* NPC Roaming Mode */}
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-mono text-xs font-bold tracking-wider text-white uppercase">
                  Operator Movement Protocol
                </h3>
                <p className="mt-0.5 text-neutral-400">
                  Control whether Operators follow fixed shift schedules or roam sectors randomly.
                </p>
              </div>
              {roamingSaved && (
                <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                  SAVED
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ROAMING_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => updateRoamingMode(opt.mode)}
                  className={`flex flex-col items-start border p-3 text-left transition cursor-pointer ${
                    roamingMode === opt.mode
                      ? "border-amber-400 bg-amber-500/10 text-white"
                      : "border-white/10 bg-[#151921] text-neutral-300 hover:border-white/25"
                  }`}
                >
                  <span className="font-semibold">{opt.label}</span>
                  <span className="mt-1 text-[11px] text-neutral-400 leading-snug">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="h-px bg-white/10" />

          {/* Group Conversation Pacing */}
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-mono text-xs font-bold tracking-wider text-white uppercase">
                  Multi-Operator Comms Pacing
                </h3>
                <p className="mt-0.5 text-neutral-400">
                  Controls how Operators take turns speaking during group conversations.
                </p>
              </div>
              {groupSaved && (
                <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                  SAVED
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {GROUP_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => updateGroupSettings({ mode: opt.mode })}
                  className={`flex flex-col items-start border p-3 text-left transition cursor-pointer ${
                    groupSettings.mode === opt.mode
                      ? "border-cyan-400 bg-cyan-500/10 text-white"
                      : "border-white/10 bg-[#151921] text-neutral-300 hover:border-white/25"
                  }`}
                >
                  <span className="font-semibold">{opt.label}</span>
                  <span className="mt-1 text-[11px] text-neutral-400 leading-snug">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>

            {groupSettings.mode !== "manual" && (
              <div className="flex items-center gap-3 pt-1">
                <span className="text-neutral-300">
                  Max Operator follow-ups per turn:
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
                  className="w-36 accent-cyan-400"
                />
                <span className="font-mono font-semibold text-cyan-300">
                  {groupSettings.maxFollowUps}
                </span>
              </div>
            )}
          </div>

          <div className="h-px bg-white/10" />

          {/* Inline Doctor / User Persona Editor */}
          <PersonaEditor />
        </div>
      </div>
    </div>
  );
}
