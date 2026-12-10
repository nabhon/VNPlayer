import { PersonaEditor } from "./PersonaEditor.tsx";

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenPresets: () => void;
  onOpenEditors: () => void;
  onOpenSaves: () => void;
}

export function SettingsModal({
  open,
  onClose,
  onOpenPresets,
  onOpenEditors,
  onOpenSaves,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Settings</h2>
            <p className="text-xs text-slate-400">
              Manage your persona, AI providers & prompt presets, characters, locations, and saves.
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
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Quick Tool Launchers */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
          </div>

          <hr className="border-slate-800" />

          {/* Inline User Persona Editor */}
          <PersonaEditor />
        </div>
      </div>
    </div>
  );
}
