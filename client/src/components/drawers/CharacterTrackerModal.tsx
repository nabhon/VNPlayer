import { useCallback, useEffect, useState } from "react";
import {
  getMoraleStatusLabel,
  getTrustTierLabel,
  MAX_OPERATOR_TRUST,
  type CharacterDirectoryEntry,
  type CharacterRelationshipState,
  type WorldClock,
  type WorldRoamingMode,
} from "@vnplayer/shared";
import { SpriteRenderer } from "../SpriteRenderer.tsx";

export interface CharacterTrackerModalProps {
  open: boolean;
  currentLocationId: string | null;
  onClose: () => void;
  onTalkCharacter: (ch: CharacterDirectoryEntry) => void;
  onCallCharacter: (
    ch: CharacterDirectoryEntry
  ) => Promise<{ answered: boolean; missedCallsTonight?: number; message?: string }>;
  onVisitCharacter: (
    ch: CharacterDirectoryEntry
  ) => Promise<{ answered: boolean; missedCallsTonight?: number; message?: string }>;
  onSceneChanged: () => void;
}

interface DirectoryResponse {
  clock: WorldClock;
  roamingMode: WorldRoamingMode;
  characters: CharacterDirectoryEntry[];
  restLocations?: Array<{ id: string; name: string }>;
}

export function CharacterTrackerModal({
  open,
  currentLocationId,
  onClose,
  onTalkCharacter,
  onCallCharacter,
  onVisitCharacter,
  onSceneChanged,
}: CharacterTrackerModalProps) {
  const [characters, setCharacters] = useState<CharacterDirectoryEntry[]>([]);
  const [relationships, setRelationships] = useState<CharacterRelationshipState[]>([]);
  const [restLocations, setRestLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [roamingMode, setRoamingMode] = useState<WorldRoamingMode>("routine");
  const [clock, setClock] = useState<WorldClock | null>(null);
  const [loading, setLoading] = useState(false);
  const [shuffling, setShuffling] = useState(false);
  const [callingId, setCallingId] = useState<string | null>(null);
  const [visitingId, setVisitingId] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, relRes] = await Promise.all([
        fetch("/api/world/characters"),
        fetch("/api/world/relationships"),
      ]);
      if (!res.ok) throw new Error("Failed to load character directory");
      const data = (await res.json()) as DirectoryResponse;
      setCharacters(data.characters);
      setRestLocations(data.restLocations ?? []);
      setRoamingMode(data.roamingMode);
      setClock(data.clock);
      if (relRes.ok) {
        const relData = (await relRes.json()) as {
          relationships?: CharacterRelationshipState[];
        };
        setRelationships(relData.relationships ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load characters");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCallNotice(null);
    loadDirectory();
  }, [open, loadDirectory]);

  if (!open) return null;

  async function handleToggleRoamingMode() {
    const nextMode: WorldRoamingMode =
      roamingMode === "random" ? "routine" : "random";
    setShuffling(true);
    try {
      const res = await fetch("/api/roaming-mode", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roamingMode: nextMode }),
      });
      if (!res.ok) throw new Error("Failed to update roaming mode");
      setRoamingMode(nextMode);
      await loadDirectory();
      onSceneChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch mode");
    } finally {
      setShuffling(false);
    }
  }

  async function handleShuffleLocations() {
    setShuffling(true);
    setError(null);
    try {
      const res = await fetch("/api/world/shuffle", { method: "POST" });
      if (!res.ok) throw new Error("Failed to shuffle locations");
      await loadDirectory();
      onSceneChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Shuffle failed");
    } finally {
      setShuffling(false);
    }
  }

  async function handleToggleRest(ch: CharacterDirectoryEntry) {
    setShuffling(true);
    setError(null);
    try {
      const res = await fetch("/api/world/rest-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: ch.characterId,
          locationId: ch.isResting ? null : restLocations[0]?.id,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Failed to update rest assignment");
      }
      await loadDirectory();
      onSceneChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rest update failed");
    } finally {
      setShuffling(false);
    }
  }

  async function handleCall(ch: CharacterDirectoryEntry) {
    setCallingId(ch.characterId);
    setError(null);
    setCallNotice(null);
    try {
      const outcome = await onCallCharacter(ch);
      if (outcome.answered) {
        onClose();
      } else {
        setCallNotice(
          outcome.message ??
            `NO ANSWER // ${ch.name} did not pick up (${outcome.missedCallsTonight ?? 1} missed tonight).`
        );
        await loadDirectory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Comms call failed");
    } finally {
      setCallingId(null);
    }
  }

  async function handleVisit(ch: CharacterDirectoryEntry) {
    setVisitingId(ch.characterId);
    setError(null);
    setCallNotice(null);
    try {
      const outcome = await onVisitCharacter(ch);
      if (outcome.answered) {
        onClose();
      } else {
        setCallNotice(
          outcome.message ??
            `NO ANSWER // ${ch.name} did not open the door (${outcome.missedCallsTonight ?? 1} missed tonight).`
        );
        await loadDirectory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Room visit failed");
    } finally {
      setVisitingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden border border-white/15 bg-[#101318] shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="ak-stripes flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-b border-white/12 bg-black/40 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex items-stretch gap-3">
            <div className="w-1 bg-cyan-400" />
            <div>
              <div className="font-mono text-[10px] tracking-[0.22em] text-cyan-400 uppercase">
                RHODES ISLAND // PERSONNEL ROSTER
              </div>
              <h2 className="text-base font-bold tracking-wide text-white uppercase">
                Operator Tracker
              </h2>
              <p className="font-mono text-[11px] text-neutral-400">
                LIVE SECTOR DEPLOYMENT &amp; STATUS
                {clock ? ` // DAY ${String(clock.day).padStart(2, "0")} (${clock.weekday.toUpperCase()}) ${clock.formattedTime}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 font-mono">
            <button
              type="button"
              disabled={shuffling}
              onClick={handleToggleRoamingMode}
              title="Switch between Routine schedule and Full Random Roaming"
              className={`border px-2.5 py-1.5 text-[11px] uppercase tracking-wider transition cursor-pointer disabled:opacity-50 ${
                roamingMode === "random"
                  ? "border-amber-400/70 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                  : "border-white/15 bg-white/5 text-neutral-300 hover:border-white/40 hover:text-white"
              }`}
            >
              {roamingMode === "random" ? "MODE: RANDOM" : "MODE: ROUTINE"}
            </button>

            <button
              type="button"
              disabled={shuffling}
              onClick={handleShuffleLocations}
              title="Re-roll locations for randomly roaming characters"
              className="border border-cyan-400/45 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] uppercase tracking-wider text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20 transition cursor-pointer disabled:opacity-50"
            >
              {shuffling ? "SYNCING..." : "SHUFFLE"}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="border border-white/20 bg-white/5 px-3 py-1.5 text-[11px] uppercase tracking-wider text-neutral-300 hover:border-white/50 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              CLOSE
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="ak-scroll flex-1 overflow-y-auto p-3.5 sm:p-6">
          {error && (
            <div className="mb-4 border border-rose-500/50 border-l-4 border-l-rose-500 bg-rose-950/40 px-4 py-2.5 font-mono text-xs text-rose-200">
              {error}
            </div>
          )}

          {callNotice && (
            <div className="mb-4 border border-amber-400/55 border-l-4 border-l-amber-400 bg-amber-950/35 px-4 py-2.5 font-mono text-xs text-amber-200">
              PRTS COMMS // {callNotice}
            </div>
          )}

          {loading && characters.length === 0 ? (
            <div className="py-12 text-center font-mono text-xs tracking-widest text-neutral-400 uppercase">
              PRTS // FETCHING OPERATOR ROSTER...
            </div>
          ) : characters.length === 0 ? (
            <div className="py-12 text-center font-mono text-xs text-neutral-400">
              NO OPERATORS REGISTERED. ADD OPERATORS IN SYSTEM TERMINAL → OPERATORS &amp; LOCATIONS.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {characters.map((ch) => {
                const isHere =
                  ch.currentLocationId !== null &&
                  ch.currentLocationId === currentLocationId;
                const trustPct = Math.max(
                  0,
                  Math.min(100, (ch.trust / MAX_OPERATOR_TRUST) * 100)
                );
                const trustTier = getTrustTierLabel(ch.trust);
                const moralePct = Math.max(0, Math.min(100, ch.energy));
                const moraleTier = getMoraleStatusLabel(ch.energy);
                const canVisitRoom =
                  !isHere &&
                  (Boolean(ch.isInPrivateRoom) ||
                    Boolean(ch.isResting) ||
                    (ch.currentLocationId === null &&
                      ch.currentLocationName !== "In transit"));

                return (
                  <div
                    key={ch.characterId}
                    className={`relative flex gap-3.5 border p-3.5 transition ${
                      isHere
                        ? "border-cyan-400/55 border-l-2 border-l-cyan-400 bg-cyan-950/15"
                        : "border-white/12 bg-[#151921]"
                    }`}
                  >
                    {/* 2-layer Sprite Portrait Thumbnail */}
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden border border-white/15 bg-gradient-to-b from-neutral-800/70 to-black">
                      <SpriteRenderer
                        characterId={ch.characterId}
                        availableBases={ch.availableBases}
                        availableFaces={ch.availableFaces}
                        base={ch.base}
                        face={ch.face}
                        alt={ch.name}
                        animateOnChange={false}
                        className="h-36 w-36 -translate-x-6 -translate-y-2"
                      />
                    </div>

                    {/* Operator Info */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-sm font-bold tracking-wide text-white uppercase">
                            {ch.name}
                          </h3>
                          <span className="shrink-0 border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[10px] tracking-wider text-neutral-200 uppercase">
                            {ch.mood}
                          </span>
                        </div>

                        {ch.shortDescription && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-neutral-400">
                            {ch.shortDescription}
                          </p>
                        )}

                        {/* Arknights Operator Classification Strip */}
                        {(ch.faction || ch.operatorClass || ch.race || ch.infectionStatus) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-[9px] uppercase tracking-wider">
                            {ch.faction && (
                              <span className="border border-white/15 bg-white/[0.04] px-1.5 py-0.5 text-neutral-300">
                                {ch.faction}
                              </span>
                            )}
                            {ch.operatorClass && (
                              <span className="border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-300">
                                {ch.operatorClass}
                                {ch.branch ? ` · ${ch.branch}` : ""}
                              </span>
                            )}
                            {ch.race && (
                              <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-neutral-400">
                                {ch.race}
                              </span>
                            )}
                            {ch.infectionStatus && (
                              <span
                                className={`border px-1.5 py-0.5 ${
                                  ch.infectionStatus.toLowerCase().includes("non")
                                    ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-300"
                                    : "border-amber-500/40 bg-amber-950/35 text-amber-300"
                                }`}
                              >
                                {ch.infectionStatus}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Sector Row */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                          {ch.currentLocationName ? (
                            <span
                              className={`inline-flex items-center gap-1 border px-2 py-0.5 uppercase tracking-wide ${
                                isHere
                                  ? "border-cyan-400/60 bg-cyan-500/15 text-cyan-200"
                                  : "border-white/15 bg-black/40 text-neutral-200"
                              }`}
                            >
                              <span>{ch.currentLocationName}</span>
                              {isHere && (
                                <span className="text-[10px] text-cyan-300">
                                  [HERE]
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center border border-white/10 bg-black/40 px-2 py-0.5 text-neutral-500 uppercase">
                              OFF-DUTY / AWAY
                            </span>
                          )}

                          {ch.isInPrivateRoom && (
                            <span className="border border-indigo-400/50 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200 uppercase">
                              PRIVATE
                            </span>
                          )}

                          {ch.isResting && (
                            <span className="border border-emerald-400/50 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300 uppercase">
                              RESTING (+5%/H)
                            </span>
                          )}

                          {ch.isRandomRoaming && (
                            <span className="border border-amber-400/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300 uppercase">
                              ROAM
                            </span>
                          )}

                          {(ch.missedCallsTonight ?? 0) > 0 && (
                            <span
                              title="Missed late-night comms calls tonight (resets at morning)"
                              className="border border-rose-400/45 bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-200 uppercase"
                            >
                              MISSED ×{ch.missedCallsTonight}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Operator Trust % (0..200%) & RIIC Morale */}
                      <div className="space-y-1.5 font-mono text-[10px]">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-16 text-cyan-300 tracking-wider uppercase"
                            title={`Trust Tier: ${trustTier} (max ${MAX_OPERATOR_TRUST}%)`}
                          >
                            Trust
                          </span>
                          <div className="h-1 flex-1 overflow-hidden bg-white/10">
                            <div
                              className="h-full bg-cyan-400"
                              style={{ width: `${trustPct}%` }}
                            />
                          </div>
                          <span className="w-11 text-right text-cyan-200 font-semibold">
                            {ch.trust}%
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className="w-16 text-amber-300 tracking-wider uppercase"
                            title={`Morale Status: ${moraleTier}`}
                          >
                            Morale
                          </span>
                          <div className="h-1 flex-1 overflow-hidden bg-white/10">
                            <div
                              className={`h-full ${
                                ch.energy < 25
                                  ? "bg-rose-500"
                                  : ch.energy < 50
                                    ? "bg-amber-500"
                                    : "bg-amber-400"
                              }`}
                              style={{ width: `${moralePct}%` }}
                            />
                          </div>
                          <span className="w-11 text-right text-neutral-300">
                            {ch.energy}%
                          </span>
                        </div>
                      </div>

                      {/* Operator-to-Operator Relationships (when any exist) */}
                      {(() => {
                        const myRels = relationships.filter(
                          (r) => r.fromCharacterId === ch.characterId
                        );
                        if (myRels.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {myRels.map((rel) => {
                              const targetName =
                                characters.find(
                                  (c) => c.characterId === rel.toCharacterId
                                )?.name ?? rel.toCharacterId;
                              const affLabel =
                                rel.affinity >= 0
                                  ? `+${rel.affinity}`
                                  : `${rel.affinity}`;
                              const toneClass =
                                rel.affinity >= 25
                                  ? "border-emerald-400/40 bg-emerald-950/35 text-emerald-200"
                                  : rel.affinity <= -15
                                    ? "border-rose-400/40 bg-rose-950/35 text-rose-200"
                                    : "border-white/15 bg-black/45 text-neutral-300";
                              return (
                                <span
                                  key={rel.toCharacterId}
                                  title={
                                    rel.note
                                      ? `${targetName} — ${rel.standing} (${affLabel}): ${rel.note}`
                                      : `${targetName} — ${rel.standing} (${affLabel})`
                                  }
                                  className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] tracking-wide ${toneClass}`}
                                >
                                  <span className="font-semibold">{targetName}</span>
                                  <span className="opacity-80">· {rel.standing}</span>
                                  <span className="opacity-70">({affLabel})</span>
                                </span>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {/* Status Note + Rest / Move buttons */}
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="truncate text-[11px] italic text-neutral-400">
                          {ch.statusNote || moraleTier}
                        </span>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={shuffling}
                            onClick={() => handleToggleRest(ch)}
                            title={
                              ch.isResting
                                ? "Return Operator to regular shift duty"
                                : restLocations.length > 0
                                  ? `Assign Operator to ${restLocations[0]!.name} (+5% Morale/hr, +50% overnight)`
                                  : "Mark a sector as 'Rest / Dormitory' in Operators & Locations first"
                            }
                            className={`border px-2 py-1 font-mono text-[10px] font-semibold tracking-wider uppercase transition cursor-pointer disabled:opacity-45 ${
                              ch.isResting
                                ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/30"
                                : "border-amber-400/45 bg-amber-500/10 text-amber-200 hover:border-amber-300 hover:bg-amber-500/25"
                            }`}
                          >
                            {ch.isResting ? "END REST" : "REST"}
                          </button>

                          {isHere ? (
                            <button
                              type="button"
                              disabled={shuffling}
                              onClick={() => {
                                onClose();
                                onTalkCharacter(ch);
                              }}
                              title={`Talk face-to-face with ${ch.name}`}
                              className="inline-flex items-center gap-1 border border-emerald-400/60 bg-emerald-500/20 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-emerald-200 uppercase hover:border-emerald-300 hover:bg-emerald-500/35 transition cursor-pointer disabled:opacity-45"
                            >
                              TALK
                            </button>
                          ) : (
                            <>
                              {canVisitRoom && (
                                <button
                                  type="button"
                                  disabled={
                                    shuffling ||
                                    callingId !== null ||
                                    visitingId !== null
                                  }
                                  onClick={() => handleVisit(ch)}
                                  title={
                                    ch.isResting && !ch.isInPrivateRoom && ch.currentLocationName
                                      ? `Visit ${ch.name} at ${ch.currentLocationName}`
                                      : `Knock on ${ch.name}'s room to visit`
                                  }
                                  className="inline-flex items-center gap-1 border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-indigo-200 uppercase hover:border-indigo-300 hover:bg-indigo-500/35 transition cursor-pointer disabled:opacity-45"
                                >
                                  {visitingId === ch.characterId
                                    ? "KNOCKING..."
                                    : ch.isResting && !ch.isInPrivateRoom
                                      ? "VISIT"
                                      : "VISIT ROOM"}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={
                                  shuffling ||
                                  callingId !== null ||
                                  visitingId !== null
                                }
                                onClick={() => handleCall(ch)}
                                title={`Open long-distance PRTS comms call with ${ch.name}`}
                                className="inline-flex items-center gap-1 border border-cyan-400/55 bg-cyan-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-cyan-200 uppercase hover:border-cyan-300 hover:bg-cyan-500/30 transition cursor-pointer disabled:opacity-45"
                              >
                                {callingId === ch.characterId ? "CALLING..." : "CALL"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
