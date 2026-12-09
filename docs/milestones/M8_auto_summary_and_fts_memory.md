# Milestone 8: Auto Character Timeline Summary & Lightweight FTS5 Recall

## Objective
Keep long multi-day timelines consistent automatically by updating each character's rolling summary ("what they did, where, and with whom") every N messages, paired with a **lightweight, zero-dependency SQLite FTS5 keyword recall** — giving memory lookup without heavy vector-database overkill.

---

## Scope & Deliverables

### 1. Automatic Character Summary Pipeline (`server/src/engine/summarizer.ts`)
- Runs automatically in the background (or post-turn) whenever a character accumulates `N` unsummarized messages (configurable in preset, default `N = 12`, keeping the latest `6` messages verbatim).
- Works across **both 1-on-1 and Group chats**, producing structured timeline bullets capturing:
  - **When & Where:** Day, weekday, time period, location.
  - **With Whom:** Player and any other NPCs who were present in the group scene.
  - **What Happened:** Key events, promises, mood/relationship shifts, or arguments.
- Stores each generated summary chunk in a new `memory_entries` table (in addition to the consolidated `character_memories.summary`) so older summaries are never completely lost when compacted.

### 2. Lightweight Keyword Memory Recall (SQLite FTS5 — No Vector DB Overkill)
- Uses SQLite's built-in **FTS5 virtual table** (`memory_fts`) indexing `memory_entries` and older `chat_messages` — zero external services, zero embedding API cost, sub-millisecond local queries.
- **How it works per turn (toggleable in Preset → Context):**
  1. Extracts significant keywords/nouns from the player's current message (ignoring common stop-words).
  2. Queries `memory_fts` for up to `2–3` relevant older memory bullets (excluding messages already in the recent verbatim history window).
  3. Injects matches cleanly into a `{{recalledMemory}}` template variable (empty if nothing matches, so it adds zero token bloat when not needed!).
- Visible in **Prompt Inspector** so you can see exactly which memories were recalled for a turn.

### 3. Memory UI Upgrades
- Upgrade the **Memory** modal in `VNStage` to show:
  - Consolidated Rolling Summary (editable).
  - Indexed Past Memory Entries (searchable & deletable).
  - Auto-summary status (`e.g. 4 / 12 messages until next auto-summary`).

---

## Verification & Test Plan

### Automated (`bun test`)
- Auto-summary triggers automatically after `N` messages, updates `character_memories.summary`, records a `memory_entries` row, and advances `lastSummarizedMsgId`.
- SQLite FTS5 recall query returns relevant older memory entries when a matching keyword is mentioned (e.g. `"sketchbook"` or `"argument"`) and returns `[]` when unrelated.
- `buildPromptMessages` injects `{{recalledMemory}}` only when matches exist.

### Manual Browser Check
1. Set auto-summary threshold to `6` messages and chat for 3 turns → verify the character's timeline summary automatically updates with what happened and who was there.
2. Later, mention a specific keyword from an earlier summarized scene → open **Prompt Inspector** and confirm `{{recalledMemory}}` pulled the relevant past memory cleanly.
