# VNPlayer character profile rollout

Plan only. Work in three separately reviewed milestones. Stop after each milestone for a quality decision before beginning the next. Each checklist line is a small writing batch.

## Scope and identity

The input at `D:\Develop\akresource\sorted_faces` contains 67 folders, 531 WebP assets and 67 metadata files. It contains no Markdown profiles. Use `character_prompt.md` as the conversion contract. Build evidence notes first, then convert those notes into one valid JSON object per approved identity.

Keep display names, source folder names, operator record IDs and VNPlayer slugs in a manifest. Proposed delivery is `data/characters/<slug>/character.json` with the matching sprites. Stage in a separate working directory first. Preserve the source folder names and WebP files. Do not change saves, existing relationship state or Git tracking rules.

- [ ] Inventory all sources before writing. Record original paths, checksums, base pose, expression labels, rectangles and sprite paths in a recoverable archive outside the export tree. Retain the original metadata bytes there.
- [ ] Match each folder to `D:\Develop\akresource\charinfo.json` by ID and codename. Check `chardict.json` for alternate internal keys. Check the actual profile text and depicted form. Never rely on the filename alone.
- [ ] Resolve Lemuen and Sora manually. Their export names are `avg_npc_1811` and `avg_npc_684`. Candidate records are `char_4193_lemuen` and `char_101_sora`.
- [ ] Check spelling and form differences for Astesia, Dusk, Skadi the Corrupting Heart and Sussurro. Check every alternate form for timeline and alias collisions.
- [ ] Compare Ascalon, Bison and Robin against existing JSON before merging. Preserve existing IDs and custom work. Resolve folder case on Windows without breaking Linux paths. Angelina shares a display name with `angelina_the_mellow_wish`. Verify whether these should be separate forms before publishing. Do not merge based on display name alone.
- [ ] Check how the loader and face tools consume coordinates. Preserve a usable mapping for tools that need it. Recheck after re-export because `scripts/face_tools/export_faces.py` writes metadata.

## Milestone 1 — Establish the writing standard with 12 profiles

- [ ] Amiya, Ascalon, Angelina
- [ ] Bison, Robin, Lemuen
- [ ] Sora, Fiammetta, Croissant
- [ ] Ceylon, Schwarz, Suzuran

Start with the first three profiles and review them before continuing. Test distinct voice, existing-profile reconciliation, alternate identity, NPC-labeled sources and a linked pair written from both perspectives. Compare against existing profiles such as Mostima, Exusiai and Texas where relevant.

**Exit gate** — Review all 12 profiles individually. Confirm IDs, aliases, sprite loading, relationship lookup and one simulated week. Preserve one approved profile and its evidence notes as a writing example. Pause for review.

## Milestone 2 — Write 27 profiles in connected groups

- [ ] Astesia, Astgenne the Lightchaser, Dorothy, Mayer, Muelsyse, Silence the Paradigmatic
- [ ] Cliffheart, Degenbrecher, Pramanix the Prerita, Aurora, Młynar, Vigil
- [ ] Bellone, Executor the Ex Foedere, Virtuosa, Adnachiel, Ambriel, Archetto
- [ ] Ch'en the Dawnstreak, Swire the Elegant Wit, Horn, Saileach, Vina Victoria, Dusk
- [ ] Shu, Skadi the Corrupting Heart, Specter the Unchained

Research shared events together, then write each person's perspective independently. Track who knew what at each point in the story. Check relationships to existing characters outside this batch, including family, mentors, institutional ties and estrangements. Shared membership alone does not establish friendship.

**Exit gate** — 39 cumulative profiles reviewed. Audit both sides of every linked pair for factual agreement, differences in perspective, mistaken aliases and mismatched timelines. Pause for review.

## Milestone 3 — Complete 28 profiles and audit the roster

- [ ] Aak, Absinthe, Alanna, April
- [ ] Asbestos, Beanstalk, Bibeak, Blaze the Igniting Spark
- [ ] Ceobe, Dobermann, Dur-nar, Eunectes
- [ ] Eyjafjalla the Hvít Aska, Fang the Fire-Sharpened, Firewhistle, Goldenglow
- [ ] Hibiscus the Purifier, Leizi the Thunderbringer, Lunacub, Manticore
- [ ] Mulberry, Ray, Sideroca, Snow Hunter
- [ ] Sussurro, Typhon, Viviana, Zima the Raging Tide

Apply the same evidence standard to characters with fewer source records. Check alter-specific history, underrepresented relationships, duplicated speech patterns and schedules that feel interchangeable. Revisit earlier profiles when later research changes the interpretation of a shared event.

**Exit gate** — Account for all 67 source folders, including merges and distinct forms. Record the final counts of new, updated and unresolved identities. Require zero unresolved identities before final cleanup. Validate the complete cast together and retain a rollback copy of every updated profile.

## Writing standard for every character

1. **Evidence notes.** Read the operator file, promotion records and available voice lines. Consult relevant event dialogue, operator records and reliable transcripts for gaps. Keep a private Markdown source ledger with record IDs, chapter or scene references, form and timeline. Separate confirmed facts from gameplay interpretation. Use “Unknown” for unsupported biographical fields. Keep research notes outside the runtime schema.
2. **Relationships.** For every defining person, document the shared event, what each person wants, trust and friction, any debt or unresolved tension, how they address one another, and one way the connection changes behavior now. Include important absent or deceased figures in prose. Seed only verified operator IDs with a short standing, directional affinity from −100 to 100 and a specific one-sentence impression. Treat scores as gameplay judgments. Never automatically mirror a score or rewrite the other person's profile.
3. **Habits and reactions.** Look for recurring actions at work, during rest and under stress. Describe the trigger, visible action, meaning and exceptions. Show how praise, disagreement, an unfamiliar colleague and a trusted friend's distress elicit different responses. Prefer several well-supported examples over a quota. Avoid inventing rituals or treating a single incident as a habit.
4. **Voice.** Capture pacing, formality, terms of address, evasions, humor, emotional shifts and subjects avoided. Supply one to three brief verified lines when available. Keep original test dialogue separate from canonical quotations.
5. **History and identity.** Explain pivotal events in order and connect each to a current belief, fear, loyalty or boundary. Place verified names and aliases in the correct fields. Follow the prompt for lore and physical metadata. Exclude roleplay logs and invented player bonds.
6. **Routine.** Translate supported habits into plausible game schedules. Mark scheduling choices as adaptations in the notes. Give work, social contact, recovery and weekends a reason. Align selected meetings when supported, while preserving individual routines. Do not fabricate a standing appointment as canon.

## Review checklist for each batch

- [ ] Parse strict UTF-8 JSON. Check required fields, slug and folder match, codename, Thai and verified aliases, matching race/species, class and branch. Follow the explicit 3–5 likes and dislikes rule even though the example shows fewer.
- [ ] Verify allowed sprite labels, scale 1, offset 0, default trust 10 and no affection field. Verify the default sprite and every expression overlay visually.
- [ ] Resolve relationship IDs against the combined roster. Reject self-links and accidental duplicates. Flag ambiguous alias matches and preserve important off-roster relationships in prose.
- [ ] Expand routines into seven days. Validate waking hours, midnight-crossing rest, no overlaps, valid activities and locations, default base and no Doctor's Quarters.
- [ ] Run the same four interaction tests for each profile — meeting a stranger, receiving praise, a disagreement involving a close contact, and quiet time after stress. A reviewer should recognize the person from their choices and speech without seeing their name. Rewrite generic responses and verify the full profile fits the actual runtime context.
- [ ] Compare source and output WebP checksums. Test the staged profile with the source metadata temporarily absent. After acceptance, remove only the exact archived `meta.json` paths belonging to that batch from `sorted_faces`. Keep unprocessed folders intact. Verify the recovery archive and unchanged sprites again. No recursive wildcard deletion.

