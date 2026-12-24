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

## Live check (to do in a new session)

The server tools load only at session start. After `npm run build` and a Foundry refresh:

1. 56 foundry-mcp tools listed, including the four `gurps-*` play actions.
2. `gurps-roll` Test Subject `S:Broadsword` → chat card as from the sheet, no dialog; result has
   target 12, roll, margin. Also `Dodge`, `HT-2` with `modifier: -2`, `D:Broadsword` (damage
   roll: `rolls` totals only), and `private: true`.
3. `gurps-request-roll` `Per`, public → a clickable link in chat.
4. `gurps-apply-damage` 10 cut to Test Bandit (token `Xh5Pmq5RruCBqBGl`) torso → compare
   with dragging the same damage onto the token by hand (Leather Armor, DR 2 on the torso:
   8 penetrating × 1.5 = 12 injury).
5. `gurps-adjust-pools` Test Subject `PM` `set: 5, max: 13`, then `change: -6` → refused.
6. `toggle-token-condition` prone then kneel on a token → only kneel remains.
