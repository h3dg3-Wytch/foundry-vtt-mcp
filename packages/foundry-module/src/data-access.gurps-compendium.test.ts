/** search-compendium with GURPS item filters, against stubbed packs. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

const entries = [
  { _id: 'a', name: 'Broadsword', type: 'equipment', system: { eqt: { cost: 500, weight: 3 } } },
  {
    _id: 'b',
    name: 'Broadsword',
    type: 'skill',
    system: { ski: { type: 'DX/A', relativelevel: 'DX-1' } },
  },
];

function stub(systemId: string) {
  const getIndex = vi.fn().mockResolvedValue(new Map(entries.map(e => [e._id, e])));
  const pack = { metadata: { id: 'world.basic', label: 'Basic Set', type: 'Item' }, getIndex };
  vi.stubGlobal('game', {
    system: { id: systemId },
    settings: { get: () => false },
    packs: new Map([['world.basic', pack]]),
  });
  return { getIndex, access: Object.create(FoundryDataAccess.prototype) as FoundryDataAccess };
}

afterEach(() => vi.unstubAllGlobals());

describe('searchCompendium in a GURPS world', () => {
  it('filters on item data and returns the key facts', async () => {
    const { access, getIndex } = stub('gurps');
    const skills = await access.searchCompendium('broadsword', undefined, {
      attribute: 'DX',
      difficulty: 'A',
    });
    expect(skills.map(r => r.id)).toEqual(['b']);
    expect(skills[0].details).toEqual({ attribute: 'DX', difficulty: 'A' });
    expect(getIndex.mock.calls[0][0].fields).toContain('system.ski.relativelevel');

    const gear = await access.searchCompendium('broadsword', 'Item', { itemType: 'equipment' });
    expect(gear.map(r => r.details)).toEqual([{ cost: 500, weight: 3 }]);
  });

  it('leaves other systems unchanged', async () => {
    const { access, getIndex } = stub('dnd5e');
    const results = await access.searchCompendium('broadsword');
    expect(results).toHaveLength(2);
    expect(results[0]).not.toHaveProperty('details');
    expect(getIndex).toHaveBeenCalledWith({ fields: ['name', 'img', 'type'] });
  });

  it('describes GURPS items', () => {
    expect(stub('gurps').access.getSystemSchema().system).toBe('gurps');
    expect(stub('gurps').access.getSystemSchema().itemTypes).toHaveProperty('skill');
  });
});
