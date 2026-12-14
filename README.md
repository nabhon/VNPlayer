# VNPlayer

An AI Visual Novel & Roaming Character Sandbox built on **Bun**, **TypeScript**, **Hono**, **SQLite**, and **React**.

VNPlayer blends the prompt configurability of SillyTavern (OpenRouter / OpenAI-compatible providers, ordered prompt blocks, sampler presets) with a Visual Novel gameplay loop:
- **Roam Mode:** Travel between locations, track a persistent World Clock (day, weekday, time of day), and see NPCs appear in the background according to their daily routines.
- **VN Interact Mode:** Talk to AI characters in 1–3 click-to-advance dialogue beats with `*action*` narration and live **2-layer `.webp` sprite** switching (`base` outfit + `face` expression).

## Documentation

- [Contributor guide and current handoff](CONTRIBUTING.md) — Set up another PC, verify Living World M1–M3 and pick up M4
- [Roadmap](docs/ROADMAP.md) — High-level overview and milestone index
- [Architecture](docs/ARCHITECTURE.md) — Folder layout, runtime architecture, game loop, sprite compositor, and API routes
- [Data & SQLite Schema](docs/DATA_SCHEMA.md) — Exact JSON schemas (`character.json`, `location.json`, `preset.json`) and SQLite tables

### Phase 1 Milestones (Completed)
- [M1: Project Skeleton, Shared Types & 2-Layer WebP Compositor](docs/milestones/M1_skeleton_and_sprites.md)
- [M2: World Clock, Routine Engine & Roam Mode](docs/milestones/M2_clock_routine_and_roam.md)
- [M3: VN Interact Mode, 3-Beat Pacing & Mock AI](docs/milestones/M3_vn_stage_and_mock_ai.md)
- [M4: OpenRouter Integration & SillyTavern-Style Presets](docs/milestones/M4_openrouter_and_presets.md)
- [M5: SQLite Persistence, Save Slots & Content Editors](docs/milestones/M5_sqlite_saves_and_editors.md)

### Phase 2 Milestones (Planned)
- [M6: UI Polish, User Persona, Regenerate & Time-Gap Openings](docs/milestones/M6_polish_persona_regen_openings.md)
- [M7: Group Conversations & Multi-NPC Turn Manager](docs/milestones/M7_group_chat_and_turn_manager.md)
- [M8: Auto Character Timeline Summary & Lightweight FTS5 Recall](docs/milestones/M8_auto_summary_and_fts_memory.md)
- [M9: Full World Pack (.zip) Export & Import](docs/milestones/M9_world_pack_zip_import_export.md)
