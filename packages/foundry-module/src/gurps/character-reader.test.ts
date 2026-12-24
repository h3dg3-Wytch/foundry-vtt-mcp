import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findGurpsEntries, summarizeGurpsActor } from './character-reader.js';

/**
 * Load saved actor data and derive values the way GurpsActor._initializeStartingValues
 * does on load (attribute value and list levels come from `import`). The saved files hold
 * source data only; the live actor the bridge reads has been through this step.
 */
function fixture(name: string): any {
  const url = new URL(`../../test-fixtures/gurps/${name}.legacy.json`, import.meta.url);
  const actor = JSON.parse(readFileSync(url, 'utf8'));
  const system = actor.system;
  for (const attr of Object.values(system.attributes)) attr.value = Number(attr.import);
  const setLevels = (list: any) => {
    for (const entry of Object.values(list ?? {})) {
      if (entry.import) entry.level = Number(entry.import);
      setLevels(entry.contains);
    }
  };
  ['skills', 'spells', 'melee', 'ranged'].forEach(key => setLevels(system[key]));
  return actor;
}

const subject = fixture('test-subject');
const bandit = fixture('test-bandit');
const obeth = fixture('obeth-herinckx');

describe('summarizeGurpsActor', () => {
  it('reads attributes, pools and derived values', () => {
    const summary = summarizeGurpsActor(subject);

    expect(summary.name).toBe('Test Subject');
    expect(summary.type).toBe('character');
    expect(summary.attributes).toEqual({ ST: 12, DX: 13, IQ: 11, HT: 12, WILL: 12, PER: 12 });
    expect(summary.pools).toEqual({ HP: { value: 11, max: 14 }, FP: { value: 10, max: 12 } });
    expect(summary.basicSpeed).toBe(6.25);
    expect(summary.damage).toEqual({ thrust: '1d-1', swing: '1d+2' });
    expect(summary.totalPoints).toBe(150);
  });

  it('flattens nested traits and records their container', () => {
    const { traits } = summarizeGurpsActor(subject);

    expect(traits).toContainEqual({ name: 'Magery 1', points: 15 });
    expect(traits).toContainEqual({ name: 'Bad Temper', points: -10, container: 'Background' });
    expect(traits).toContainEqual({ name: 'Distractible', points: -1, container: 'Background' });
  });

  it('lists skills with levels, including specialties and techniques', () => {
    const { skills } = summarizeGurpsActor(subject);

    expect(skills).toHaveLength(11);
    expect(skills).toContainEqual({ name: 'Guns/TL3 (Pistol)', level: 13, relative: 'DX+0' });
    expect(skills).toContainEqual({ name: 'Arm Lock (Wrestling)', level: 13, relative: '+1' });
  });

  it('lists every melee mode and ranged attack', () => {
    const { melee, ranged } = summarizeGurpsActor(subject);

    expect(melee).toContainEqual({
      name: 'Broadsword',
      mode: 'Swung',
      level: 12,
      damage: '1d+3 cut',
      reach: '1',
      parry: '10',
    });
    expect(ranged?.map(r => r.name)).toEqual(['Fireball', 'Regular Bow']);
  });

  it('separates carried and other equipment and keeps containers', () => {
    const { equipment } = summarizeGurpsActor(subject);

    expect(equipment).toContainEqual({
      name: 'Matches, Waterproof',
      count: 1,
      weight: expect.any(Number),
      equipped: true,
      carried: true,
      container: 'Backpack, Small',
    });
    expect(equipment).toContainEqual(expect.objectContaining({ name: 'Arrow', count: 12 }));
    expect(equipment).toContainEqual(
      expect.objectContaining({ name: 'Spare Clothes', carried: false })
    );
  });

  it('includes hit locations, reactions and an empty tracker list', () => {
    const summary = summarizeGurpsActor(subject);

    expect(summary.hitLocations).toContainEqual(
      expect.objectContaining({ where: 'Skull', roll: '3-4', penalty: -7 })
    );
    expect(summary.reactions?.some(r => r.startsWith('+1 from others'))).toBe(true);
    expect(summary.trackers).toEqual([]);
  });

  it('reads an enemy and a near-empty default character', () => {
    expect(summarizeGurpsActor(bandit)).toMatchObject({ name: 'Test Bandit', type: 'enemy' });
    expect(summarizeGurpsActor(obeth).skills).toEqual([]);
  });

  it('reads trackers when present', () => {
    const actor = structuredClone(obeth);
    actor.system.additionalresources.tracker = {
      '00000': { name: 'Personal Motes', alias: 'PM', value: 7, max: 10, min: 0 },
    };

    expect(summarizeGurpsActor(actor).trackers).toEqual([
      { name: 'Personal Motes', alias: 'PM', value: 7, max: 10, min: 0 },
    ]);
  });

  it('reports active conditions and the maneuver, but not the posture effect', () => {
    const actor = structuredClone(obeth);
    // A live actor holds effects in a Collection, whose iterator yields documents, and
    // statuses in a Set.
    actor.effects = new Set([
      { name: 'GURPS.status.Stunned', statuses: new Set(['stun']), flags: {} },
      {
        name: 'Prone',
        statuses: new Set(['prone']),
        flags: { gurps: { effect: { type: 'posture' } } },
      },
      {
        name: 'All-Out Attack (Double)',
        statuses: new Set(['maneuver']),
        flags: { gurps: { name: 'aoa_double', statusId: 'maneuver' } },
      },
      { name: 'Reeling', disabled: true, statuses: new Set(['reeling']) },
      { name: 'Blessed', statuses: new Set() },
    ]);
    const localize = (key: string) => (key === 'GURPS.status.Stunned' ? 'Stunned' : key);

    const summary = summarizeGurpsActor(actor, localize);
    expect(summary.conditions).toEqual([{ id: 'stun', name: 'Stunned' }, { name: 'Blessed' }]);
    expect(summary.maneuver).toBe('All-Out Attack (Double)');
  });

  it('gives an empty condition list and no maneuver when nothing is active', () => {
    const summary = summarizeGurpsActor(subject);
    expect(summary.conditions).toEqual([]);
    expect(summary).not.toHaveProperty('maneuver');
  });

  it('reports the stored encumbrance level next to the live carried weight', () => {
    // Live check: automatic encumbrance is off, so the level stays 0 at 34.25 lb carried.
    const actor = structuredClone(subject);
    actor.system.eqtsummary = { eqtlbs: 34.25 };

    expect(summarizeGurpsActor(actor).encumbrance).toEqual({
      level: 0,
      move: 6,
      dodge: 10,
      maxWeight: '29 lb',
      carriedWeight: 34.25,
    });
    const arrows = summarizeGurpsActor(actor).equipment?.find(e => e.name === 'Arrow');
    expect(arrows?.weight).toBe(0.1);
  });
});

describe('findGurpsEntries', () => {
  it('returns every exact name match across lists', () => {
    const matches = findGurpsEntries(subject, 'broadsword');

    expect(matches.map(m => m.category).sort()).toEqual(['equipment', 'melee', 'melee', 'skills']);
  });

  it('limits the search to one category', () => {
    const [match, ...rest] = findGurpsEntries(subject, 'Broadsword', 'skills');

    expect(rest).toHaveLength(0);
    expect(match.entry.relativelevel).toBe('DX-1');
  });

  it('falls back to a partial match and returns the full entry', () => {
    const [match] = findGurpsEntries(subject, 'hard to kill');

    expect(match.category).toBe('traits');
    expect(match.entry.notes).toBe('Roll [HT+1] to stay alive');
  });

  it('finds nested entries by path and reports the container', () => {
    const [byName] = findGurpsEntries(subject, 'Bad Temper');
    const [byPath] = findGurpsEntries(subject, byName.path);

    expect(byName.container).toBe('Background');
    expect(byPath.entry.name).toBe('Bad Temper');
  });

  it('returns nothing for an unknown name', () => {
    expect(findGurpsEntries(subject, 'Unobtainium')).toEqual([]);
  });
});
