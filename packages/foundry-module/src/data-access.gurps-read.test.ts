import { afterEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

function setupFoundry(options: { systemId?: string; useFoundryItems?: boolean } = {}) {
  const actor: any = {
    id: 'actor-1',
    name: 'Obeth Herinckx',
    type: 'character',
    system: { skills: { '00000': { name: 'Broadsword', import: '12' } } },
    effects: [{ name: 'GURPS.status.Stunned', statuses: new Set(['stun']) }],
  };
  const actors = Object.assign([actor], {
    get: (id: string) => (id === actor.id ? actor : undefined),
    getName: (name: string) => (name === actor.name ? actor : undefined),
  });
  vi.stubGlobal('Hooks', { on: vi.fn(() => 1), off: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    world: { id: 'world-1' },
    system: { id: options.systemId ?? 'gurps' },
    user: { id: 'gm', name: 'Gamemaster', isGM: true },
    actors,
    scenes: [],
    i18n: { localize: (key: string) => (key === 'GURPS.status.Stunned' ? 'Stunned' : key) },
    settings: {
      get: (_module: string, key: string) =>
        key === 'use-foundry-items' ? (options.useFoundryItems ?? false) : undefined,
    },
  });
  return new FoundryDataAccess();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GURPS read tools: system checks', () => {
  const readBoth = (dataAccess: FoundryDataAccess) =>
    Promise.all([
      dataAccess.gurpsGetCharacter({ actor: 'Obeth Herinckx' }),
      dataAccess.gurpsGetEntry({ actor: 'Obeth Herinckx', entry: 'Broadsword' }),
    ]);

  it('refuses both tools outside the GURPS system', async () => {
    for (const result of await readBoth(setupFoundry({ systemId: 'dnd5e' }))) {
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/requires the GURPS system \(current: "dnd5e"\)/);
    }
  });

  it('refuses both tools when the world uses Foundry items', async () => {
    for (const result of await readBoth(setupFoundry({ useFoundryItems: true }))) {
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/does not support the "Use Foundry Items"/);
    }
  });

  it('reads a GURPS actor, with localized condition names', async () => {
    const [character, entry] = await readBoth(setupFoundry());

    expect(character.success).toBe(true);
    expect(character.character.conditions).toEqual([{ id: 'stun', name: 'Stunned' }]);
    expect(entry.matches).toHaveLength(1);
  });
});
