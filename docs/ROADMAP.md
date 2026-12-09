# VNPlayer Roadmap

## Vision
Build a local-first, Bun-powered AI Visual Novel system where:
1. You **Roam** through custom locations on a persistent **Date & Time** timeline, seeing NPCs placed in the scene based on their schedules and moods.
2. You **Interact** with any present NPC in a classic **Visual Novel** view, sending chat inputs and receiving **1–3 sequential click-to-advance beats** with `*action*` narration and real-time **2-layer `.webp` sprite** (`base` + `face`) updates.
3. You retain **SillyTavern-style control** over providers (OpenRouter by default, any OpenAI-compatible API), models, sampler parameters, and ordered prompt presets.

---

## Core Tech Stack
- **Runtime:** Bun (`>= 1.4`) + TypeScript
- **Backend:** Hono (HTTP API + static asset serving) + `bun:sqlite`
- **Frontend:** Vite + React + TypeScript + Tailwind CSS
- **Sprites & Backgrounds:** Transparent `.webp` (2-layer character sprites: `base` + `face`)
- **Testing:** `bun test` (unit/integration tests) + browser verification per milestone

---

## Milestone Overview

| Milestone | Focus | Key Test Checkpoint | Detailed Plan |
| :--- | :--- | :--- | :--- |
| **M1** | Workspace skeleton, shared types, data loader, 2-layer `.webp` compositor | Toggle `base` + `face` WebP layers in browser; `bun test` schema validation | [M1 Plan](milestones/M1_skeleton_and_sprites.md) |
| **M2** | World Clock, Routine Resolver, Mood state, and Roam Mode UI | Advance time/travel and watch NPCs move between locations & anchor slots | [M2 Plan](milestones/M2_clock_routine_and_roam.md) |
| **M3** | VN Stage, 1–3 beat click-to-advance pacing, Turn Parser, and Mock AI | Play full `ROAM ↔ INTERACT` loop with per-beat face swaps at $0 API cost | [M3 Plan](milestones/M3_vn_stage_and_mock_ai.md) |
| **M4** | OpenRouter / OpenAI-compatible provider, Prompt Builder, and Preset UI | Inspect assembled prompts, switch models/presets, drive VN beats with real AI | [M4 Plan](milestones/M4_openrouter_and_presets.md) |
| **M5** | SQLite Save/Load slots, rolling timeline memory, Character & Location editors | Restart server & reload exact timeline; create new NPC/location in-app | [M5 Plan](milestones/M5_sqlite_saves_and_editors.md) |

---

## Supporting Design Docs
- [Architecture & System Design](ARCHITECTURE.md)
- [Data & SQLite Schema](DATA_SCHEMA.md)
