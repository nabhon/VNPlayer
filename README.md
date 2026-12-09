# VNPlayer

An AI Visual Novel & Roaming Character Sandbox built on **Bun**, **TypeScript**, **Hono**, **SQLite**, and **React**.

VNPlayer blends the prompt configurability of SillyTavern (OpenRouter / OpenAI-compatible providers, ordered prompt blocks, sampler presets) with a Visual Novel gameplay loop:
- **Roam Mode:** Travel between locations, track a persistent World Clock (day, weekday, time of day), and see NPCs appear in the background according to their daily routines.
- **VN Interact Mode:** Talk to AI characters in 1–3 click-to-advance dialogue beats with `*action*` narration and live **2-layer `.webp` sprite** switching (`base` outfit + `face` expression).

## Documentation

- [Roadmap](docs/ROADMAP.md) — High-level overview and milestone index
- [Architecture](docs/ARCHITECTURE.md) — Folder layout, runtime architecture, game loop, sprite compositor, and API routes
- [Data & SQLite Schema](docs/DATA_SCHEMA.md) — Exact JSON schemas (`character.json`, `location.json`, `preset.json`) and SQLite tables

### Milestone Plans
- [M1: Project Skeleton, Shared Types & 2-Layer WebP Compositor](docs/milestones/M1_skeleton_and_sprites.md)
- [M2: World Clock, Routine Engine & Roam Mode](docs/milestones/M2_clock_routine_and_roam.md)
- [M3: VN Interact Mode, 3-Beat Pacing & Mock AI](docs/milestones/M3_vn_stage_and_mock_ai.md)
- [M4: OpenRouter Integration & SillyTavern-Style Presets](docs/milestones/M4_openrouter_and_presets.md)
- [M5: SQLite Persistence, Save Slots & Content Editors](docs/milestones/M5_sqlite_saves_and_editors.md)
