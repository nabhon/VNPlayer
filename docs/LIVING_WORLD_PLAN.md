# Living world plan for Roam and Talk

**Status** — M1–M6 are implemented on `arknights`, including the [M3.3 Choices redesign](#m33--choose-an-interaction-first). See the [contributor handoff](../CONTRIBUTING.md) for main PC checks. Shared events and their integrations are deferred.

## What the player should experience

At 11:50 the player enters the canteen. A small Roam HUD notice reads **Two operators are talking / Listen / Ignore**, with both names shown. There are no speech bubbles or dialogue previews. The player can keep walking. Only pressing **Listen** asks the AI for one complete conversation between those operators. They speak to each other, and the player observes.

**The first milestone ends with a saved interaction.** A small shift in how one operator views the other can influence a later encounter. Joining group Talk is a separate, optional follow-up.

## Boundaries and cost

- Keep all current character packs valid. Use existing base and face WebPs. No new poses, eye layers, face keys, sprite sheets, or mandatory character rewrites.
- No unsolicited approaches, new incoming calls, silence timers, mood decay system, or generated farewell. Keep current calls, Do Not Disturb, and the Leave button intact. A pause inside an authored beat is different from reacting to an idle player.
- An offer, dismissal, expiry, menu action, or replay makes **zero model requests**. One successful first Listen uses **one generation for the entire exchange**, including relationship outcomes. No per-line calls, separate relationship scorer, automatic retry, or background generation.
- Use English or Thai according to the active response language. Localize the HUD separately. No authored dialogue pools or generated lines stockpiled for future encounters.

- Use game minutes for simulation, real time only for presentation. Pausing to read, opening the map, refreshing, or React remounting must never advance the world.

| Feature | Extra model requests | Additional context |
| --- | --- | --- |
| Motion, lighting, encounter rolls and replay | 0 | Local state only |
| Listen to a new encounter | 1 | Two profiles, both relationship directions, scene and recent pair history |
| Join an exchange | 0 on join | Quoted exchange on the next normal turn |
| Choices redesign | 0 to open, 1 per uncached category or explicit refresh | Selected interaction, recent dialogue, target, scene and activities |
| Pauses and listener reactions | 0 beyond a normal turn | Optional response fields |
| Goals, appointments, events, autonomy | 0 in simulation | Only relevant facts in a normal turn |

Optional structured output still costs tokens. Cap new dynamic context initially at three relevant facts plus one short exchange. Prioritize a due commitment, the current activity, then a witnessed event. Keep changing facts out of the static prompt prefix. Measure actual tokens with Prompt Inspector.

## M1 — Chance encounters and operator relationships

Replaces 1.2 with a HUD offer and covers 1.3 and 1.4. Start with a single canteen scene and two operators.

### Derive activities without rebuilding the roster

1. In `server/src/engine/routine.ts`, resolve placement as today. Then derive an activity from the **actual** location, time, rest state and matching routine. A character moved to the lounge should never continue doing engineering work because their schedule says so.
2. Add a small editable location-to-activity catalog, keyed by location ID. Seed it from the typical uses in `character_prompt.md`. Start with `canteen` at meal times → eating, `training_room` → practicing, `living_room` → taking a break, `upper_deck` → watching the horizon. Use a neutral label or no activity for unknown rooms. Avoid assuming that every medical center visitor is a patient.
3. Add optional `activityId?: string` to `RoutineBlock` in `shared/src/character.ts`. An explicit override wins only when that block controls the current placement. Otherwise use the catalog. Pick stable variants with a seed from save, day, operator and routine window. Never write inferred values back into character JSON.
4. Add an optional **Auto** dropdown to the existing routine editor. When implementing this field, add one optional example to the character generation guide. Existing files, imported packs and older guides work unchanged. Preserve the rule against scheduling anyone in `doctor_quarters`.
5. Return a compact activity ID on `PresentNpc` in `shared/src/vn.ts`. Show a localized description on focus or tap. Include it in the opening prompt when relevant. An activity can shape the opening without forcing an extra turn or resetting resumed dialogue.

### Check for encounters during Roam

1. In `worldState.ts`, check once at the end of an eligible Roam action. Changing location or skipping to a period gives a 25% chance. Waking up or waiting at least 30 minutes in one action gives a 20% chance. A shorter wait also gets 20% if an autonomous operator arrives and remains visible. Use only the final scene. Do not stack chances. Dialogue, calls, travel during Talk, returning from Talk, loading saves, refreshing and same-location moves never trigger a check.
2. Reuse the destination scene's `presentNpcs`. Never scan the world roster, visit other locations or simulate offscreen conversations. Exclude resting and unavailable actors. Stop before rolling if fewer than two remain. Suppress in Talk, active scenarios, private visits, Doctor's Quarters, Do Not Disturb and while a call or another offer is pending. A real call takes priority.
3. Use a 30-game-minute location cooldown including misses, three offers per game day and one offer per unordered pair per day. Persist cooldowns per save. Only after a successful roll, select one local pair. Weight shared activities and established ties while retaining neutral, unfamiliar and rival pairs.
4. Attach an optional `operatorEncounter` to `RoamSceneState` with an opaque ID, two IDs, location and expiry. Show one compact, nonblocking notice in the HUD. No bubbles, audio alert, forced scene change or character approach. Ignore consumes only the offer. Expire on leaving, either operator becoming unavailable, or 15 game minutes passing. Reading the notice does not cost game time.

### One click, one generation

- Proposed routes: `POST /api/encounters/:id/listen` and `POST /api/encounters/:id/ignore`. The client sends only the encounter ID. Resolve the active save, eligibility, profiles and location on the server. Return saved results immediately for completed encounters. Reject stale or foreign offers before contacting the provider.
- Claim the pending row atomically, disable repeated clicks, and coalesce duplicate requests. Never hold a SQLite transaction open during a network call. Use a request token so a late reply cannot replace a retry. Recover abandoned claims after a timeout. On provider failure, allow an explicit retry with a clear cost warning. Never silently pay for a repair request.
- Build a dedicated observer prompt using both operators' voices, traits, current moods, actual activities, location description, time, relevant shared events, A→B and B→A affinity, standing and notes, and up to two recent pair summaries. Resolve starting relationships from character data when no save override exists. Exclude unrelated private player chats. Vary topics and avoid repeating recent exchanges.
- Generate 4 to 8 short beats for both speakers in one structured response. Each beat has speaker ID, dialogue, optional action and optional supported face or effect. Include a short factual summary and optional directional relationship deltas with reasons. Operators do not address the player, ask for player input, issue moves or make binding promises. Use a dedicated provider operation to avoid ordinary group auto-chaining, player turn costs and chat-history writes.
- Render in a read-only Talk layout with the existing sprites, focus, advance controls and Leave. No input field and no automatic next request. Do not advance the simulation clock for playback. The player can leave early. Successful generation records the interaction even if the player skips the last line. Keep replay available from an encounter log without calling the model again.

### Record what happened between the operators

Add a save-scoped SQLite table `operator_encounters` in `server/src/db/connection.ts` with ID, save ID, canonical pair IDs, location, game minute, expiry, status, claim token, language, transcript, summary and applied changes. Index recent pair history by save and pair. Cascade deletion with the save. Keep roll bookkeeping separate from conversation history. Ignored and expired offers never count as interactions.

- Validate both speakers and nonempty lines. Discard invalid optional effects or changes. Never let output update a third operator, the player, or the speaker's relationship with themselves. An invalid conversation produces no history or relationship changes.
- Reuse the directed relationship rules behind `applyRelationshipUpdates` and the existing `character_relationships` table. Allow at most one small adjustment per direction per encounter, initially -2 to +2, with the existing absolute limits of -100 to +100. Default to zero. Preserve standing and existing notes for ordinary chatter. Keep episode details in the encounter log. Do not grant points merely for listening.
- Example: A admits a mistake. B offers to help. A→B rises by 1 because A appreciates the support. B→A stays unchanged. Both retain the shared memory. Neither gains trust toward the player.
- Recheck the claim, active save, location and roster before committing. In one transaction save the transcript and summary, persist both validated changes and mark the encounter completed. Compute updates before writing and publish in-memory changes only after commit. Deduplicate by save and encounter ID. A replay, duplicate click or restart must never apply changes twice.
- Retrieve the summary only for a later relevant conversation involving the pair. Keep these memories separate from player chat logs. The UI can show a factual recent-interactions list and optional before/after details in the relationship inspector.

### Join after playback

Use the group Talk stage for Listen and saved replays. Replace the composer with Back and Reveal or Next during playback. Once the final line is fully revealed, show **Join** for a live encounter or **Done** for a replay. Join enables the composer in place without a generated opener. Revalidate the saved encounter and roster on the first message and pass the observed exchange as context once. Never apply relationship changes a second time.

**Acceptance** — Instrument the selector and provider separately. Travel A → B → C in one action with eligible pairs in all three rooms. Assert one roll using only C's visible operators. Waiting, skipping time and refreshing in C must add zero rolls. Repeat with only one eligible operator in C and expect zero rolls even when A and B are crowded.

Verify no provider requests for misses, ignored offers, expired scenes, repeated reads or replay. Two simultaneous Listen clicks produce one request and one saved interaction. Test asymmetric, neutral and negative outcomes, malformed output, timeout, late response after travel or save switch, restart, save deletion and prompt recall. Verify player trust, player chat history, calls and clock stay unchanged. Test with two old character files and no optional activities.

## M2 — Motion and atmosphere using existing art

Covers 1.1, 1.6 and the motion portion of 2.3. Can ship before M1.

### Sprite motion

- Apply a slow, independent 0.3–0.6% vertical scale to the full sprite wrapper, anchored near the feet. Vary period and phase by character ID. Keep the base and face locked together. If a pose looks distorted, use a 1–2 px shift or disable idle motion for it.
- Reuse existing nod, hop, tremble and recoil effects. Add a small lean and settle, plus a short arrival fade. Use separate nested wrappers for placement, idle motion and one-shot effects so transforms do not overwrite each other. Pause idle motion during explicit effects.
- Only use faces present in `availableFaces`. Never simulate blinking by hiding a face layer. Skip an unavailable reaction face and retain the current expression. No generated sprites, forced mirroring or inferred eye movement.
- Suspend motion offscreen, in hidden tabs and under reduced-motion preferences. Use CSS transforms and opacity. Profile a busy room before enabling by default.

### Indoor and outdoor lighting

Add optional `environment` metadata to `LocationConfig`, with an editor preview for all four time periods. Preserve it in the location editor API and world-pack round trips.

| Profile | Example | Presentation |
| --- | --- | --- |
| Neutral | Unknown custom background | Original artwork, no automatic tint |
| Interior (always lit) · `interior` | Canteen, engineering | Stable lighting throughout the day and night |
| Interior (lights off at night) · `interior_lights_off` | Shared operator quarters, dorm corridor | Original background by day. Darkens at 21:00 and returns to normal at 05:00. |
| Windowed | Bridge or greenhouse with visible windows | Subtle background warmth or coolness only |
| Exterior | Open observation deck | Morning warmth, dusk tint, cooler night tones |
| Baked | Art with fixed lighting or weather | Disable overlays entirely |

Use explicit metadata first, then a reviewed ID-based default for known locations, then Neutral. Review the actual art before assigning Windowed or Exterior. Never infer outdoors from a name alone. Apply one shared background overlay in Roam and Talk, below characters and UI. Blend on world-clock changes. Reserve weather for a later opt-in exterior setting. No global rain, mandatory audio, or extra background files.

**Acceptance** — Compare the same scene in Roam and Talk at noon and midnight. Check private rooms, mixed lighting, mobile cropping, reduced motion and a pack missing optional faces.

### Shared operator quarters

New operators automatically get a private location named `room_<id>`. The loader uses
`data/defaults/private_room.json` and the assets in `data/defaults/props/`.
Run `python scripts/preview_roam3d.py --dorm` to see the packaged room at all four times.
The editor's default background upload takes precedence over the packaged `dorm.png`.
A character's own room image takes precedence over both in Roam and Talk.

For an individual override, add `data/characters/<id>/room.json`. For example, this
changes the floor while keeping the shared furniture, lighting and waypoints.

```json
{
  "scene3d": {
    "floorTexture": "/assets/characters/<id>/props/floor.png"
  }
}
```

The loader accepts `environment` and individual `scene3d` fields. Arrays replace the
corresponding defaults in full. When moving furniture, supply matching waypoints and
lighting. The first `Sleep` point is reserved for the resting owner. An existing
location with the same ID takes precedence over the generated room.

## M3 — Talk delivery, Choices and continuity

Preserve current saves, existing artwork, original presets and the player's ability to leave immediately.

### M3.1 — Pacing and compatibility with the main PC

The local checkout lacks the live preset. The server reads JSON from `data/presets/` and prefers the preset whose **ID** is `arknights`. The filename may differ. `character_prompt.md` is a character authoring guide, not the active conversation preset.

1. Ship a renderer-only baseline first. Use the existing Thai-aware grapheme loop in `DialogueText.tsx`. Add optional punctuation delays, treating an ellipsis as one pause and avoiding pauses inside numbers. Preserve click-to-reveal, Space and the existing player-controlled beat advance. No idle timer or additional request.
2. For optional model-directed timing, extend `VNBeat` with bounded `pauseBeforeMs` and a speed enum. Add equivalent optional attributes to the tag parser and fields to the tool schema. Keep old beats valid. Ignore unknown speed, clamp a valid pause to 0–1,200 ms and prefer local defaults when absent. Cancel delays on skip, regenerate, unmount or beat change. Never replay timing on a resumed completed beat.
3. Keep timing hints switchable. When enabled, add a short format instruction alongside the existing stage instructions in `server/src/engine/prompt.ts`. Avoid a second conflicting beat specification. Never rewrite the user's preset on startup or installation.
4. Before enabling hints on the main PC, back up its active preset and inspect the enabled output-format blocks, examples, beat limits and `controlMode`. Test a copy with Prompt Inspector in solo and group Talk. If a strict whitelist conflicts, adjust only the copy or leave model hints disabled. No credentials, chat database or full world pack are needed for this review.

### M3.2 — Motion with existing 2D art

Use three nested wrappers. The outer layer owns slot placement, scale and proximity. The middle layer animates expressions of motion. The inner layer holds the registered body and face together. Transform the middle wrapper as one piece, with the pivot near the visible feet. Never shift the face separately.

| Cue | Starting motion at desktop scale | Duration |
| --- | --- | --- |
| Emphasis | Rise 3 px and settle | 180 ms |
| Hesitation | Shift 3 px sideways, hold briefly, return | 400 ms |
| Lean toward the player | Scale 1 → 1.015 → 1 | 320 ms |
| Startled | Quick 5 px retreat and settle | 220 ms |

Use the current nod, hop and recoil effects when sufficient. Preview at all proximity levels and in group slots. Reduce amplitude on narrow screens. Skip full-body rotations, simulated joint bends, head turns and blinking unless there is matching art. Pause idle motion during cues, clean up on skip and honor reduced motion. No required sprite additions.

### M3.3 — Choose an interaction first

The player selects how to respond before spending a request. The ten categories share the existing Choices endpoint.

#### Player flow

1. Press **Choices** to open a local interaction menu. Keep the dimmed stage, centered panel and existing `ak-choice-bar` styling. Show the current addressee in group Talk. Use a compact grid that wraps and scrolls on phones. Opening, browsing and canceling are free.
2. Select a category. Close the menu immediately and show the standard choice rows in its place, with the category heading and a loading indicator. Never stack two dialogs. Generate only the selected category, or show its cached results immediately.
3. Offer three distinct options grounded in the last exchange. **Reply** keeps one-tap sending. Other categories offer **Send** and **Edit**. Edit appends to the existing draft and returns focus to the input. Only Send or a one-tap reply submits a normal chat turn.
4. **Change interaction** returns to the menu. **New Options** refreshes just this category. Escape or backdrop dismisses either view and restores focus to Choices. Preserve the draft. A late response must never reopen a dismissed view.

#### Interaction menu

| Category | What to generate |
| --- | --- |
| Reply | Answer the last question or continue the exchange in the player's voice. |
| Gesture | Express a reaction through a small visible action, optionally with a line. Hide on voice calls. |
| Observe | Notice something established in the scene or dialogue. Avoid invented props and private thoughts. |
| Comfort | Acknowledge the specific concern and offer reassurance or space. |
| Tease | Play off a recent remark with gentle humor that fits the relationship. |
| Invite | Ask to spend time together or go somewhere. Leave acceptance, travel and scheduling to the normal conversation. |
| Activity | Suggest something to do together here using a known activity or feature of this location. |
| Assist | Offer concrete help with the task or problem just mentioned. |
| Discuss | Explore the current topic through a follow-up question, opinion or alternative. |
| Intimate | Offer affection or vulnerability suited to the relationship. Ask before physical closeness, stay discreet in public, protect privacy in groups and use words alone on calls. |

For example, after an operator in the canteen says “I spent all morning on that report and they sent it back,” selecting **Comfort** could produce these three rows.

- “That’s a rough way to end a morning. Want to tell me what happened?”
- *I give her a moment.* “We can just sit here for a bit if you like.”
- “You put a lot into that report. One round of revisions doesn’t erase that.”

Switching to **Assist** could instead offer “Want me to read through their comments with you?” These examples illustrate tone. Generate fresh text from the conversation.

#### Implementation and checks

- In `client/src/components/VNStage.tsx`, separate opening the menu from fetching choices. Track closed, menu, loading, results and error states. Support English and Thai labels, keyboard navigation and touch. Keep category IDs independent of translated labels.
- Define the supported IDs in `shared/src/`. Extend `POST /api/chat/choices` in `server/src/routes/chat.ts` with an optional `interaction` field, for example `{"characterId":"siege","interaction":"comfort"}`. Reject unknown IDs and invalid targets before calling the provider. Preserve the existing combined response for older clients that omit the field.
- For a selected category, ask for `{"choices":["…","…","…"]}` in one generation. Reuse `parseOptions` and the existing token budget. Give the model the category instruction, last six messages, persona, target, cast, mood, trust, scenario, language, location, time, activities and M3.6 continuity. Anchor each suggestion to the latest exchange and vary the approach. On calls, allow only actions possible remotely. Never speak for the operator.
- Cache results in memory per category within the current conversation context. Clear on turn or regeneration, save, location, roster, addressee, scenario, language or call-mode changes. Coalesce duplicate clicks. Prevent stale responses from replacing another category. Offer manual retry on failure. Never prefetch other categories or retry automatically.
- Use the counting providers in `server/tests/talk_continuity.test.ts` and `server/tests/encounters.test.ts`. Check the selected instruction and transcript, legacy requests, invalid input, group targets and remote calls. Confirm previews never consume pending travel context, update relationships, advance time or write chat history.
- Verify on desktop and mobile in both languages. Expected cumulative choice generations for **Open → Comfort → Change interaction → Assist → Change interaction → Comfort → New Options → Edit** are **0 → 1 → 1 → 2 → 2 → 2 → 3 → 3**. Also test double taps, dismissal while loading and switching targets.

### M3.4 — Silent reactions only in group Talk

Gate generation, parsing and rendering on an active in-person group conversation with at least two operators. No solo Talk, remote calls, Roam or M1 Listen playback. Joining an encounter becomes eligible once group Talk starts.

Allow one optional listener reaction per beat, capped at two per turn. Use a nested reaction in tool mode or a tag such as `<reaction character="listener_id" fx="nod" />`. Strip control markup from visible text. Validate target, face availability and effects against the active roster. Reject self-targets and ignore invalid reactions without discarding dialogue.

Temporarily ease the listener's dimming and apply a supported face or motion. Restore after about 700 ms or immediately on beat change. Never change saved expressions, speaker focus, relationship values, clock or turn counts. No extra provider call.

### M3.5 — Group conversation dynamics

- Add an optional **Everyone / operator name** target selector. A selected participant takes priority for the next player message. Validate membership on send and clear the selection when the target leaves. Otherwise retain existing name detection and speaker selection in `groupTurn.ts`.
- Use the existing next-speaker mechanism for interjections. Represent a cutoff with a trailing dash and a short next beat. Do not start a parallel generation or interrupt the player's reading. Manual mode keeps player control. Natural and Lively respect configured chain limits and let the player stop the chain.
- Include only relevant directed relationships as guidance. Friends may tease and rivals may challenge each other, but either may remain silent. Silent reactions never schedule an extra speaking turn. No forced exits or farewell calls.

### M3.6 — Conversation continuity

Build one server-side context helper for open, turn, regenerate, group and Choices requests. Pass compact facts to each existing prompt, not a new summarization call. Resolve the active save and actual scene before composing context.

| Trigger | Context and behavior |
| --- | --- |
| Approach an operator | Resolve current placement and M1 activity. Include a short activity cue only when supported. Never carry an old routine task into a new room. |
| Return to Talk | Reuse the existing last-interaction clock and configurable opening threshold (default 90 game minutes). Within the resume window restore the previous beat without generation. For a fresh opening use the elapsed game time and one relevant unfinished topic from history. |
| Accept a move | Capture origin, accepted destination, companions and game time after successful travel. Show an immediate local arrival caption. Include the transition once in the next normal turn so the speaker can pick up the discussion. Do not call the remote arrival endpoint for ordinary travel. |
| Remote operator arrives | Reuse the existing `/api/chat/arrive` flow. Do not repeat the arrival cue or introduce a second greeting. |
| Prior encounter matters | Use one completed M1 summary for a participating operator when the topic or other participant is relevant. Ignore unplayed offers. Apply M5 witness rules once available. Do not assume an operator noticed the player listening. |

Store pending movement context per save and conversation, including the group roster. Use a stable transition ID. A preview such as Choices may read it but cannot consume it. Mark it used only after the first matching assistant turn is saved. Keep the same snapshot for regeneration of that turn. Failed requests leave it available. Supersede stale context after another move or roster change. Never share it across saves. Without M1 or M5, use existing scene and history data and omit unavailable facts.

**Acceptance** — Exercise both output modes, unchanged old presets, English and Thai, desktop and mobile. Count provider requests for modal open, reopen, refresh, edit and send. Verify no listener effects in solo or Listen, no speaker-budget overrun, and no repeated introduction after a move, failed request, regeneration or save reload.

## M4 — Personal goals and appointments in SQLite

Covers 3.1 and 3.2. Build appointments first, then let goals propose them. Static definitions stay in content files. Individual progress belongs to a save.

### Storage and time

Extend `server/src/db/connection.ts` and `repository.ts` with additive tables. Give each row a save-scoped key and a foreign key to `saves(id)` with cascading deletion. Use integer game minutes from a fixed day origin, e.g. `(day - 1) * 1440 + minuteOfDay`. Never schedule by wall clock.

| Proposed table | Main fields beyond save ID | Purpose |
| --- | --- | --- |
| `npc_goals` | id, actor_id, kind, target_id, priority, created_min, expires_min, status, source_key | Short-lived intentions |
| `appointments` | id, location_id, activity, start_min, end_min, grace_min, status, source_turn_id, source_key | Proposed and confirmed meetings |
| `appointment_members` | appointment_id, actor_id, arrival_min, status | Attendance for player and each NPC |
| `world_events` | id, template_id, location_id, start_min, end_min, status, seed, source_key | Deferred with shared events |
| `event_witnesses` | event_id, actor_id, learned_min, source | Deferred with shared events |
| `npc_overrides` | actor_id, location_id, activity_id, start_min, end_min, source_kind, source_id | M6 temporary autonomous placements |

Use composite foreign keys including save ID for child records. Index due items by save, status and time. Give each generated occurrence a unique save-scoped source key so retrying an action cannot duplicate it. Keep canceled and completed records available for the calendar. Do not export personal progress in world packs.

### Appointment flow

1. During a normal conversation the model may propose a structured meeting. Example: `<appointment dayOffset="1" time="12:00" location="canteen" duration="30" activity="Lunch together" />`. Provide the same fields in tool mode. Resolve relative dates once against the turn's game clock.
2. Validate the location, hours, route, participant availability, duration and future date on the server. Initially allow public locations only. Exclude generated private rooms and `doctor_quarters` from autonomous visits. Never turn a calendar entry into an invitation bypass.
3. Present **Accept**, **Suggest another time**, and **Decline**. Display the resolved day, time, place, participants and estimated travel. A proposal reserves nothing. Recheck conflicts on acceptance in one transaction. An accepted meeting survives regenerating the original message. Supersede only unaccepted proposals from replaced turns.
4. Add a compact calendar to the HUD. Show an unobtrusive reminder 15 game minutes before the start. No phone call, forced movement or automatic switch to Talk. A travel button uses existing route validation and displays cumulative travel time.
5. At the meeting window, give available participants an appointment placement override. Record attendance when the player and scheduled operator overlap at the venue. Distinguish attended, skipped, blocked and canceled. A 15-minute grace period is a starting point. A large time skip must not fabricate attendance.
6. At the end, release the override and resume normal placement. Keep outcomes factual for the next relevant conversation. No automatic trust penalties in the first release.

### Goals

Start with one active goal per NPC, such as taking a break, finishing a task or discussing an upcoming meeting. Generate candidates from existing routines, energy or explicit commitments. Advance them only on game-time changes and relevant player actions. An invitation goal may surface in the next conversation the player opens. It cannot start a conversation or schedule a meeting without consent.

Proposed endpoints: `GET /api/appointments`, `POST /api/appointments/:id/respond`, `POST /api/appointments/:id/cancel`. Resolve the active save server-side and reject stale proposals. Include only near-term reminders in scene responses.

**Acceptance** — Test upgrading an existing SQLite file, restart, two saves, duplicate acceptance, midnight, conflicting schedules, regeneration, canceled meetings, skipped days and save deletion. Verify generated room invites and active scenarios are unaffected.

## M5 — Selective memory

1. Use completed M1 encounters and M4 appointment records from the active save. Track which operators participated, witnessed an outcome or explicitly learned about it. A scheduled meeting alone never proves attendance.
2. Limit recall to facts each speaker knows. Treat secondhand information as reported. Never expose private details to another group member or assume the operators noticed the player listening.
3. In `conversationContext.ts`, select at most one relevant fact by topic, participant or location. Reuse saved summaries and attendance records without extra AI calls. Skip unsupported facts.

**Acceptance** — Test firsthand and secondhand recall, uninvolved operators, mixed groups, ignored offers, missed meetings, reloads and save isolation. Run these tests without shared event data.

## Deferred — Shared events

Covers 3.4. Reuse the M4 clock and persistence layer. Begin with authored events instead of generated plots.

### First event: canteen tasting

| Game time | World change | Player experience |
| --- | --- | --- |
| 10:00 | Schedule one valid canteen occurrence for today | Optional public notice on the map |
| 11:45 | Select up to two eligible volunteers | Their activity changes to preparing samples |
| 12:00–13:00 | Allow an eligible Listen offer with event context | Listen, sample or leave |
| 13:00 | End event and release temporary placements | Normal canteen behavior returns |
| Later | Recall only for witnesses or informed actors | “Did you try the soup?” only when context supports it |

### Implementation steps

1. Define versioned JSON templates under a proposed `data/events/` folder. Require an ID, valid location, time window, cooldown, participant criteria, localized notice, optional conversation topics, optional player actions and a short factual outcome. Missing templates mean no events. Validate references during loading and pack import.
2. In a proposed `server/src/engine/worldEvents.ts`, seed the daily selection from save, day and template. Start with at most one event per day and a three-day cooldown per template. Check hours and location availability. Skip impossible events without moving anyone.
3. Persist the scheduled occurrence once. Process start and end boundaries in order even when a player sleeps across both. Summarize fully skipped events without replaying notices or awarding participation.
4. Expose a lightweight map notice and current-location event detail. Only an explicit action records sampling or joining. Validate participation against the active event, location and save. Make repeated submissions idempotent.
5. Record firsthand knowledge for actors actually present using placement intervals. Keep public announcements separate from private outcomes. Hearing about an event permits knowledge of the notice, never a claim of attendance. Do not broadcast private conversation text.
6. Inject at most one relevant event fact into the next prompt when the topic, venue or participant matches. Expire low-value mentions after a configurable period. Persist important player actions as facts, without requiring an AI summary.
7. After the tasting works, add a training demonstration and a maintenance closure. Defer route-blocking events until alternate routes, access rules and appointment cancellations are tested.

**Acceptance** — Same seed and save produce the same event after reload. Non-witnesses cannot recall private outcomes. Overnight skips leave no stuck placements or duplicate notices. A deleted venue cancels pending occurrences safely.

## M6 — Bounded NPC autonomy

Autonomy starts disabled per save. Preview decisions in Settings → Free-time autonomy. Light considers breaks hourly. Normal also considers mutual friends every 30 game minutes. Both modes check routine and appointment boundaries.

- Evaluate only at routine boundaries, appointment changes, or a 30-game-minute decision interval. Never run a timer per character. Route all clock changes in `worldState.ts` through one advancement hook, including chat, travel, wait, period skip and sleep. Keep scene reads free of simulation writes.
- Preserve current hard constraints first. Active scenarios, ongoing conversations, companion travel and private invitations cannot be displaced. Then honor accepted appointments, protected rest and required routines, personal goals, and finally routine or random placement. Reject conflicts before acceptance. If a later hard constraint wins, mark the meeting blocked and explain why.
- Add optional `flexible` to routine blocks. Existing scheduled blocks default to protected. Begin with free time only. Random roaming keeps its current seed and placement when autonomy is off.
- Generate a short list of feasible actions: stay, take a break or visit a mutual friend in a public area. Filter by route, hours, free slots, commitments and return time. Never enter another operator's room or the player's quarters autonomously.
- Example starting scores: stay 30, low-energy break 65, friend visit 50. Subtract route minutes and a repeat penalty. Require a 10-point improvement over staying. Break ties deterministically. Cap at one voluntary move per actor per two game hours.
- Reserve destination capacity before committing. Resolve competing actors in stable order. Record travel and arrival separately so an NPC cannot appear in both rooms. Revalidate on arrival and release failed reservations. End the override before the next protected block.
- Store a short reason for inspection, such as “Free until 14:00, visiting the canteen for lunch.” Expose Off, Light and Normal settings per save. Turning autonomy off clears voluntary overrides only. It must preserve accepted appointments.
- Fast-forward across long gaps by expiring old overrides, settling scheduled commitments and evaluating the final eligible window. Do not replay every missed decision or fabricate interaction history.

**Acceptance** — Test full rooms, closed routes, competing visitors, scenario start mid-trip, save/load mid-trip, inactive saves, large time skips and disabling autonomy. Confirm that no autonomous decision makes a provider call.

## Delivery and verification

Follow the [M4–M6 implementation checklist](LIVING_WORLD_IMPLEMENTATION.md) for implementation details and outstanding manual checks.

| Order | Deliverable | Release gate |
| --- | --- | --- |
| M1 | Activities, Listen offers and saved operator interactions | One generation per new Listen, zero on ignore or replay |
| M2 | Motion and environment profiles | Existing art stays aligned, neutral fallback |
| M3 | Pacing, Choices, group reactions and continuity | For the M3.3 revision, zero calls to open and one per new category set |
| M4 | Appointment lifecycle, then goals | Save isolation and reliable clock transitions |
| M5 | Selective memory | Recall respects knowledge, privacy and save boundaries |
| M6 | Opt-in free-time autonomy | Stable schedules, no conflicting placements |
| Deferred | Shared events | Correct witnesses, outcomes and expiration |

Use temporary worlds and a counting test provider in `server/tests/`. Add focused suites for ambient selection, listener parsing, calendar lifecycle and placement precedence. Test English and Thai, desktop and mobile, routine and random modes. Run `bun run typecheck`, `bun run --cwd client build` and `bun test`. Compare failures against the existing missing-data baseline.

Before expanding content, play one full in-game day with debug counters for provider calls, duplicate lines, rejected placements, appointment transitions and cached image bytes. Use [asset profiling instructions](ASSET_PERFORMANCE.md) to confirm motion and overlays do not reload sprites or rerender the full stage on each tick.
