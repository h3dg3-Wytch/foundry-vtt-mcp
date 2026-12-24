# GURPS support: Phase 2 notes

Phase 2 adds four play-action tools. All are GM-only and gated by the bridge's
"Allow Write Operations" setting (new permission entry `gurpsPlayActions`).

| Tool                 | Bridge method      | Built on                                   |
| -------------------- | ------------------ | ------------------------------------------ |
| `gurps-roll`         | `gurpsRoll`        | `GURPS.executeOTF`                         |
| `gurps-request-roll` | `gurpsRequestRoll` | Chat message with a bracketed formula      |
| `gurps-apply-damage` | `gurpsApplyDamage` | `GURPS.ApplyDamageDialog` (never rendered) |
| `gurps-adjust-pools` | `gurpsAdjustPools` | `actor.update`                             |

Code: `packages/foundry-module/src/gurps/play-actions.ts` (plain helpers),
the methods in `data-access.ts`, `handleGurpsPlayAction` in `queries.ts`, and
`packages/mcp-server/src/tools/gurps/play-actions.ts`.

## Spike results (the three open Phase 0 questions)

### Rolls

- `GURPS.executeOTF(formula, priv, event, actor)` runs from the bridge with no click: it builds
  `{ shiftKey: priv }` as the event when none is given. It returns only true/false.
- The detail of a targeted roll lands in `GURPS.lastTargetedRolls[actorId]` (set in `_doRoll`,
  `module/dierolls/dieroll.js`): `origtarget`, `targetmods`, `finaltarget`, `rtotal`, `rolls`,
  `margin`, `failure`, `isCritSuccess`, `isCritFailure`. The tool reads it after the roll.
- The roll uses Foundry's `Roll` and posts the system's own chat card, so Dice So Nice works.
- `_doRoll` calls `GURPS.ModifierBucket.applyMods`, so the GM's modifier bucket applies to a
  Claude roll exactly as to a sheet click. A `modifier` argument is added to the bucket first.
- **Confirmation dialog.** `gurps.show-confirmation-roll-dialog` is a client setting, default
  on, so on the GM client every roll would wait for a click. Decision (Rex, 2026-12-24):
  Claude's rolls skip it. The bridge overrides `game.settings.get` for that one key while the
  roll runs and restores it after; the stored setting and the GM's own clicks are untouched.
- The chat card is created without `await`, so the tool waits briefly on the
  `createChatMessage` hook to report the dice totals.

### Damage

- Headless damage works: `new GURPS.ApplyDamageDialog(actor, [damageData])` builds the
  `CompositeDamageCalculator` without rendering. `pointsToApply`, `effectiveDR`,
  `penetratingDamage`, `totalWoundingModifier`, `hitLocation` and `effects` (shock, major wound,
  knockback, crippling) are read from it; `resolveInjury(false, injury, publicly)` applies the
  loss and posts the system's damage card.
- `damageData` is `{ attacker, damage, damageType, armorDivisor, hitlocation }`, as built by
  `DamageChat._createDraggableSection`.
- Effects are reported, not applied; the dialog leaves them to the GM too.

### Conditions

- No `gurps-set-condition` needed. The existing `toggle-token-condition` calls
  `actor.toggleStatusEffect`, which GURPS overrides to swap postures (`module/actor/actor.js`,
  `toggleStatusEffect`), and `get-available-conditions` lists all GURPS statuses.
- Fixed: `get-available-conditions` returned i18n keys (`GURPS.status.Prone`); names are now
  localized.

### Pools

- The system's `GurpsActor.update` toggles Reeling and Tired only when the update uses the flat
  key `system.HP.value` / `system.FP.value`, so the tool updates with flat keys.
- Trackers: found by name or alias; spending below `min` is refused; above `max` only when the
  tracker has `isMaximumEnforced`. `max` can be set (for mote pools, whose templates start at 0).

## Live check (2026-12-24)

Run against `exalted-x-gurps` (Foundry 14.369, GURPS 0.18.23) through the MCP tools, GM client only.
Test values were restored afterwards; the chat cards remain in the log.

| Check                                     | Result                                                                |
| ----------------------------------------- | --------------------------------------------------------------------- |
| 56 tools listed                           | Pass                                                                  |
| `S:Broadsword`, `Dodge`                   | Pass: targets 12 and 10, returned without waiting for a dialog click  |
| `HT-2` with `modifier: -2`                | Pass: final target 8; the next roll had no leftover modifier          |
| `D:Broadsword`                            | Pass: 1d+3, `rolls` totals only                                       |
| `Per` with `private: true`                | Pass: rolled, reported as private                                     |
| `gurps-request-roll` `Per`, public        | Message posted; the link was not clicked                              |
| 10 cut to one Test Bandit token's torso   | Pass: DR 2, 8 penetrating x 1.5 = 12, HP 10 to -2; other token unhurt |
| `PM` `set: 5, max: 13`, then `change: -6` | Pass: set, then refused (below minimum 0)                             |
| HP `change: -1`, then `+1`                | Pass                                                                  |
| Prone, then kneel                         | Pass: only Kneeling remains                                           |
| `get-available-conditions`                | Pass: readable names                                                  |

Not checked: how the chat cards look, a player's view of private rolls and requests (no player
users exist in this world), and a side-by-side with the system's own Apply Damage dialog.

- Fixed: `toggle-token-condition` returned the i18n key (`GURPS.status.Prone`) as `conditionName`.
- Reeling and Tired are only set automatically when the world setting `gurps.automatic-onethird`
  is on (default off). With it off, the "reeling, half Move and Dodge" note is a reminder: Move and
  Dodge stay unchanged until the GM, or `toggle-token-condition` with `reeling`, sets the condition.
