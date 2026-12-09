import { useEffect, useState } from "react";
import {
  BASE_KEYS,
  FACE_KEYS,
  resolveBaseSprite,
  resolveFaceSprite,
  type BaseKey,
  type FaceKey,
  type LoadedCharacter,
  type LoadedLocation,
} from "@vnplayer/shared";
import { SpriteRenderer } from "./components/SpriteRenderer.tsx";

export function App() {
  const [characters, setCharacters] = useState<LoadedCharacter[]>([]);
  const [locations, setLocations] = useState<LoadedLocation[]>([]);
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [selectedLocId, setSelectedLocId] = useState<string>("");
  const [requestedBase, setRequestedBase] = useState<BaseKey>("default");
  const [requestedFace, setRequestedFace] = useState<FaceKey>("neutral");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadInitial() {
      try {
        const [charRes, locRes] = await Promise.all([
          fetch("/api/characters"),
          fetch("/api/locations"),
        ]);
        if (!charRes.ok || !locRes.ok) {
          throw new Error("Failed to fetch assets from VNPlayer server");
        }
        const charData = (await charRes.json()) as { characters: LoadedCharacter[] };
        const locData = (await locRes.json()) as { locations: LoadedLocation[] };

        setCharacters(charData.characters);
        setLocations(locData.locations);
        if (charData.characters[0]) setSelectedCharId(charData.characters[0].id);
        if (locData.locations[0]) setSelectedLocId(locData.locations[0].id);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unknown load error");
      }
    }
    loadInitial();
  }, []);

  const character = characters.find((c) => c.id === selectedCharId) ?? null;
  const location = locations.find((l) => l.id === selectedLocId) ?? null;

  const resolvedBase = character
    ? resolveBaseSprite(character.availableBases, requestedBase)
    : "default";
  const resolvedFace = character
    ? resolveFaceSprite(character.availableFaces, requestedFace)
    : "neutral";

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-xs font-semibold text-indigo-300 border border-indigo-500/30">
            Milestone 1
          </span>
          <h1 className="text-lg font-semibold tracking-tight">
            VNPlayer — 2-Layer WebP Sprite Compositor
          </h1>
        </div>
        <div className="text-xs text-slate-400">
          {characters.length} character(s) · {locations.length} location(s)
        </div>
      </header>

      {error && (
        <div className="m-6 rounded-lg border border-rose-500/40 bg-rose-950/50 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Main Layout */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-0">
        {/* VN Stage Preview */}
        <section className="relative flex items-end justify-center overflow-hidden bg-slate-900 min-h-[540px]">
          {location && (
            <img
              src={location.backgroundUrl}
              alt={location.name}
              className="absolute inset-0 h-full w-full object-cover opacity-90"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-slate-950/30" />

          {location && (
            <div className="absolute top-4 left-4 z-30 rounded-lg border border-white/10 bg-slate-950/70 px-3 py-1.5 backdrop-blur">
              <div className="text-xs uppercase tracking-wider text-slate-400">
                Location
              </div>
              <div className="text-sm font-medium">{location.name}</div>
            </div>
          )}

          {character && (
            <SpriteRenderer
              characterId={character.id}
              availableBases={character.availableBases}
              availableFaces={character.availableFaces}
              base={requestedBase}
              face={requestedFace}
              alt={character.name}
              className="relative z-20 h-[520px] w-[360px]"
            />
          )}

          {/* Status Overlay */}
          {character && (
            <div className="absolute bottom-4 left-4 right-4 z-30 mx-auto max-w-2xl rounded-xl border border-white/15 bg-slate-950/80 px-5 py-3 backdrop-blur">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-indigo-300">
                  {character.name}
                </span>
                <span className="text-xs text-slate-400">
                  Base: <code className="text-slate-200">{requestedBase}</code>
                  {resolvedBase !== requestedBase && (
                    <span className="text-amber-300"> → fallback: {resolvedBase}</span>
                  )}{" "}
                  · Face: <code className="text-slate-200">{requestedFace}</code>
                  {resolvedFace !== requestedFace && (
                    <span className="text-amber-300"> → fallback: {resolvedFace}</span>
                  )}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-300">
                {character.shortDescription}
              </p>
            </div>
          )}
        </section>

        {/* Control Panel */}
        <aside className="border-l border-slate-800 bg-slate-900/70 p-5 space-y-6 overflow-y-auto">
          {/* Character Switcher */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Character
            </h2>
            <div className="flex flex-wrap gap-2">
              {characters.map((char) => (
                <button
                  key={char.id}
                  onClick={() => {
                    setSelectedCharId(char.id);
                    setRequestedBase("default");
                    setRequestedFace("neutral");
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer ${
                    char.id === selectedCharId
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {char.name}
                  <span className="ml-1.5 text-[11px] opacity-70 font-mono">
                    ({char.id})
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Location Switcher */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Background (.webp)
            </h2>
            <div className="flex flex-wrap gap-2">
              {locations.map((loc) => (
                <button
                  key={loc.id}
                  onClick={() => setSelectedLocId(loc.id)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer ${
                    loc.id === selectedLocId
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {loc.name}
                </button>
              ))}
            </div>
          </div>

          {/* Base Layer Switcher */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Base Layer (Outfit)
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {BASE_KEYS.map((key) => {
                const exists = character?.availableBases.includes(key) ?? false;
                const label = character?.spriteLabels?.[key];
                return (
                  <button
                    key={key}
                    onClick={() => setRequestedBase(key)}
                    className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left text-sm transition cursor-pointer ${
                      requestedBase === key
                        ? "border-indigo-400 bg-indigo-600/30 text-white"
                        : "border-slate-800 bg-slate-800/60 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    <span className="font-mono font-semibold">{key}</span>
                    <span className="text-xs text-slate-400">
                      {exists ? label ?? "Available" : "Missing → default"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Face Layer Switcher */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Face Layer (Expression)
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {FACE_KEYS.map((key) => {
                const exists = character?.availableFaces.includes(key) ?? false;
                return (
                  <button
                    key={key}
                    onClick={() => setRequestedFace(key)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition cursor-pointer ${
                      requestedFace === key
                        ? "border-indigo-400 bg-indigo-600/30 text-white"
                        : "border-slate-800 bg-slate-800/60 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    <span className="font-mono">{key}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        exists
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {exists ? "webp" : "fallback"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Structured Attributes Preview */}
          {character && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs space-y-1.5">
              <h2 className="font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Character Profile
              </h2>
              <div>
                <span className="text-slate-400">Gender / Species:</span>{" "}
                {character.attributes.gender} · {character.attributes.species}
              </div>
              <div>
                <span className="text-slate-400">Age / Build:</span>{" "}
                {character.attributes.age} · {character.attributes.height} ·{" "}
                {character.attributes.weight}
              </div>
              <div>
                <span className="text-slate-400">Eyes / Hair:</span>{" "}
                {character.attributes.eyeColor} · {character.attributes.hairColor} (
                {character.attributes.hairStyle})
              </div>
              <div>
                <span className="text-slate-400">Likes:</span>{" "}
                {character.attributes.likes.join(", ")}
              </div>
              <div>
                <span className="text-slate-400">Dislikes:</span>{" "}
                {character.attributes.dislikes.join(", ")}
              </div>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
