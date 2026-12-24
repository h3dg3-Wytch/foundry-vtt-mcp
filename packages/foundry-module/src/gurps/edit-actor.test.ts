import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allGurpsEntries } from './character-reader.js';
import {
  addGurpsEntries,
  relativeLevelForPoints,
  removeGurpsEntries,
  updateGurpsActor,
  type GurpsEditContext,
} from './edit-actor.js';

const fixture = readFileSync(
  new URL('../../test-fixtures/gurps/test-subject.legacy.json', import.meta.url),
  'utf8'
);

function setPath(root: any, path: string, value: unknown): void {
  const keys = path.split('.');
  const last = keys.pop()!;
  const parent = keys.reduce((node, key) => (node[key] ??= {}), root);
  parent[last] = value;
}

const get = (root: any, path: string) => path.split('.').reduce((node, key) => node?.[key], root);

/** The Test Subject export with stand-ins for the GURPS actor methods the edits call. */
function makeActor(): any {
  const actor: any = JSON.parse(fixture);
  actor.id = 'actor-1';
  actor.items = [];
  actor.update = vi.fn(async (data: Record<string, unknown>) => {
    for (const [path, value] of Object.entries(data)) setPath(actor, path, structuredClone(value));
  });
  actor.updateParentOf = vi.fn(async () => undefined);
  actor.addTracker = vi.fn(async () => {
    const trackers = (actor.system.additionalresources.tracker ??= {});
    trackers[String(Object.keys(trackers).length).padStart(4, '0')] = { name: '' };
  });
  actor.removeTracker = vi.fn(async (path: string) => {
    const trackers = actor.system.additionalresources.tracker;
    delete trackers[path.split('.').at(-1)!];
    actor.system.additionalresources.tracker = Object.fromEntries(
      Object.values(trackers).map((t, i) => [String(i).padStart(4, '0'), t])
    );
  });
  // Like the system: remove the key, then close the gap it leaves.
  actor.deleteEntry = vi.fn(async (path: string) => {
    const at = path.lastIndexOf('.');
    const list = get(actor, path.slice(0, at));
    delete list[path.slice(at + 1)];
    const rest = Object.keys(list)
      .sort()
      .map(key => list[key]);
    for (const key of Object.keys(list)) delete list[key];
    rest.forEach((entry, i) => (list[String(i).padStart(5, '0')] = entry));
  });
  actor.addNewItemData = vi.fn(async (item: any) => {
    const id = `item-${actor.items.length + 1}`;
    actor.items.push({ id, ...item });
    const list = actor.system.equipment[item.system.carried ? 'carried' : 'other'];
    const key = String(Object.keys(list).length).padStart(5, '0');
    list[key] = { ...item.system.eqt, save: true, itemid: id };
    for (const attack of Object.values<any>(item.system.melee ?? {})) {
      const n = String(Object.keys(actor.system.melee).length).padStart(5, '0');
      actor.system.melee[n] = { ...attack, itemid: id };
    }
  });
  actor._findEqtkeyForId = (_key: string, id: string) => {
    const found = allGurpsEntries(actor, 'equipment').find(m => m.entry.itemid === id);
    return found && `system.${found.path}`;
  };
  return actor;
}

let actor: any;
let items: Record<string, any>;
let settings: Record<string, unknown>;
let context: GurpsEditContext;

beforeEach(() => {
  actor = makeActor();
  items = {};
  settings = {};
  context = {
    setting: key => settings[key],
    fromUuid: async uuid => items[uuid] ?? null,
    randomId: () => 'abc',
  };
});

const names = (category: any) => allGurpsEntries(actor, category).map(m => m.entry.name);

describe('relativeLevelForPoints', () => {
  it.each([
    ['E', 1, 0],
    ['A', 1, -1],
    ['H', 1, -2],
    ['VH', 1, -3],
    ['A', 2, 0],
    ['A', 3, 0],
    ['A', 4, 1],
    ['A', 7, 1],
    ['A', 8, 2],
    ['A', 12, 3],
    ['W', 3, -3],
    ['W', 24, 0],
  ])('%s with %i points is %i', (difficulty, points, expected) => {
    expect(relativeLevelForPoints(difficulty, points)).toBe(expected);
  });

  it('has no level below one point', () => {
    expect(relativeLevelForPoints('A', 0)).toBeUndefined();
    expect(relativeLevelForPoints('W', 2)).toBeUndefined();
  });
});

describe('addGurpsEntries', () => {
  it('works out a skill level from its attribute, difficulty and points', async () => {
    const dx = Number(actor.system.attributes.DX.import);
    const result: any = await addGurpsEntries(
      actor,
      [{ category: 'skills', name: 'Climbing', difficulty: 'DX/A', points: 4 }],
      context
    );

    const { id, level } = result.added[0];
    expect(level).toBe(dx + 1);
    expect(result.added[0].keptOnReimport).toBe(false);
    expect(get(actor.system, id)).toMatchObject({
      name: 'Climbing',
      import: dx + 1,
      relativelevel: 'DX+1',
      type: 'DX/A',
      points: 4,
      save: true,
    });
    expect(result.warnings.join(' ')).toMatch(/re-import removes "Climbing"/);
  });

  it('counts Magery for spells', async () => {
    const iq = Number(actor.system.attributes.IQ.import);
    const result: any = await addGurpsEntries(
      actor,
      [{ category: 'spells', name: 'Ignite Fire', difficulty: 'IQ/H', points: 1 }],
      context
    );
    expect(names('traits')).toContain('Magery 1');
    expect(result.added[0]).toMatchObject({
      level: iq - 1,
      levelFrom: 'IQ/H, 1 point, Magery 1',
    });
  });

  it('uses a given level over anything else, and warns when there is none', async () => {
    const dx = Number(actor.system.attributes.DX.import);
    const result: any = await addGurpsEntries(
      actor,
      [
        { category: 'skills', name: 'Dancing', difficulty: 'DX/A', points: 1, level: dx + 5 },
        { category: 'skills', name: 'Mystery' },
        { category: 'melee', name: 'Club', relativeLevel: 'DX-2', damage: '1d cr' },
      ],
      context
    );
    expect(result.added[0].level).toBe(dx + 5);
    expect(get(actor.system, result.added[0].id).relativelevel).toBe('DX+5');
    expect(result.added[1].level).toBeUndefined();
    expect(result.warnings.join(' ')).toMatch(/Mystery has no level/);
    expect(result.added[2].level).toBe(dx - 2);
  });

  it('re-levels a skill item for this actor instead of copying its level', async () => {
    const dx = Number(actor.system.attributes.DX.import);
    items['Compendium.p.Item.s'] = {
      name: 'Riding',
      type: 'skill',
      system: {
        ski: { name: 'Riding', type: 'SKILL', relativelevel: 'DX-1', import: 99, points: 1 },
      },
    };
    const result: any = await addGurpsEntries(actor, [{ uuid: 'Compendium.p.Item.s' }], context);
    expect(result.added[0]).toMatchObject({ category: 'skills', name: 'Riding', level: dx - 1 });

    const again: any = await addGurpsEntries(
      actor,
      [{ uuid: 'Compendium.p.Item.s', points: 8 }],
      context
    );
    expect(again.added[0].level).toBe(dx - 1);
    expect(again.warnings.join(' ')).toMatch(/difficulty is not recorded/);
    expect(again.warnings.join(' ')).toMatch(/already had an entry named "Riding"/);
  });

  it('adds the attack a trait item carries', async () => {
    items['Compendium.p.Item.t'] = {
      name: 'Claws',
      type: 'feature',
      system: {
        fea: { name: 'Claws', points: 8 },
        melee: { '00000': { name: 'Claws', mode: 'Punch', import: '12', damage: '1d cut' } },
        bonuses: 'DR+1',
      },
    };
    const result: any = await addGurpsEntries(actor, [{ uuid: 'Compendium.p.Item.t' }], context);
    expect(result.added.map((a: any) => a.category)).toEqual(['traits', 'melee']);
    expect(result.warnings.join(' ')).toMatch(/bonuses have no effect/);
    expect(result.warnings.join(' ')).toMatch(/level 12 was copied/);
  });

  it('adds equipment items through the system, with the count given', async () => {
    items['Compendium.p.Item.e'] = {
      _id: 'e',
      name: 'Mace',
      type: 'equipment',
      system: {
        eqt: { name: 'Mace', count: 1, weight: 5, cost: 50 },
        melee: { '00000': { name: 'Mace', import: '10' } },
        carried: true,
        equipped: true,
      },
    };
    const result: any = await addGurpsEntries(
      actor,
      [{ uuid: 'Compendium.p.Item.e', count: 2, equipped: false }],
      context
    );
    const sent = actor.addNewItemData.mock.calls[0][0];
    expect(sent).not.toHaveProperty('_id');
    expect(sent.system).toMatchObject({
      equipped: false,
      globalid: 'Compendium.p.Item.e',
      eqt: { count: 2 },
    });
    expect(result.added[0]).toMatchObject({ name: 'Mace', keptOnReimport: true });
    expect(result.added[0].alsoAdded).toHaveLength(1);
    expect(items['Compendium.p.Item.e'].system.eqt.count).toBe(1);
  });

  it('adds plain equipment and has the system sum its weight', async () => {
    const result: any = await addGurpsEntries(
      actor,
      [
        { category: 'equipment', name: 'Rope', count: 2, weight: 1.5, cost: 5 },
        { category: 'equipment', name: 'Statue', weight: 300, carried: false },
      ],
      context
    );
    const [rope, statue] = result.added;
    expect(rope.id).toMatch(/^equipment\.carried\./);
    expect(statue.id).toMatch(/^equipment\.other\./);
    expect(actor.updateParentOf).toHaveBeenCalledWith(`system.${rope.id}`, false);
    expect(result.load).toHaveProperty('carriedWeight');
  });

  it('warns when the weight calls for another encumbrance level', async () => {
    actor.system.eqtsummary = { eqtlbs: 100000 };
    const add = () =>
      addGurpsEntries(actor, [{ category: 'equipment', name: 'Anvil' }], context) as Promise<any>;
    expect((await add()).warnings.join(' ')).toMatch(/carried weight calls for level 4/);

    settings['automatic-encumbrance'] = true;
    expect((await add()).warnings.join(' ')).not.toMatch(/calls for level/);
  });

  it('writes nothing when any entry is wrong', async () => {
    const good = { category: 'traits', name: 'Luck', points: 15 } as const;
    items['Compendium.p.Item.x'] = { name: 'Thing', type: 'loot', system: {} };
    const bad = [
      {
        entry: { category: 'traits', name: 'X', damage: '1d' } as const,
        error: /"damage" does not/,
      },
      { entry: { uuid: 'nope' }, error: /No item found/ },
      { entry: { uuid: 'Compendium.p.Item.x' }, error: /not a GURPS item/ },
      {
        entry: { category: 'skills', name: 'X', relativeLevel: 'LUCK+1' } as const,
        error: /not a/,
      },
    ];
    for (const { entry, error } of bad) {
      await expect(addGurpsEntries(actor, [good, entry], context)).rejects.toThrow(error);
    }
    expect(actor.update).not.toHaveBeenCalled();
  });
});

describe('removeGurpsEntries', () => {
  it('removes several entries from one list, last first', async () => {
    const before = names('skills');
    const [first, , third] = before;
    const result: any = await removeGurpsEntries(
      actor,
      { entries: ['skills.00000', 'skills.00002'] },
      context
    );
    expect(result.removed.map((r: any) => r.name)).toEqual([third, first]);
    expect(names('skills')).toEqual(before.filter((_: string, i: number) => i !== 0 && i !== 2));
    expect(result.warnings.join(' ')).toMatch(/re-import brings it back/);
  });

  it('refuses partial and ambiguous names without removing anything', async () => {
    const data = (entries: string[]) => ({ entries });
    await expect(removeGurpsEntries(actor, data(['Stealt']), context)).rejects.toThrow(
      /Close matches: .*Stealth/
    );
    await expect(
      removeGurpsEntries(actor, data(['Stealth', 'Broadsword']), context)
    ).rejects.toThrow(/matches several entries/);
    expect(actor.deleteEntry).not.toHaveBeenCalled();
  });

  it('needs includeContents for a full container, open or folded', async () => {
    const pack = {
      name: 'Backpack',
      uuid: 'pack',
      contains: {},
      collapsed: { '00000': { name: 'Lantern', uuid: 'lantern', contains: {} } },
    };
    actor.system.equipment.carried['00090'] = pack;
    await expect(removeGurpsEntries(actor, { entries: ['Backpack'] }, context)).rejects.toThrow(
      /contains Lantern/
    );
    const result: any = await removeGurpsEntries(
      actor,
      { entries: ['Backpack', 'Lantern'], includeContents: true },
      context
    );
    expect(result.removed).toHaveLength(1);
    expect(result.removed[0]).toMatchObject({ name: 'Backpack', contents: ['Lantern'] });
  });

  it('points at the equipment when an attack belongs to it', async () => {
    actor.system.equipment.carried['00090'] = { name: 'Mace', itemid: 'i1', contains: {} };
    actor.system.melee['00090'] = { name: 'Mace swing', itemid: 'i1', contains: {} };
    await expect(removeGurpsEntries(actor, { entries: ['Mace swing'] }, context)).rejects.toThrow(
      /comes with the equipment "Mace"/
    );
  });

  it('restores parries the system rewrote with a bonus in them', async () => {
    const parries = () => Object.values<any>(actor.system.melee).map(m => m.parry);
    const before = parries();
    const remove = actor.deleteEntry.getMockImplementation();
    actor.deleteEntry.mockImplementation(async (path: string) => {
      await remove(path);
      for (const attack of Object.values<any>(actor.system.melee)) {
        if (Number(attack.parry)) attack.parry = String(Number(attack.parry) + 2);
      }
    });
    await removeGurpsEntries(actor, { entries: ['melee.00000', 'melee.00002'] }, context);
    expect(parries()).toEqual(before.filter((_, i) => i !== 0 && i !== 2));
  });

  it('says which imported attacks stay behind', async () => {
    const result: any = await removeGurpsEntries(
      actor,
      { entries: ['Broadsword'], category: 'equipment' },
      context
    );
    expect(result.warnings.join(' ')).toMatch(/Attacks named "Broadsword" are still on the sheet/);
  });
});

describe('updateGurpsActor', () => {
  it('writes attributes to import and says what is not recalculated', async () => {
    const result: any = await updateGurpsActor(actor, { attributes: { DX: 14, HP: 20 } }, context);
    expect(actor.update).toHaveBeenCalledWith({
      'system.attributes.DX.import': 14,
      'system.HP.max': 20,
    });
    expect(result.changes[0]).toMatchObject({ field: 'DX', to: 14 });
    expect(result.warnings.join(' ')).toMatch(/Dodge.*levels of \d+ skills? .*based on DX/);
    expect(result.warnings.join(' ')).toMatch(/re-import overwrites attributes/);
  });

  it('adds, changes and removes trackers', async () => {
    const tracker = () => actor.system.additionalresources.tracker;
    await updateGurpsActor(
      actor,
      {
        trackers: [
          { name: 'Mana', alias: 'MP', max: 12 },
          { name: 'Strain', isDamageTracker: true, max: 5 },
        ],
      },
      context
    );
    expect(tracker()['0000']).toMatchObject({ name: 'Mana', value: 12, max: 12, min: 0 });
    expect(tracker()['0001']).toMatchObject({ name: 'Strain', value: 0, max: 5 });

    await updateGurpsActor(
      actor,
      {
        trackers: [
          { name: 'Mana', remove: true },
          { name: 'strain', newName: 'Stress', max: 8 },
        ],
      },
      context
    );
    expect(Object.values(tracker())).toHaveLength(1);
    expect(tracker()['0000']).toMatchObject({ name: 'Stress', max: 8, value: 0 });
  });

  it('checks every tracker before writing', async () => {
    const run = (trackers: any[]) => updateGurpsActor(actor, { trackers }, context);
    await expect(
      run([
        { name: 'A', max: 3 },
        { name: 'B', remove: true },
      ])
    ).rejects.toThrow(/No tracker "B"/);
    await expect(run([{ name: 'A', max: 3, min: 5 }])).rejects.toThrow(/min is above max/);
    await expect(run([{ name: 'A', max: 3 }, { name: 'a' }])).rejects.toThrow(/listed twice/);
    await expect(run([{ name: 'A', max: 3, value: -1 }])).rejects.toThrow(/below its minimum/);
    expect(actor.addTracker).not.toHaveBeenCalled();
  });

  it('adds and rewrites notes, and sets the portrait', async () => {
    const count = Object.keys(actor.system.notes).length;
    const result: any = await updateGurpsActor(
      actor,
      {
        notes: [{ text: 'Owes a favor' }, { text: 'Rewritten', entry: 'notes.00000' }],
        portrait: 'art/face.webp',
      },
      context
    );
    expect(Object.keys(actor.system.notes)).toHaveLength(count + 1);
    expect(actor.system.notes['00000'].notes).toBe('Rewritten');
    expect(actor.img).toBe('art/face.webp');
    expect(result.warnings.join(' ')).toMatch(/goes back to its GCS text/);
  });
});
