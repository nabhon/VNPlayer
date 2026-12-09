# Milestone 1: Project Skeleton, Shared Types & 2-Layer WebP Compositor

## Objective
Establish the Bun monorepo workspace, core TypeScript contracts, static asset loader, starter `.webp` test assets, and a working 2-layer (`base` + `face`) sprite previewer in the browser.

---

## Scope & Deliverables

### 1. Workspace & Tooling
- Root `package.json` with Bun workspaces (`shared`, `server`, `client`) and convenience scripts (`dev:server`, `dev:client`, `test`).
- `tsconfig.base.json` shared across packages.
- `server/` initialized with **Hono** on Bun (`http://localhost:3001`).
- `client/` initialized with **Vite + React + TypeScript + Tailwind CSS** (`http://localhost:5173`), proxying `/api` and `/assets` to the Bun server.

### 2. Shared Types (`shared/src/`)
- Define interfaces and lightweight validators for:
  - `Character`, `RoutineBlock`, `SpriteManifest`
  - `Location`, `AnchorSlot`, `LocationExit`
  - `WorldClock`, `CharacterRuntimeState`
  - `VNBeat`, `VNTurnResponse`
  - `Preset`, `PromptBlock`, `SamplerSettings`, `ProviderConfig`

### 3. Starter Data & Generated Test `.webp` Assets (`data/`)
- 2 starter locations: `classroom` and `cafe` (with placeholder `.webp` backgrounds and anchor slots).
- 1–2 starter characters (e.g. `hana` and `ren`) with `character.json` and transparent 2-layer `.webp` placeholder sprites:
  - `sprites/base/`: `uniform.webp`, `casual.webp`
  - `sprites/face/`: `neutral.webp`, `happy.webp`, `blush.webp`, `surprised.webp`

### 4. Server Asset Loader & Routes
- `server/src/loaders/dataLoader.ts`: loads and validates all `data/characters/*`, `data/locations/*`, and `data/presets/*`.
- Static file route `/assets/*` serving `.webp` files from `data/` with proper `image/webp` MIME headers.
- `GET /api/health`, `GET /api/characters`, `GET /api/locations`.

### 5. Frontend `<SpriteRenderer />` Test Bench
- `client/src/components/SpriteRenderer.tsx`: renders `base` (z-index 1) + `face` (z-index 2) `.webp` layers with graceful fallback if a sprite fails to load.
- Temporary M1 debug bar allowing you to pick a character, switch `base`, and switch `face` live.

---

## Verification & Test Plan

### Automated (`bun test`)
- `dataLoader` successfully loads starter characters and locations without schema errors.
- Missing required fields in a malformed test `character.json` produce a clear validation error.
- `GET /api/health`, `GET /api/characters`, and `GET /api/locations` return `200 OK` with expected payloads.

### Manual Browser Check
1. Start server and client.
2. Open `http://localhost:5173`.
3. Switch `base` (`uniform` ↔ `casual`) and `face` (`neutral` / `happy` / `blush` / `surprised`).
4. Confirm transparent `.webp` alignment is pixel-consistent with zero layout shift.
