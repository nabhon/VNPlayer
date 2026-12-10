# VNPlayer Roadmap

## Vision
Build a local-first, Bun-powered AI Visual Novel system where:
1. You **Roam** through custom locations on a persistent **Date & Time** timeline, seeing NPCs placed in the scene based on their schedules and moods.
2. You **Interact** with solo or grouped NPCs in a classic **Visual Novel** view, sending chat inputs and receiving **1–3 sequential click-to-advance beats** with `*action*` narration and real-time **2-layer `.webp` sprite** (`base` + `face`) updates.
3. You retain **SillyTavern-style control** over providers (OpenRouter by default, any OpenAI-compatible API), models, sampler parameters, ordered prompt presets, user persona, memory summaries, and portable `.zip` world packs.

---

## Core Tech Stack
- **Runtime:** Bun (`>= 1.4`) + TypeScript
- **Backend:** Hono (HTTP API + static asset serving) + `bun:sqlite` (including FTS5)
- **Frontend:** Vite + React + TypeScript + Tailwind CSS
- **Sprites & Backgrounds:** Transparent `.webp` (2-layer character sprites: `base` + `face`)
- **Testing:** `bun test` (unit/integration tests) + browser verification per milestone

---

## Phase 1: Core VN Engine & Persistence (Completed)

| Milestone | Status | Focus | Detailed Plan |
| :--- | :---: | :--- | :--- |
| **M1** | Done | Workspace skeleton, shared types, data loader, 2-layer `.webp` compositor | [M1 Plan](milestones/M1_skeleton_and_sprites.md) |
| **M2** | Done | World Clock, Routine Resolver, Mood state, and Roam Mode UI | [M2 Plan](milestones/M2_clock_routine_and_roam.md) |
| **M3** | Done | VN Stage, 1–3 beat click-to-advance pacing, Turn Parser, and Mock AI | [M3 Plan](milestones/M3_vn_stage_and_mock_ai.md) |
| **M4** | Done | OpenRouter / OpenAI-compatible provider, Prompt Builder, and Preset Editor | [M4 Plan](milestones/M4_openrouter_and_presets.md) |
| **M5** | Done | SQLite Save/Load slots, rolling timeline memory, Character & Location editors | [M5 Plan](milestones/M5_sqlite_saves_and_editors.md) |

---

## Phase 2: Polish, Group Chat, Smart Memory & World Packs (Completed)

| Milestone | Status | Focus | Key Test Checkpoint | Detailed Plan |
| :--- | :---: | :--- | :--- | :--- |
| **M6** | Done | Full-bleed VN HUD, Settings modal, User Persona, Regenerate, Nearby NPC awareness, Time-gap Openings (`>= 90m`), Depth staging & AI Move Suggestions | Regenerate turn cleanly; verify fresh AI opening after 2h wait vs resume after 5m | [M6 Plan](milestones/M6_polish_persona_regen_openings.md) |
| **M7** | Done | Group Conversations (add nearby NPCs), Multi-Sprite VN Stage spotlight, Natural/Lively/Manual NPC ↔ NPC Turn Manager | Add 2nd NPC to chat and trigger natural NPC-to-NPC exchanges with speaker spotlight | [M7 Plan](milestones/M7_group_chat_and_turn_manager.md) |
| **M8** | Done | Auto Character Timeline Summary (every N chats, solo & group) + Lightweight SQLite FTS5 keyword recall | Auto-summary triggers after N turns; mentioning old keyword recalls memory in Inspector | [M8 Plan](milestones/M8_auto_summary_and_fts_memory.md) |
| **M9** | Done | Full World Pack `.zip` Export & Import (characters + `.webp` sprites + locations + backgrounds + presets) | Export full `.zip`, import into clean workspace with conflict handling (`skip`/`overwrite`/`rename`) | [M9 Plan](milestones/M9_world_pack_zip_import_export.md) |

---

## Supporting Design Docs
- [Architecture & System Design](ARCHITECTURE.md)
- [Data & SQLite Schema](DATA_SCHEMA.md)
