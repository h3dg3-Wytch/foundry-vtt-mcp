import { afterEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

function setupFoundry(options: { systemId?: string; allowWriteOperations?: boolean } = {}) {
  const actor: any = {
    id: 'actor-1',
    name: 'Obeth Herinckx',
    system: {
      HP: { value: 10, max: 10 },
      FP: { value: 10, max: 10 },
      additionalresources: {
        tracker: {
          '0000': { name: 'Peripheral Motes', alias: 'PrM', value: 0, min: 0, max: 0 },
          '0001': { name: 'Personal Motes', alias: 'PM', value: 5, min: 0, max: 13 },
        },
      },
    },
    update: vi.fn(async () => actor),
  };
  const actors = Object.assign([actor], {
    get: (id: string) => (id === actor.id ? actor : undefined),
    getName: (name: string) => (name === actor.name ? actor : undefined),
  });
  const create = vi.fn(async (data: any) => ({ id: 'msg-1', ...data }));

  vi.stubGlobal('Hooks', { on: vi.fn(() => 1), off: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    world: { id: 'world-1' },
    system: { id: options.systemId ?? 'gurps' },
    user: { id: 'gm', name: 'Gamemaster', isGM: true },
    actors,
    scenes: [],
    users: [
      { id: 'gm', name: 'Gamemaster', isGM: true },
      { id: 'user-2', name: 'Catterick', isGM: false },
    ],
    settings: {
      get: (_module: string, key: string) =>
        key === 'allowWriteOperations' ? (options.allowWriteOperations ?? true) : undefined,
    },
  });
  vi.stubGlobal('canvas', { scene: null });
  vi.stubGlobal('ChatMessage', { create, getSpeaker: vi.fn(() => ({ alias: 'Gamemaster' })) });
  vi.stubGlobal('GURPS', {
    parselink: (otf: string) => (otf === 'nonsense' ? {} : { action: { type: 'test' } }),
  });

  return { dataAccess: new FoundryDataAccess(), actor, create };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GURPS play actions: system and permission checks', () => {
  it('refuses every tool outside the GURPS system', async () => {
    const { dataAccess } = setupFoundry({ systemId: 'dnd5e' });

    const results = await Promise.all([
      dataAccess.gurpsRoll({ actor: 'Obeth Herinckx', formula: 'HT' }),
      dataAccess.gurpsRequestRoll({ formula: 'Per', isPublic: true }),
      dataAccess.gurpsApplyDamage({ target: 'Obeth Herinckx', damage: 3, damageType: 'cr' }),
      dataAccess.gurpsAdjustPools({ actor: 'Obeth Herinckx', pool: 'HP', change: -1 }),
      dataAccess.gurpsUpdateActor({ actor: 'Obeth Herinckx', attributes: { ST: 11 } }),
      dataAccess.gurpsAddEntries({
        actor: 'Obeth Herinckx',
        entries: [{ category: 'traits', name: 'Luck' }],
      }),
      dataAccess.gurpsRemoveEntries({ actor: 'Obeth Herinckx', entries: ['Luck'] }),
    ]);

    for (const result of results) {
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/requires the GURPS system \(current: "dnd5e"\)/);
    }
  });

  it('refuses writes when write operations are off', async () => {
    const { dataAccess, actor } = setupFoundry({ allowWriteOperations: false });

    await expect(
      dataAccess.gurpsAdjustPools({ actor: 'Obeth Herinckx', pool: 'HP', change: -1 })
    ).rejects.toThrow(/disabled in module settings/);
    await expect(
      dataAccess.gurpsUpdateActor({ actor: 'Obeth Herinckx', attributes: { ST: 11 } })
    ).rejects.toThrow(/disabled in module settings/);
    expect(actor.update).not.toHaveBeenCalled();
  });

  it('rejects a formula the system cannot parse', async () => {
    const { dataAccess } = setupFoundry();

    const result = await dataAccess.gurpsRoll({ actor: 'Obeth Herinckx', formula: '[nonsense]' });

    expect(result).toEqual({
      success: false,
      error: '"[nonsense]" is not a GURPS On-the-Fly roll formula',
    });
  });
});

describe('gurpsAdjustPools', () => {
  it('updates HP with a flat key and reports thresholds', async () => {
    const { dataAccess, actor } = setupFoundry();

    const result = await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'hp',
      change: -10,
    });

    expect(actor.update).toHaveBeenCalledWith({ 'system.HP.value': 0 });
    expect(result).toMatchObject({ success: true, pool: 'HP', before: 10, after: 0, max: 10 });
    expect(result.notes).toContain('0 HP or less: HT roll each turn or fall unconscious');
  });

  it('spends from a tracker found by alias', async () => {
    const { dataAccess, actor } = setupFoundry();

    const result = await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'PM',
      change: -3,
    });

    expect(actor.update).toHaveBeenCalledWith({
      'system.additionalresources.tracker.0001.value': 2,
    });
    expect(result).toMatchObject({ success: true, pool: 'Personal Motes', before: 5, after: 2 });
  });

  it('refuses to spend below zero', async () => {
    const { dataAccess, actor } = setupFoundry();

    const result = await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'Personal Motes',
      change: -6,
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/below its minimum of 0/);
    expect(actor.update).not.toHaveBeenCalled();
  });

  it('sets a tracker max and value together', async () => {
    const { dataAccess, actor } = setupFoundry();

    await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'Peripheral Motes',
      set: 33,
      max: 33,
    });

    expect(actor.update).toHaveBeenCalledWith({
      'system.additionalresources.tracker.0000.value': 33,
      'system.additionalresources.tracker.0000.max': 33,
    });
  });

  it('refuses to change HP max', async () => {
    const { dataAccess } = setupFoundry();

    const result = await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'HP',
      max: 20,
    });

    expect(result.error).toMatch(/change it in GCS/);
  });

  it('lists the pools when the name is unknown', async () => {
    const { dataAccess } = setupFoundry();

    const result = await dataAccess.gurpsAdjustPools({
      actor: 'Obeth Herinckx',
      pool: 'Anima',
      change: 1,
    });

    expect(result.error).toBe(
      'No pool "Anima" on Obeth Herinckx. Pools: HP, FP, Peripheral Motes, Personal Motes'
    );
  });
});

describe('gurpsRequestRoll', () => {
  it('whispers a private request to the player and the GM', async () => {
    const { dataAccess, create } = setupFoundry();

    const result = await dataAccess.gurpsRequestRoll({
      formula: '[Per]',
      label: 'Notice [the] ambush',
      players: ['catterick'],
      isPublic: false,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        content: '<p>Notice the ambush</p><p>[Per]</p>',
        whisper: ['user-2', 'gm'],
      })
    );
    expect(result).toMatchObject({ success: true, sentTo: ['Catterick'] });
  });

  it('needs a player for a private request', async () => {
    const { dataAccess, create } = setupFoundry();

    const result = await dataAccess.gurpsRequestRoll({ formula: 'Per', isPublic: false });

    expect(result.success).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('gurpsApplyDamage', () => {
  /** Creates its card the way the GURPS dialog does: after a render it does not await. */
  function stubDamageDialog(create: any) {
    class ApplyDamageDialog {
      options = { template: 'dialog.hbs' };
      _calculator = {
        resource: [{ value: 10, max: 10 }, 'system.HP'],
        resourceType: 'HP',
        pointsToApply: 4,
        effects: [],
      };
      constructor(
        public actor: any,
        public damageData: any[]
      ) {}
      getData() {
        return {};
      }
      async _renderTemplate() {
        return 'card';
      }
      async resolveInjury(_keepOpen: boolean, _injury: number, _public: boolean, math: any) {
        void this._renderTemplate().then(content => {
          const chat = (globalThis as any).ChatMessage;
          create({ speaker: chat.getSpeaker(), content, math });
        });
      }
    }
    vi.stubGlobal('GURPS', { ApplyDamageDialog });
  }

  function setupDamage() {
    const foundryStub = setupFoundry();
    // The GM has an unrelated token selected.
    const getSpeaker = vi.fn((options?: any) => ({
      alias: options?.actor?.name ?? 'Selected Token',
    }));
    vi.stubGlobal('ChatMessage', { create: foundryStub.create, getSpeaker });
    vi.stubGlobal('foundry', {
      applications: { handlebars: { renderTemplate: vi.fn(async () => '<html>') } },
    });
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return { querySelector: () => ({ innerHTML: '<b>math</b>' }) };
        }
      }
    );
    stubDamageDialog(foundryStub.create);
    return { ...foundryStub, getSpeaker };
  }

  const hit = { target: 'Obeth Herinckx', damage: 5, damageType: 'cut' };
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  it('names the GM, not the selected token, when no attacker is given', async () => {
    const { dataAccess, create, getSpeaker } = setupDamage();

    const result = await dataAccess.gurpsApplyDamage(hit);
    await flush();

    expect(result).toMatchObject({ success: true, injury: 4, before: 10, after: 6 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].speaker).toMatchObject({ alias: 'Gamemaster', token: null });
    expect((globalThis as any).ChatMessage.getSpeaker).toBe(getSpeaker);
  });

  it('names the attacker when one is given', async () => {
    const { dataAccess, create } = setupDamage();

    await dataAccess.gurpsApplyDamage({ ...hit, attacker: 'Obeth Herinckx' });
    await flush();

    expect(create.mock.calls[0][0].speaker.alias).toBe('Obeth Herinckx');
  });

  it('passes the results table on, and still applies damage without it', async () => {
    const { dataAccess, create } = setupDamage();
    await dataAccess.gurpsApplyDamage(hit);
    await flush();
    expect(create.mock.calls[0][0].math).toBe('<b>math</b>');

    vi.stubGlobal('foundry', {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await dataAccess.gurpsApplyDamage(hit);
    await flush();
    expect(result.success).toBe(true);
    expect(create.mock.calls[1][0].math).toBeNull();
  });
});
