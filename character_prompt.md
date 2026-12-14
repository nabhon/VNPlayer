Convert the following Arknights character Markdown profile into a single valid JSON object matching the exact VNPlayer `character.json` schema below.

## STRICT RULES
1. **Output ONLY valid raw JSON** (no markdown commentary before or after).
2. **`id`**: lowercase slug using only `a-z`, `0-9`, `_`, or `-` (no spaces), matching the character's folder name.
3. **`name`**: use **ONLY the operator's codename** (e.g., `"Blemishine"`, `"Ch'en"`, `"Penance"`, `"Vulpisfoglia"`). Do **NOT** use `"Name (Codename)"` or `"Codename (Name)"` format. Put their full/birth name and aliases inside `attributes.backstory`.
4. **Canonical Relationships vs. Session History**:
   - **INCLUDE** important canonical relationships that define the character's identity, motivations, and behavior (e.g., Necrass & Reed, Vulpisfoglia & Suzuran, Nearl & Blemishine & Whislash, Mostima & Exusiai & Lemuen, Ch'en & Talulah & Hoshiguma, Penance & Vigil & Bernardo Bellone, Savage & Amiya, Ascalon & Theresa & Kal'tsit).
   - **EXCLUDE** any RP session-history logs or player-bond/NSFW entries.
5. **High-Detail Fidelity**: Do not over-summarize. Preserve the character's distinct psychology, behavioral quirks, verbal habits, combat style/Arts, and defining lore faithfully from the Markdown.
6. **`attributes.race` and `attributes.species`**: set **both** to the operator's Arknights race (e.g., `"Lupo"`, `"Feline"`, `"Cautus"`, `"Sarkaz"`, `"Sankta"`, `"Liberi"`, `"Draco"`, `"Kuranta"`, `"Vulpo"`, `"Oni"`, `"Lung"`, `"Aegir"`, `"Zalak"`, `"Caprinae"`, `"Feranmut"`).
7. **Arknights Metadata**: fill `faction`, `operatorClass` (`Guard | Caster | Sniper | Medic | Vanguard | Defender | Supporter | Specialist`), `branch` (subclass, e.g., `"Lord"`, `"Pioneer"`, `"Centurion"`, `"Watchman"`, `"Incantation"`), `infectionStatus` (e.g., `"Non-Infected"`, `"Infected — Stabilized"`, `"Infected — Confirmed"`, `"Infected — Non-Compliant"`, `"Classified"`), `combatExperience`, and `placeOfBirth`. If missing from the Markdown, infer from Arknights canon or use `"Unknown"`.
8. **Physical Fields**: if `age`, `height`, `weight`, `eyeColor`, `hairColor`, or `hairStyle` is missing from the Markdown, infer accurately from Arknights canon or use `"Unknown"` — never omit required keys.
9. **`attributes.likes` and `attributes.dislikes`**: MUST be arrays of short strings (`string[]`), 3–5 items each.
10. **`spriteLabels`**: may ONLY use these exact keys: `"default"`, `"alternate"`, `"off"`. Describe the main outfit for `"default"`, secondary outfit for `"alternate"`, and `"No Clothes"` for `"off"`.
11. **`spriteScale` and `spriteOffsetY`**: set `spriteScale` to `1` and `spriteOffsetY` to `0`.
12. **`defaultMood`**: use `"trust"` (0–200 scale, default `10`) — **NEVER** use `"affection"`.
13. **`preferredRestTime`**: default `"22:00"` to `"06:00"`, or adjust slightly to fit the character's habits (e.g., night owls `"23:00"` to `"07:00"`).
14. **`routine`**: generate a realistic, non-overlapping 7-day schedule covering both weekdays (`Mon`–`Fri`) and weekends (`Sat`–`Sun`) within waking hours, using **ONLY** the valid `locationId`s listed below and `"base": "default"`.
15. **`aliases`**: array of short trigger aliases (`string[]`) used by the relationship mention index — include the character's **Thai transliteration** (e.g., `"เท็กซัส"`, `"อีนีส"`, `"พรามานิกซ์"`), their **birth/real first name**, and any common canon nicknames (e.g., `"Enya"`, `"Cellinia"`).
16. **`relationships`** *(optional starting canon seeds)*: object keyed by the other operator's lowercase slug `id` (e.g., `"kjera"`, `"whislash"`, `"nearl"`), each with `{ "standing": "short label", "affinity": -100..100, "note": "concise 1-sentence impression" }`. Include only notable canon operator relationships; omit or use `{}` if none apply. During gameplay, live `<rel>` updates in SQLite will evolve and override these Day-1 seeds automatically.

---

## FIELD-BY-FIELD WRITING GUIDE
- **`shortDescription`**: One vivid, concise sentence summarizing who they are, their race/role, and their core tension or identity.
- **`attributes.personality`**: Write a rich, detailed paragraph covering:
  - Core temperament and any surface-vs-inner contrast (e.g., on-duty vs. off-duty).
  - Concrete behavioral quirks: how they enter a room, how they act around strangers vs. trusted people, how they react under pressure or in combat, how they respond to praise/flattery/flirtation/conflict, how they show care, and what topics they shut down.
  - How their **key canonical relationships** actively shape their emotions, loyalties, and boundaries.
- **`attributes.speechStyle`**: Describe their cadence, formality, verbal tics, regional/foreign phrases, how their tone shifts in combat or emotional moments, and include 1–3 brief signature example lines from the Markdown.
- **`attributes.backstory`**: Write a detailed background summary that includes their full birth name, homeland, defining past events, signature weapon/Arts, how they came to Rhodes Island, and the core canonical relationships tied to their arc.
- **`aliases` & `relationships`**: Keep `aliases` concise (2–5 names/Thai transliterations). For `relationships`, focus on how *this* operator personally views the target (`affinity` scale: `-100` mortal enemy, `-30` hostile/rival, `0` neutral colleague, `+30` friendly/trusted, `+70..+100` deeply devoted/family).
- **`routine`**: Tailor locations to the character's role, personality, and lore (e.g., Infected operators who comply with treatment visit `medical_center` on select days; engineers/tinkerers visit `engineering`; couriers/logistics visit `warehouse` and `lower_deck`; instructors/fighters visit `training_room`; quiet/contemplative characters visit `greenhouse`, `living_room`, or `upper_deck`; off-duty drinkers visit `bar`). **Never** schedule operators in `doctor_quarters`, and make sure no two slots overlap on the same day (`from` < `to`).

---

## AVAILABLE LOCATIONS (`locationId`)

Routine blocks may optionally specify an activity, for example `"activityId": "reading"`.
Use eating, practicing, relaxing, watching, working or reading. Omit the field for automatic activity.

| `locationId` | Name | Typical Use |
|---|---|---|
| `bar` | Operator Bar & Lounge | Off-duty drinks, unwinding, quiet booths, late-evening socializing |
| `bridge` | Control Bridge | Command oversight, security coordination, watching the horizon |
| `canteen` | Canteen | Breakfast, lunch, dinner, cooking, coffee, snacks, casual meals |
| `command_corridor` | Upper Deck Corridor | Guard duty, moving between command rooms |
| `doctor_office` | Doctor's Office | Briefings, reports, legal/medical consults, close-protection duty |
| `doctor_quarters` | Doctor's Quarters | Private quarters — **do NOT use in routines** |
| `dorm_corridor` | Residential Corridor | Quiet evening patrols or returning to quarters |
| `engineering` | Engineering Workshop | Drone/gear repairs, crafting, tinkering, Closure's workshop |
| `greenhouse` | Convalescent Garden | Peaceful walks, recovery, gardening, quiet reflection |
| `living_room` | Operator Common Room | Cozy off-duty relaxing, tea, reading, napping, chess |
| `lounge` | Reception Lounge | Waiting, liaison work, light reading, watching visitors |
| `lower_corridor` | Industrial Corridor | Lower-deck patrols, prowling chokepoints |
| `lower_deck` | Lower Hangar Deck | Transport vehicles, motorcycles, deployment prep, heavy gear |
| `main_corridor` | Central Main Concourse | People-watching, wandering central walkways |
| `medical_center` | Inpatient Medical Center | Medical work, Oripathy checkups/monitoring (skip for non-compliant ops) |
| `meeting_lounge` | Briefing Lounge | Squad discussions, tactical/legal reviews, quiet planning |
| `prts_comms` | PRTS Control Center | Comms monitoring, intel analysis, hacking/network diagnostics |
| `training_room` | Combat Training Room | Sparring, drills, weapon/archery practice, instructing |
| `upper_deck` | Observation Deck | Open air, wind, stargazing, solitary reflection |
| `warehouse` | Cargo Warehouse | Logistics, procurement inventory, sorting supplies/cargo |

---

## TARGET JSON SCHEMA
```json
{
  "id": "character_slug",
  "name": "Codename",
  "shortDescription": "One concise sentence summarizing who they are.",
  "aliases": ["Thai Name", "Real Name or Nickname"],
  "attributes": {
    "gender": "Female",
    "race": "Lupo",
    "species": "Lupo",
    "faction": "Rhodes Island",
    "operatorClass": "Vanguard",
    "branch": "Pioneer",
    "infectionStatus": "Non-Infected",
    "combatExperience": "3 years",
    "placeOfBirth": "Columbia",
    "age": "Early-to-mid twenties",
    "height": "161 cm",
    "weight": "Unknown",
    "eyeColor": "Orange",
    "hairColor": "Black",
    "hairStyle": "Medium-length straight hair with wolf ears",
    "likes": ["Item 1", "Item 2", "Item 3"],
    "dislikes": ["Item 1", "Item 2"],
    "personality": "Detailed paragraph covering temperament, concrete behavioral quirks, and how key canonical relationships shape their behavior.",
    "speechStyle": "Detailed description of cadence, verbal habits, combat/emotional shifts, and brief signature quotes.",
    "backstory": "Detailed background summary including birth name, origins, key events, Arts/weapons, and defining canonical relationships."
  },
  "spriteLabels": {
    "default": "Main outfit description",
    "alternate": "Secondary outfit description",
    "off": "No Clothes"
  },
  "spriteScale": 1,
  "spriteOffsetY": 0,
  "defaultMood": {
    "mood": "neutral",
    "energy": 80,
    "trust": 10,
    "note": "Short starting in-character status note."
  },
  "preferredRestTime": {
    "from": "22:00",
    "to": "06:00"
  },
  "relationships": {
    "other_operator_id": {
      "standing": "Trusted Ally",
      "affinity": 45,
      "note": "Brief 1-sentence summary of how this operator views them."
    }
  },
  "routine": [
    {
      "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
      "from": "08:00",
      "to": "12:00",
      "locationId": "training_room",
      "base": "default"
    },
    {
      "days": ["Sat", "Sun"],
      "from": "13:00",
      "to": "17:00",
      "locationId": "upper_deck",
      "base": "default"
    }
  ]
}
```

---

CHARACTER MARKDOWN TO CONVERT:
---
[PASTE CHARACTER MARKDOWN HERE]
---
