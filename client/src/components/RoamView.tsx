import { useEffect, useState } from "react";
import type { PresentNpc, RoamSceneState } from "@vnplayer/shared";
import { EncounterPanel, type ListenHandler } from "./EncounterPanel.tsx";
import { Calendar } from "./Calendar.tsx";
import { LandshipMapModal } from "./LandshipMapModal.tsx";
import { Roam3DStage } from "./Roam3DStage.tsx";

export interface RoamViewProps {
  onChange: () => void;
  dnd: boolean;
  onListen: ListenHandler;
  scene: RoamSceneState;
  busy?: boolean;
  pausedGroupParticipants?: readonly PresentNpc[];
  onResumeGroup?: () => void;
  onDismissPausedGroup?: () => void;
  onMove: (targetLocationId: string) => void;
  onSelectNpc: (npc: PresentNpc) => void;
}

export function RoamView({
  dnd, onListen, onChange,
  scene,
  busy = false,
  pausedGroupParticipants = [],
  onResumeGroup,
  onDismissPausedGroup,
  onMove,
  onSelectNpc,
}: RoamViewProps) {
  const [navOpen, setNavOpen] = useState(false);

  // Close navigation list when entering a new location
  useEffect(() => {
    setNavOpen(false);
  }, [scene.location.id]);

  // Close navigation list on Escape
  useEffect(() => {
    if (!navOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setNavOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpen]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#0a0c10]">
      <Roam3DStage scene={scene} onSelectNpc={onSelectNpc} />

      {/* Empty Area Notice (centered in visible viewport) */}
      {scene.presentNpcs.length === 0 && (
        <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center px-6">
          <div className="border border-white/15 border-l-2 border-l-cyan-400 bg-black/75 px-5 py-3 text-center font-mono text-xs tracking-wider text-neutral-300 uppercase backdrop-blur-md">
            NO OPERATORS DETECTED IN THIS SECTOR // WAIT OR RELOCATE
          </div>
        </div>
      )}

      {/* Paused Group Conversation Resume Pill */}
      {!navOpen && pausedGroupParticipants.length >= 2 && onResumeGroup && (
        <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-6 left-3 sm:left-5 z-40 flex items-center border border-cyan-400/60 bg-[#0b1018]/92 shadow-[0_10px_30px_rgba(0,0,0,0.75)] backdrop-blur-md">
          <button
            type="button"
            disabled={busy}
            onClick={onResumeGroup}
            title="Return to paused group conversation"
            className="flex items-center gap-2 px-3.5 py-2 font-mono text-[10px] sm:text-[11px] font-bold tracking-[0.14em] text-cyan-200 uppercase transition hover:bg-cyan-500/20 hover:text-white cursor-pointer disabled:opacity-45"
          >
            <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="truncate max-w-[210px] sm:max-w-[300px]">
              RESUME GROUP · {pausedGroupParticipants.map((p) => p.name).join(" & ")}
            </span>
          </button>
          {onDismissPausedGroup && (
            <button
              type="button"
              disabled={busy}
              onClick={onDismissPausedGroup}
              title="Dismiss paused group conversation"
              aria-label="Dismiss paused group conversation"
              className="border-l border-white/15 px-2.5 py-2 font-mono text-[11px] text-neutral-400 transition hover:bg-white/10 hover:text-white cursor-pointer disabled:opacity-45"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {/* Multi-Deck Rhodes Island Landship Tactical Map Modal */}
      {!navOpen && !busy && <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] sm:bottom-24 right-4 sm:right-6 z-30">
        <Calendar key={scene.saveId} thai={scene.responseLanguage === "th"} reminder={scene.reminder}
          iconOnly onMove={onMove} onChange={onChange} />
      </div>}
      {!navOpen && !dnd && <EncounterPanel key={scene.saveId + ":" + scene.location.id}
        scene={scene} disabled={busy} onListen={onListen} />}
      <LandshipMapModal
        open={navOpen}
        scene={scene}
        busy={busy}
        onMove={onMove}
        onClose={() => setNavOpen(false)}
      />

      {/* Floating Bottom-Right Map Navigation Toggle Button */}
      <button
        type="button"
        disabled={busy}
        onClick={() => setNavOpen((v) => !v)}
        title={navOpen ? "Close Landship Map" : "Open Landship Map"}
        aria-label={navOpen ? "Close Landship Map" : "Open Landship Map"}
        className={`fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-6 right-4 sm:right-6 z-40 flex h-14 w-14 sm:h-15 sm:w-15 flex-col items-center justify-center rounded-full border-2 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)] transition cursor-pointer disabled:opacity-50 ${
          navOpen
            ? "border-cyan-400 bg-cyan-950/90 text-cyan-200"
            : "border-white/30 bg-black/80 text-white hover:border-cyan-400 hover:bg-black/95 hover:text-cyan-200"
        }`}
      >
        {navOpen ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
            className="h-5 w-5"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        ) : (
          <>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="square"
              strokeLinejoin="miter"
              className="h-5 w-5"
            >
              <polygon points="3 11 22 2 13 21 11 13 3 11" />
            </svg>
            <span className="mt-0.5 font-mono text-[8px] font-bold tracking-[0.16em] uppercase">
              MAP
            </span>
          </>
        )}
      </button>
    </div>
  );
}
