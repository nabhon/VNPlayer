# Milestone 1: Project Skeleton, Shared Types & 2-Layer WebP Compositor

## Objective
Establish the Bun monorepo workspace, universal sprite constants, core TypeScript contracts, static asset loader, starter `.webp` test assets, and a working 2-layer (`base` + `face`) sprite previewer in the browser.

---

## Scope & Deliverables

### 1. Workspace & Tooling
- Root `package.json` with Bun workspaces (`shared`, `server`, `client`) and scripts (`dev:server`, `dev:client`, `test`).
- `tsconfig.base.json` shared across packages.
- `server/` initialized with **Hono** on Bun (`http://localhost:3001`).
- `client/` initialized with **Vite + React + TypeScript + Tailwind CSS** (`http://localhost:5173`), proxying `/api` and `/assets` to the Bun server.

### 2. Shared Types & Universal Sprite Constants (`shared/src/`)
- `sprites.ts`:
  - `BASE_KEYS = ["default", "1", "2", "3"] as const`
  - `FACE_KEYS = ["neutral", "happy", "blush", "surprise", "annoy", "mad", "cry"] as const`
  - Universal `resolveFaceSprite(availableFaces, requestedFace)` → falls back to `"neutral"` if missing.
  - Universal `resolveBaseSprite(availableBases, requestedBase)` → falls back to `"default"` if missing.
- Schemas & types for:
  - `Character` (with structured `attributes`: `gender`, `species`, `age`, `height`, `weight`, `eyeColor`, `hairColor`, `hairStyle`, `likes`, `dislikes`, `personality`, `speechStyle`, `backstory`)
  - `Location` (single `background` `.webp` + `slots` array, no exits)
  - `WorldClock`, `CharacterRuntimeState`, `VNBeat`, `VNTurnResponse`, `Preset`, `ProviderConfig`

### 3. Starter Data & Generated Test `.webp` Assets (`data/`)
- 2 starter locations: `classroom` (`classroom.webp`) and `cafe` (`cafe.webp`) with anchor slots.
- 1–2 starter characters (e.g. `hana` and `ren`) with `character.json` and transparent 2-layer `.webp` placeholder sprites:
  - `sprites/base/`: `default.webp`, `1.webp`
  - `sprites/face/`: `neutral.webp`, `happy.webp`, `blush.webp`, `surprise.webp` (intentionally omitting e.g. `cry.webp` so fallback to `neutral.webp` can be tested!)

### 4. Server Asset Loader & Routes
- `server/src/loaders/dataLoader.ts`: loads `data/characters/*`, `data/locations/*`, `data/presets/*`, and auto-discovers which `.webp` files exist in each character's `sprites/base/` and `sprites/face/` folders.
- Static file route `/assets/*` serving `.webp` files from `data/` with `image/webp` headers.
- `GET /api/health`, `GET /api/characters`, `GET /api/locations`.

### 5. Frontend `<SpriteRenderer />` Test Bench
- `client/src/components/SpriteRenderer.tsx`: renders `base` (z-index 1) + `face` (z-index 2) `.webp` layers using the universal fallback resolver.
- Temporary M1 debug bar allowing you to pick a character, switch `base` (`default`, `1`, `2`, `3`), and switch `face` (`neutral`, `happy`, `blush`, `surprise`, `annoy`, `mad`, `cry`) live.

---

## Verification & Test Plan

### Automated (`bun test`)
- `dataLoader` loads starter characters & locations and accurately lists available `.webp` keys.
- `resolveFaceSprite` returns the requested key when present and falls back to `"neutral"` when missing (e.g. `"cry"`).
- `resolveBaseSprite` falls back to `"default"` when a base key is missing.
- `GET /api/health`, `GET /api/characters`, and `GET /api/locations` return `200 OK`.

### Manual Browser Check
1. Start server and client and open `http://localhost:5173`.
2. Switch `base` (`default` ↔ `1`) and `face` (`neutral`, `happy`, `blush`, `surprise`).
3. Click a missing face (e.g. `cry`) and verify it cleanly falls back to `neutral.webp` with no broken image.
