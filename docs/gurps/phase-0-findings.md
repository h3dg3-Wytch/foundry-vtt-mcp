# GURPS support: Phase 0 findings

Checked against GURPS system 0.18.23 on Foundry 14.369, world `exalted-x-gurps`, on 2026-12-22.
Plan: https://claude.ai/artifact/6ez3GjqvfeFrVAhWa13rvT

## 1. Where character data lives

The world setting `gurps.use-foundry-items` is `false`. In this mode everything is stored as
nested objects on the actor, and `actor.items` is empty.

Lists are objects keyed by zero-padded index (`"00000"`, `"00001"`, …), not arrays. Entries can
nest through a `contains` object with the same shape.

| Data                         | Path                                                         | Shape                                                                              |
| ---------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Attributes                   | `system.attributes.{ST,DX,IQ,HT,WILL,PER,QN}`                | `{ value, import, points }`                                                        |
| HP, FP                       | `system.HP`, `system.FP`                                     | `{ value, min, max, points }`                                                      |
| Basic Speed, Move            | `system.basicspeed.value`, `system.basicmove.value`          | strings, e.g. `"5"`                                                                |
| Current Move, Dodge          | `system.currentmove`, `system.currentdodge`                  | numbers                                                                            |
| Encumbrance                  | `system.encumbrance`                                         | keyed list, `current: true` marks the active level                                 |
| Advantages and disadvantages | `system.ads`                                                 | keyed list: `name`, `points`, `notes`, `pageref`, `contains`                       |
| Skills, spells               | `system.skills`, `system.spells`                             | keyed lists                                                                        |
| Attacks                      | `system.melee`, `system.ranged`                              | keyed lists: `name`, `mode`, `damage`, `reach`, `parry`, `block`, `import` (level) |
| Equipment                    | `system.equipment.carried`, `system.equipment.other`         | keyed lists                                                                        |
| Hit locations and DR         | `system.hitlocations`                                        | keyed list: `where`, `roll`, `penalty`, `dr`                                       |
| Posture, maneuver            | `system.conditions`                                          | `posture`, `actions`, `usermods`                                                   |
| Resource trackers            | `system.additionalresources.tracker`                         | keyed list; empty on Obeth                                                         |
| Last GCS import              | `system.additionalresources.importname`, `system.lastImport` |                                                                                    |

Fixtures in `packages/foundry-module/test-fixtures/gurps/` (player name and ownership removed):

| Fixture                      | Source                | Covers                                                                                                                                                                                                                                                                                        |
| ---------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `obeth-herinckx.legacy.json` | default GCS character | the minimum: one trait, three natural attacks                                                                                                                                                                                                                                                 |
| `test-subject.legacy.json`   | `test-subject.gcs`    | 7 traits incl. a container of 3, leveled and modified traits, a roll formula in notes, 11 skills (all difficulties, a specialty, a technique), 2 spells, 6 melee and 2 ranged modes, 6 carried items incl. a container and quantity 12, 1 other item, 2 notes, 1 reaction, HP 11/14, FP 10/12 |
| `test-bandit.legacy.json`    | `test-bandit.gcs`     | an `enemy` actor with one skill, a weapon and armor                                                                                                                                                                                                                                           |

Import notes:

- Trait names get their level appended (`Magery 1`, `Damage Resistance 2`), and modifier names
  are moved into `notes`.
- A GCS `.gcs` file is kept next to each fixture, so the fixture can be rebuilt by re-importing.
- Encumbrance imported as level 0 (None) although Test Subject carries about 34 lb against a
  29 lb basic lift. To check: whether the system recalculates encumbrance or trusts GCS.

**Decision:** the Phase 1 reader targets the nested-object model first. Supporting
`use-foundry-items: true` (data in embedded `feature`, `skill`, `spell`, `equipment`,
`meleeAtk`, `rangedAtk` Items) is a follow-up, behind a check of that setting.

## 2. Rolls

`GURPS.executeOTF(inputstring, priv = false, event = null, actor = null)` is public
(`module/gurps.js:328`, assigned at `:354`). Still to confirm from the bridge: that it runs with
no click event, which actor it uses when one is passed, and what it returns.

## 3. Damage

- The sheet path is `actor.handleDamageDrop(damageData)` (`module/actor/actor.js:1322`), which
  opens `ApplyDamageDialog` (`module/damage/applydamage.js`).
- The dialog builds a `CompositeDamageCalculator(defender, damageData)`
  (`module/damage/damagecalculator.js`), which reads the world's damage settings (blunt trauma,
  location modifiers, armor divisor, body hits). The dialog's `resolveInjury` applies the result.
- Still to confirm: whether the calculator can run with no dialog, so a tool can apply damage
  headlessly. Fallback: open the dialog for the GM.

## 4. Resource trackers

- Stored in `system.additionalresources.tracker` as a keyed list.
- `actor.trackersByName` returns them by name; `GurpsActor.addTrackerToDataObject` adds one.
- Tracker templates are the world setting `gurps.resource-tracker.templates`. That is the hook
  for giving every Exalt mote pools automatically.
- **GCS custom pools are not imported.** `importAttributesFromGCS`
  (`module/actor/actor-importer.js:1380`) reads only fixed attribute IDs (`st`, `dx`, `iq`, `ht`,
  `will`, `per`, `qn`, `hp`, `fp`, `qp`, speed, move, senses). Test Subject's `motes` pool (7/10)
  was dropped; its tracker list is empty after import.
- Templates marked `autoapply` are added to actors that lack them
  (`ResourceTrackerManager.getMissingRequiredTemplates`, `resource-tracker-manager.js:84`).
- Consequence for Exalted: either define mote trackers as auto-applied templates in Foundry, or
  have a later `gurps-import-gcs` tool copy custom GCS pools into trackers after the import.

## 5. Still open

- Run `executeOTF` from the bridge (task 2).
- Headless damage (task 3).
- GURPS status effects and posture vs the existing `toggle-token-condition` tool.

## 6. Dev loop

- `Data/modules/foundry-mcp-bridge` is a symlink to `packages/foundry-module` in this repo.
  The previous copy is backed up at `/Users/rex/work/foundry-mcp-bridge.backup-2026-12-22`.
  Confirmed 2026-12-22: after a Foundry reload the bridge loads through the symlink and reconnects,
  and a test `console.log` added to `main.ts` showed up after a build and refresh.
- Bridge change: `npm run build:foundry`, then refresh Foundry.
- Server change: `npm run build:server`, then restart the Claude session.
