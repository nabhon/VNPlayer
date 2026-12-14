# Repository Guidelines

## Resume work on another PC

Use the `arknights` branch. The [Living World plan](docs/LIVING_WORLD_PLAN.md) has its own milestone numbers, separate from the original README roadmap. Verify changes with the main PC’s preset and world pack.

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

Open `http://localhost:5173`. Vite proxies the API to port 3001. Automated checks used a test provider. Live API access and the main PC’s preset remain unverified.

## What changed and how to verify it

| Milestone | Check on the main PC |
| --- | --- |
| M1 · Roam · `4fb7a92` | Enter a public location alone with two visible, awake operators and Do Not Disturb off. Each eligible arrival has a 25% chance, with a 30-game-minute location cooldown even on misses. **Listen** generates once. Ignore and replay cost zero calls. Check saved relationship changes and **Join**. |
| M2 · Atmosphere · `4bda14e` | In the location editor, use **Environment** and **Preview lighting**. Check day and night, sprite alignment during motion, and reduced motion. Existing sprites and routines still work. |
| M3 · Talk · `ff84f98` | Test the `arknights` preset in Prompt Inspector before enabling AI timing hints. Check English and Thai. [Choices](docs/LIVING_WORLD_PLAN.md#m33--choose-an-interaction-first) opens a local menu. Select a category to generate options, switch categories and return to verify reuse. Test group targeting, silent reactions, stopping follow-ups and continuity after travel. |

## Living World verification

Follow the [M4–M6 implementation checklist](docs/LIVING_WORLD_IMPLEMENTATION.md) for the build order, code locations and tests.

M4 appointments and goals are implemented. The production build, type checks and 95 tests passed. On the main PC, try a meeting in both prompt modes, confirm it in Talk, then check Calendar after a save reload. Check a reminder 15 minutes before the start and compare attending with sleeping through it.

M5 selective memory passed the build, type checks and 96 tests. Use **Timeline Memory → Share a memory** to draft a report. Sending the full report informs the conversation participants. Check recall with an uninformed operator in a group.

M6 autonomy defaults to **Off** per save. In Settings, open **Preview Normal** before enabling it. Light allows low-energy breaks. Normal adds mutual friend visits. Mark individual routine rows **Flexible** to allow visits during those blocks. Verify that disabling autonomy restores normal placement and keeps confirmed appointments. Shared events remain deferred.

Keep shared types in `shared/src/` and UI changes in `client/src/`. Commit each milestone separately, for example `feat(world): persist appointments per save`. Update this handoff with test results and remaining checks before pushing.
