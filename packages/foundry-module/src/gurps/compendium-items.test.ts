import { describe, expect, it } from 'vitest';
import {
  gurpsIndexDetails,
  gurpsItemSchema,
  matchesGurpsItemFilters as matches,
} from './compendium-items.js';

const gcsSkill = { type: 'skill', system: { ski: { type: 'SKILL', relativelevel: 'DX-1' } } };
const gcaSkill = { type: 'skill', system: { ski: { type: 'IQ/H', relativelevel: 'IQ+2' } } };
const technique = { type: 'skill', system: { ski: { type: 'TECHNIQUE', relativelevel: '+1' } } };
const spell = {
  type: 'spell',
  system: { spl: { difficulty: 'IQ/VH', relativelevel: 'IQ-1', class: 'Missile' } },
};
const sword = { type: 'equipment', system: { eqt: { cost: 500, weight: 3 } } };

describe('GURPS compendium items', () => {
  it('reads attribute and difficulty where the entry records them', () => {
    expect(gurpsIndexDetails(gcsSkill)).toEqual({ attribute: 'DX' });
    expect(gurpsIndexDetails(gcaSkill)).toEqual({ attribute: 'IQ', difficulty: 'H' });
    expect(gurpsIndexDetails(spell)).toEqual({
      attribute: 'IQ',
      difficulty: 'VH',
      class: 'Missile',
    });
    expect(gurpsIndexDetails(technique)).toEqual({});
    expect(gurpsIndexDetails(sword)).toEqual({ cost: 500, weight: 3 });
    expect(gurpsIndexDetails({ type: 'skill' })).toEqual({});
  });

  it('filters by item type and attribute, ignoring case', () => {
    expect(matches(sword, {})).toBe(true);
    expect(matches(sword, { itemType: 'equipment' })).toBe(true);
    expect(matches(sword, { itemType: 'skill' })).toBe(false);
    expect(matches(sword, { attribute: 'DX' })).toBe(false);
    expect(matches(gcsSkill, { attribute: 'DX' })).toBe(true);
    expect(matches(gcsSkill, { attribute: 'IQ' })).toBe(false);
    expect(matches(technique, { attribute: 'DX' })).toBe(false);
    const perSkill = { type: 'skill', system: { ski: { type: 'SKILL', relativelevel: 'Per-1' } } };
    expect(matches(perSkill, { attribute: 'Per' })).toBe(true);
  });

  it('keeps skills with unrecorded difficulty and drops known mismatches', () => {
    expect(matches(gcaSkill, { difficulty: 'H' })).toBe(true);
    expect(matches(gcaSkill, { difficulty: 'E' })).toBe(false);
    expect(matches(spell, { difficulty: 'H' })).toBe(false);
    expect(matches(gcsSkill, { difficulty: 'H' })).toBe(true);
    expect(matches(sword, { difficulty: 'H' })).toBe(false);
  });

  it('describes every item type and says which data model the world uses', () => {
    const schema = gurpsItemSchema(false) as any;
    expect(Object.keys(schema.itemTypes)).toEqual([
      'equipment',
      'feature',
      'skill',
      'spell',
      'meleeAtk',
      'rangedAtk',
    ]);
    expect(schema.note).toContain('is off');
    expect((gurpsItemSchema(true) as any).note).toContain('is on');
  });
});
