# Repository Guidelines

## Resume work on another PC

Use the `arknights` branch. The [Living World plan](docs/LIVING_WORLD_PLAN.md) has its own milestone numbers, separate from the original README roadmap. **M1–M3 are implemented. Next, verify them with the main PC’s preset and world pack.**

Stop VNPlayer and back up the local `data/` folder, including `saves/vnplayer.sqlite`, before starting the updated server. Git does not transfer personal characters, locations, presets, saves or provider settings. Keep API keys and private content out of commits.

Run `git status -sb` first. Preserve any local edits before switching branches. From the repository root, run the following commands.

```sh
git switch arknights
git pull --ff-only origin arknights
bun install
bun run typecheck
bun test
bun run --cwd client build
bun run dev
```

Open `http://localhost:5173`. Vite proxies the API to port 3001. At `ff84f98`, all 86 tests passed. Automated checks used a test provider. Live API access and the main PC’s preset remain unverified.

## What changed and how to verify it

| Milestone | Check on the main PC |
| --- | --- |
| M1 · Roam · `4fb7a92` | Enter a public location alone with two visible, awake operators and Do Not Disturb off. Each eligible arrival has a 25% chance, with a 30-game-minute location cooldown even on misses. **Listen** generates once. Ignore and replay cost zero calls. Check saved relationship changes and **Join**. |
| M2 · Atmosphere · `4bda14e` | In the location editor, use **Environment** and **Preview lighting**. Check day and night, sprite alignment during motion, and reduced motion. Existing sprites and routines still work. |
| M3 · Talk · `ff84f98` | Test the `arknights` preset in Prompt Inspector before enabling AI timing hints. Check English and Thai. [Choices](docs/LIVING_WORLD_PLAN.md#m33--choose-an-interaction-first) opens a local menu. Select a category to generate options, switch categories and return to verify reuse. Test group targeting, silent reactions, stopping follow-ups and continuity after travel. |

## Next development task

Start [M4 appointments](docs/LIVING_WORLD_PLAN.md#appointment-flow) before personal goals. Add save-scoped SQLite storage in `server/src/db/` and validate public venues and game time on the server. Cover duplicate acceptance, conflicting meetings, reloads, midnight and save isolation with temporary fixtures in `server/tests/`.

After M4, implement **M5 selective memory** for completed encounters and appointments, then **M6 operator autonomy**. Only shared events and their integrations are deferred.

Keep shared types in `shared/src/` and UI changes in `client/src/`. Commit each milestone separately, for example `feat(world): persist appointments per save`. Update this handoff with test results and remaining checks before pushing.
