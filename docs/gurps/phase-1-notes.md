# GURPS support: Phase 1 notes

Phase 1 adds two read tools: `gurps-get-character` (compact summary) and `gurps-get-entry`
(full data for named list entries). The bridge side is `packages/foundry-module/src/gurps/character-reader.ts`,
`gurpsGetCharacter` / `gurpsGetEntry` in `data-access.ts`, and their handlers in `queries.ts`.
The server side is `packages/mcp-server/src/tools/gurps/get-character.ts`.

## Live check (2026-12-23)

World `exalted-x-gurps`, GURPS 0.18.23, Foundry 14. Both tools loaded (52 tools in total).

- **Test Subject**: ST 12 DX 13 IQ 11 HT 12 Will 12 Per 12, HP 11/14, FP 10/12, Basic Speed 6.25,
  11 skills, 2 spells, Background traits nested with their container, Matches inside the
  Small Backpack. Matches the sheet.
- **Test Bandit**, by its unlinked token id `Xh5Pmq5RruCBqBGl`: reads the token's own copy
  (`type: enemy`, `isToken: true`). Name lookup gives the Broadsword skill at 10.
- **Obeth Herinckx**: near-empty default character (all 10s, Natural Attacks only).
- `gurps-get-entry`: "Broadsword" returns the skill, the Swung and Thrust melee modes and the
  equipment item; `category: skills` narrows it to the skill. "Hard to Kill" partial-matches
  "Hard to Kill 1" with notes "Roll [HT+1] to stay alive".

## Encumbrance

The live actor reports **level 0** (Move 6, Dodge 10) for Test Subject, though it carries
about 34.25 lb against a 29 lb Basic Lift, which would be Light (level 1).

This is the system working as set up, not a reader bug: the world setting
`gurps.automatic-encumbrance` is stored as `false` in this world (also the system default). With it off, the level flagged
`current` is whatever was imported or clicked on the sheet; `GurpsActor._calculateWeights`
(`module/actor/actor.js`) only calls `checkEncumbance` when the setting is on. It still sums
carried weight into `system.eqtsummary.eqtlbs`.

So the summary now reports `encumbrance.carriedWeight` next to the stored level, letting a
caller see the mismatch. Turning on automatic encumbrance in the world would make the level
follow carried weight; that is a campaign choice for the GM.

## Small fixes from the check

- Weights are rounded to 3 decimals (Arrow showed `0.09999999999999999`).
- `encumbrance.carriedWeight` added (above). Bridge-only change; after a Foundry refresh both showed live (carriedWeight 34.25, Arrow 0.1).

## Dev loop note

After the backend restarts, the bridge often reconnects on its own within about a minute
(heartbeat auto-reconnect); tools report "module not connected" until then. On 2026-12-24 it was
still offline after more than two minutes, and a Foundry refresh fixed it.

## Adapter (added 2026-12-24)

`GurpsAdapter` (`packages/mcp-server/src/systems/gurps/`) makes the generic tools understand GURPS:

- `manage-actors` `describe` returns actor types, item types, field paths and update rules.
- `manage-world-items` `describe` returns the item types and their fields
  (`packages/foundry-module/src/gurps/compendium-items.ts`).
- `search-compendium` takes the filters `itemType`, `attribute` and `difficulty`, and GURPS results
  carry `details` (attribute, difficulty, spell class, points, cost, weight). The bridge matches them
  on the pack index, so no documents are loaded.
- The generic `get-character` returns attributes, HP, FP, speed, Move, Dodge and posture, and points to
  `gurps-get-character` for the rest. The two stay separate.

Things to know:

- **Skill difficulty is often missing.** The GCS importer stores a skill's `type` as `SKILL` and only
  `DX-1` as its relative level. GCA skills (`DX/A`) and all spells (`IQ/H`) do record it. A difficulty
  filter keeps skills with no recorded difficulty, without a `difficulty` in their `details`.
- Techniques have no controlling attribute, so an `attribute` filter leaves them out.
- **No creature index builder**, unlike the plan: GURPS has no Challenge Rating or level to index
  creatures by, and the server-side builders of other systems are never called.
- The system's own library import (`module/item-import.js`) only makes equipment packs.
- This world has no compendium packs, so the filters are tested only against stubbed packs.

### Adapter live check (2026-12-24)

Same world and versions as above. Passed, apart from the compendium filters, which had no data to match:

- `get-character`: Test Subject returns ST 12, HP 11/14, FP 10/12, Move 6, Dodge 10, matching
  `gurps-get-character`. Test Bandit and Obeth Herinckx also return stats.
- `manage-actors` `describe` returns the GURPS schema text.
- `manage-world-items` `describe` returns the six item types and notes that `use-foundry-items` is off.
  Before the Foundry refresh it answered "No enum schema available for this system": that reply
  means the open client still runs an old bridge.
- `search-compendium` offers and accepts `itemType`, `attribute` and `difficulty`, and reports
  `gameSystem: gurps`. With no packs in the world it returns nothing, so matching and `details` are
  still unchecked on real data.

## Conditions and maneuver (added 2026-12-24)

`gurps-get-character` now returns `conditions` (always a list, `{ id, name }`; `id` is what
`toggle-token-condition` takes) and `maneuver` when one is set. GURPS stores both as ActiveEffects.
Disabled effects are skipped, and the posture effect is left out because `posture` reports it.

Conditions on an unlinked token live on that token: read it by token id, since the actor name reads
the base actor.

Live check: a Test Bandit token with Stunned on returns `[{ id: "stun", name: "Stunned" }]`, and the
other Test Bandit token an empty list. An Obeth token in combat
returns `maneuver: "All-out Attack (Determined)"`. GURPS sets maneuvers only on tokens in the active
combat.
