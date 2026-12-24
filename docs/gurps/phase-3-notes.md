# GURPS support: Phase 3 notes

Three tools for small edits during play. Character building stays in GCS. They need the bridge's
"Allow Write Operations" setting, like the Phase 2 tools.

| MCP tool               | Bridge method        | GURPS code it calls                                  |
| ---------------------- | -------------------- | ---------------------------------------------------- |
| `gurps-update-actor`   | `gurpsUpdateActor`   | `actor.update`, `addTracker`, `removeTracker`        |
| `gurps-add-entries`    | `gurpsAddEntries`    | `addNewItemData` (equipment items), `updateParentOf` |
| `gurps-remove-entries` | `gurpsRemoveEntries` | `deleteEntry`, `updateParentOf`                      |

Code: `packages/foundry-module/src/gurps/edit-actor.ts` (all of the logic), thin methods in
`data-access.ts`, and `packages/mcp-server/src/tools/gurps/edit-actor.ts`.

## What a GCS re-import does (read from `actor-importer.js`, confirmed live)

| Kept                                                | Replaced                                     |
| --------------------------------------------------- | -------------------------------------------- |
| Equipment and notes with `save: true`               | Traits, skills, spells, melee and ranged     |
| All resource trackers                               | Attributes, HP and FP maximums               |
| Portrait, unless `gurps.overwrite-portraitsk` is on | Imported entries that were edited or removed |

- Added entries get `save: true`. For traits, skills and spells the GCS importer ignores it.
- `_preImport` deletes the embedded Item behind equipment dropped from a compendium, because it
  looks the item up in the wrong list. The equipment entry stays, but the attacks and bonuses that
  came with the item go. The tool warns about it.

## What the system does not calculate

- Changing an attribute recalculates only its own `value` (from `import`). HP, FP, Basic Speed,
  Dodge, damage, encumbrance limits and skill levels stay as imported. The tool says so.
- The system has no code that turns points and difficulty into a level, so
  `relativeLevelForPoints` holds the B170 table. Magery adds to spells only when the trait is a
  plain "Magery N". Talents and other bonuses are not counted; give `level`.
- With `use-foundry-items` off, item drops handle equipment only. Trait, skill, spell and attack
  items are therefore copied into the lists by the tool, and their `bonuses` have no effect.
- The encumbrance level follows the weight only when `gurps.automatic-encumbrance` is on. When it
  is off and the two differ, the result says so.

- An equipment item with a bonus such as `DX+1` does carry through to skills and attacks, so it is
  the better way to do a temporary attribute change.

## GURPS bug worked around

Adding an equipment item or removing an entry makes the system rewrite the melee list from live
data, so a DX or attack bonus is saved into the stored `parry` and `block` and grows with every
edit (seen live: parry 10, 12, 14). `keepingDefenses` puts the stored values back. Deleting a row
by hand on the sheet goes through the same system code and is probably affected too.

## Safety

- Every entry, tracker and name is checked before the first write.
- Removal takes an id or a full name, never a partial one, and refuses a full container unless
  `includeContents` is set.
- Entries that belong to an equipment item are removed through that item.

## Also fixed

- The reader skipped what is inside a container folded up on the sheet (`collapsed`), so
  `gurps-get-character` and `gurps-get-entry` did not list it.

## Live check

Run on Test Subject in `exalted-x-gurps` (Foundry 14.369, GURPS 0.18.23) on 2026-12-24.

| Check                                                      | Result                               |
| ---------------------------------------------------------- | ------------------------------------ |
| Skill DX/A, 4 points at DX 13                              | Level 14, as B170                    |
| Spell IQ/H, 1 point at IQ 11 with Magery 1                 | Level 10                             |
| Plain equipment, 2 at 1.5 lb                               | Carried weight +3 lb                 |
| Item with an attack and a `DX+1` bonus                     | Attack added, bonus applied once     |
| Skill, spell and trait items (world items)                 | Levels worked out for this actor     |
| Item from a compendium, 2 at 4 lb                          | Added, carried weight +8 lb          |
| Tracker add, rename, new max, remove; note add and rewrite | Pass                                 |
| Six removals across four lists in one call                 | Only those entries went              |
| Ambiguous name, full container, attack owned by equipment  | Refused, nothing removed             |
| Parry and block with a DX bonus active, after the fix      | Unchanged over two adds, two removes |
| GCS re-import                                              | Exactly the table above              |
| `search-compendium` with `itemType`                        | Equipment found, skill filter empty  |

Not checked live: `attribute` and `difficulty` filters on compendium skills and spells, and an
unlinked token's own copy.
