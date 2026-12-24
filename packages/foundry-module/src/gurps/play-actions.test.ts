import { describe, expect, it } from 'vitest';
import {
  checkTrackerValue,
  gurpsDiceToFoundry,
  normalizeOtf,
  poolThresholdNotes,
  summarizeTargetedRoll,
} from './play-actions.js';

describe('normalizeOtf', () => {
  it('strips outer brackets and whitespace', () => {
    expect(normalizeOtf(' [S:Broadsword] ')).toBe('S:Broadsword');
    expect(normalizeOtf('HT-2')).toBe('HT-2');
  });
});

describe('gurpsDiceToFoundry', () => {
  it('adds d6 to GURPS dice and leaves explicit sizes alone', () => {
    expect(gurpsDiceToFoundry('2d+1')).toBe('2d6+1');
    expect(gurpsDiceToFoundry('1d-2')).toBe('1d6-2');
    expect(gurpsDiceToFoundry('3d')).toBe('3d6');
    expect(gurpsDiceToFoundry('1d10')).toBe('1d10');
  });
});

describe('summarizeTargetedRoll', () => {
  it('keeps target, modifiers, roll and margin', () => {
    const result = summarizeTargetedRoll({
      thing: 'Broadsword ',
      origtarget: 12,
      targetmods: [{ mod: '-2', modint: -2, desc: 'off-hand' }],
      finaltarget: 10,
      rtotal: 8,
      rolls: '2,3,3',
      margin: 2,
      failure: false,
      isCritSuccess: false,
      isCritFailure: false,
    });

    expect(result).toEqual({
      thing: 'Broadsword',
      target: 12,
      modifiers: [{ mod: '-2', desc: 'off-hand' }],
      finalTarget: 10,
      roll: 8,
      dice: '2,3,3',
      margin: 2,
      success: true,
      criticalSuccess: false,
      criticalFailure: false,
    });
  });
});

describe('poolThresholdNotes', () => {
  it('notes reeling and the HT roll at 0 HP', () => {
    expect(poolThresholdNotes('HP', 14, 0, 14)).toEqual([
      'Below 1/3 HP: reeling, half Move and Dodge',
      '0 HP or less: HT roll each turn or fall unconscious',
    ]);
  });

  it('notes each death check passed', () => {
    expect(poolThresholdNotes('HP', 0, -29, 14)).toEqual([
      '-1×HP: HT roll or die',
      '-2×HP: HT roll or die',
    ]);
  });

  it('notes recovery', () => {
    expect(poolThresholdNotes('HP', 3, 10, 14)).toEqual([
      'Back to 1/3 HP or more: no longer reeling',
    ]);
  });

  it('notes FP thresholds', () => {
    expect(poolThresholdNotes('FP', 12, -12, 12)).toEqual([
      'Below 1/3 FP: tired, half Move, Dodge and ST',
      '0 FP or less: each FP lost also costs 1 HP; Will roll to stay awake',
      '-1×FP: unconscious',
    ]);
  });

  it('says nothing for a small change', () => {
    expect(poolThresholdNotes('HP', 14, 12, 14)).toEqual([]);
  });
});

describe('checkTrackerValue', () => {
  it('refuses to spend below the minimum', () => {
    expect(checkTrackerValue('Personal Motes', { value: 2, min: 0, max: 13 }, -1)).toMatch(
      /below its minimum of 0/
    );
  });

  it('refuses to go over an enforced maximum only', () => {
    const tracker = { value: 12, min: 0, max: 13 };
    expect(checkTrackerValue('PM', tracker, 15)).toBeUndefined();
    expect(checkTrackerValue('PM', { ...tracker, isMaximumEnforced: true }, 15)).toMatch(
      /enforced maximum of 13/
    );
  });

  it('accepts a value in range', () => {
    expect(checkTrackerValue('PM', { value: 5, min: 0, max: 13 }, 0)).toBeUndefined();
  });
});
