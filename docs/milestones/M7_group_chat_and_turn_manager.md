# Milestone 7: Group Conversations & Multi-NPC Turn Manager

## Objective
Enable **Group Visual Novel Conversations** where nearby NPCs can join the active chat, appear together on the VN stage, and talk not only to the player — but also **directly to each other** (discussing, bantering, or arguing).

---

## Scope & Deliverables

### 1. Group Session State & SQLite Support
- Support multi-character conversation sessions (`group_sessions` / `speaker_character_id` on `chat_messages`) while keeping 1-on-1 chat history compatible.
- Track active participant list (`participantIds: string[]`, 1 to 3 NPCs on stage at once).
- Allow inviting any other NPC currently in the same location into the active VN scene, or dismissing an NPC from the conversation.

### 2. Multi-Sprite VN Stage UI (`VNStage.tsx`)
- Renders 1, 2, or 3 active NPCs side-by-side on the VN stage with automatic horizontal spacing.
- **Active Speaker Spotlight:**
  - The NPC speaking the current beat is highlighted (full brightness, slight scale-up, higher z-index, hop animation on face/base change).
  - Non-speaking participants gently dim (`brightness-75`) so it's always visually obvious who is talking.
- Top participant bar showing present location NPCs with `+ Add to Chat` / `✕ Remove` toggles.

### 3. Group Turn Manager (`server/src/engine/groupTurn.ts`)
- **Player → Group Turn (`POST /api/chat/group/turn`):**
  - Routes the player's message to the most relevant speaker (mentions by name first, otherwise active speaker or round-robin) OR lets the user pick who replies next.
  - Injects all active participants' names, short descriptions, and moods into the prompt so the speaking NPC addresses both the player and the other NPCs naturally.
- **NPC ↔ NPC Exchange (`POST /api/chat/group/continue`):**
  - Dedicated **"Let [NPC] Reply" / "Continue Discussion"** control (plus an optional `autoChainCount: 0 | 1 | 2` setting) that lets another participant respond directly to what the previous NPC just said — enabling natural group discussions, teasing, or arguments without requiring player input on every turn!
  - Every NPC response still uses the same 1–3 click-to-advance `VNBeat` pacing and per-beat face/outfit switching.

### 4. Group-Aware Prompting & Mock AI
- Update `prompt.ts` to format group history with clear speaker labels (`[Day 1 · 12:45 · Cafe] Hana: ...`, `Gravel: ...`, `Player: ...`).
- Extend `MockLLMProvider` with multi-NPC banter responses so group discussions can be tested offline at $0 cost.

---

## Verification & Test Plan

### Automated (`bun test`)
- Group turn router selects a named NPC when addressed directly and alternates speakers during NPC-to-NPC `continue` turns.
- Group chat messages persist speaker IDs in SQLite and reconstruct multi-speaker transcripts accurately in `prompt.ts`.
- Adding/removing participants updates the active group roster without losing history.

### Manual Browser Check
1. Go to a location with 2 NPCs (e.g. `Hana` and `Gravel`).
2. Click `Hana` to start chatting, then click **+ Add Gravel** in the top bar → both sprites appear side-by-side.
3. Send a message → `Hana` replies (spotlight on `Hana`) → click **Let Gravel Reply** → `Gravel` responds directly to `Hana` (spotlight shifts to `Gravel` with her own 1–3 beats & face hops).
