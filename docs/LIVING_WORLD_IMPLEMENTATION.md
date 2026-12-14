# Living World implementation checklist

Use this checklist alongside the [feature specifications](LIVING_WORLD_PLAN.md). The original numbered tests such as `m4.test.ts` cover earlier project milestones. Give new tests descriptive names. The starting baseline was 88 passing tests. M4–M6 are implemented. Actual suites are `appointments.test.ts`, `selective_memory.test.ts`, `autonomy.test.ts` and `encounters.test.ts`. The end-to-end main PC scenario below remains a manual check.

## Before changing gameplay

- [ ] Verify existing saves against a temporary copy of the main PC's world. Preserve presets, routines and sprite paths.
- [ ] Record current scene placement in routine and random modes for a fixed seed. Capture the clock after solo chat, group follow-ups, calls, travel, wait, period skip and sleep. Use these results for regression tests.
- [ ] Use temporary SQLite files, a two-operator world with a public venue, a full venue and a private room, and a counting provider. Reuse the fixtures from `server/tests/encounters.test.ts` by extracting setup to `seedWorld.ts`.

## M4 — From a conversation to a meeting

### 1. Game time and storage

- [x] Centralize time advancement in `worldState.ts`. Pass the previous and next absolute game minutes and the cause to a scheduling function. Preserve passive recovery, incoming calls, travel costs and current clock behavior. Loading a save or reading a scene must never simulate elapsed time.
- [x] Add save-scoped appointments, members and goals using the [storage design](LIVING_WORLD_PLAN.md#storage-and-time). Store a unique source turn, resolved start and end, participants, venue, status and reason. Persist the clock and resulting schedule changes atomically. Keep historical rows out of world pack exports.
- [ ] Test upgrade, restart, inactive saves, deletion, midnight, rollback and duplicate operations in `appointment_storage.test.ts`.

Use these entry points in `worldState.ts` to test the scheduling function.

| Clock change | What to check |
| --- | --- |
| `recordChatTurn`, `recordGroupTurn` | Advance only by the existing turn cost. Regeneration must never charge time twice. |
| `attemptRemoteCall`, `summonCharacterToCurrentLocation` | Preserve call costs and check conflicts at the actual arrival minute. |
| `moveTo` | Resolve the final destination before checking attendance. Passing through a venue does not count. |
| `wait`, `skipToPeriod`, `sleep` | Settle elapsed windows in order. Distinguish waiting at a venue from sleeping through a meeting. |

### 2. Propose and respond

- [x] Export shared types through `@vnplayer/shared`. Extend the tag parser, tool schema and prompt together. Validate optional proposals independently of dialogue. Ignore malformed proposals without losing the reply. Resolve relative dates against the original turn clock once.
- [x] Use `findLocationRoute`, opening hours, capacity and participant commitments to validate public venues. Check again inside the acceptance transaction. A proposal reserves nothing. Regeneration supersedes only pending proposals from the replaced turn.
- [x] Mount the [appointment routes](LIVING_WORLD_PLAN.md#appointment-flow) in `server/src/app.ts`. Show day, time, attendees and route minutes in Talk. Accept confirms once, Decline dismisses, and Suggest another time prepares an editable counterproposal. Never send automatically.
- [ ] Test tag/tool parity, stale saves, conflicting times, private rooms and regeneration in `appointment_proposals.test.ts`.

### 3. Calendar, attendance and goals

- [x] Add a Roam calendar with upcoming meetings, outcomes, cancellation and optional travel. Use the existing movement path. Show a reminder within 15 game minutes. A reminder never moves the player or opens Talk.
- [x] Apply meeting placement before routine slot allocation. Respect active scenarios, conversations, invitations and companions. Invalidate the scene cache on schedule changes even at the same minute.
- [x] Record actual overlap at the venue. A jump over the entire window cannot prove attendance. Release placements on completion, cancellation or blockage. Keep missed and blocked outcomes separate.
- [x] Add one expiring goal per operator from energy, routine or an explicit commitment. Surface a relevant goal in an existing turn. Goals cannot book meetings or start conversations.
- [ ] Test arrival, leaving early, sleeping through a meeting, unavailable slots and goal expiry in `appointment_lifecycle.test.ts`. Verify reminders and calendar controls in English and Thai.

## M5 — Selective memory

- [x] Derive facts from completed encounters and recorded appointment outcomes. Store source ID, save, actor, game minute and how the actor learned each fact. Restrict secondhand reports to explicitly shared information. A scheduled meeting or mere presence in the same location proves no private knowledge.
- [x] Replace the encounter lookup in `conversationContext.ts` with one relevance query. Filter by knowledge and audience before ranking by topic, participants, venue and recency. Return at most one fact. Keep private details out of mixed groups and label reported information as secondhand.
- [ ] Test solo, group, Choices and regeneration with a counting provider in `selective_memory.test.ts`. Verify no leaks across saves, no false memories after ignored offers or missed meetings, and no extra generation.

## M6 — Optional operator autonomy

- [x] Add Off, Light and Normal per save. Default to Off. Add optional `flexible` routine blocks in the editor. Existing scheduled blocks stay protected. Preview decisions and reasons in Settings.
- [x] Evaluate on routine or appointment changes and 30-game-minute boundaries. Reuse M4 time advancement. Score staying, breaks and public friend visits using [the autonomy rules](LIVING_WORLD_PLAN.md#m6--bounded-npc-autonomy). Resolve ties deterministically and limit voluntary moves to one per two game hours.
- [x] Reserve destination capacity before travel. Persist departure, arrival, return deadline and reason. Recheck constraints on arrival. Keep `resolveCharacterPlacement`, Roam and the tracker consistent. Release reservations on failure and preserve accepted meetings when autonomy is disabled.
- [x] Test competing visitors, closed routes, private rooms, save/load during travel, scenario interruptions and large skips in `autonomy.test.ts`. Compare Off against baseline and assert zero provider calls.

## End-to-end acceptance scenario

1. In save A, arrange lunch for tomorrow at noon. Accept twice, regenerate the proposal turn and reload. Expect one confirmed meeting. Switch to save B and verify the calendar is empty.
2. In save A, wait until 11:45. Check the reminder, travel to the venue and meet the operator. Verify presence in both Roam and the directory. After lunch the operator returns to normal placement.
3. Ask about lunch privately, then add an uninvolved operator. Verify the participant can recall lunch and the newcomer receives no private details. Repeat from a pre-meeting save with a skip past lunch. Nobody should remember attending.
4. Enable autonomy and arrange a second meeting. Confirm a voluntary visit cannot displace it. Disable autonomy during travel, reload and verify the meeting remains scheduled. Check the provider counter for zero background requests.

## Completion checks

After each milestone run `bun test`, `bun run typecheck` and `bun run --cwd client build`. Play through a meeting across midnight and reload the save. Record automated results and outstanding live checks in [the handoff](../CONTRIBUTING.md). Commit each milestone separately. Shared events, event templates and event-driven movement remain deferred.
