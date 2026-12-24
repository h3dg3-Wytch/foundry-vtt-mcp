import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GurpsAdapter } from './adapter.js';
import { SystemRegistry } from '../system-registry.js';
import { CompendiumTools } from '../../tools/compendium.js';
import { ActorManagementTools } from '../../tools/actor-management.js';
import { clearSystemCache } from '../../utils/system-detection.js';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../foundry-module/test-fixtures/gurps/${name}`, import.meta.url),
      'utf8'
    )
  );

const logger: any = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  child: () => logger,
};

const adapter = new GurpsAdapter();

describe('GurpsAdapter', () => {
  it('handles only the gurps system', () => {
    expect(adapter.canHandle('gurps')).toBe(true);
    expect(adapter.canHandle('dnd5e')).toBe(false);
  });

  it('extracts attributes and pools from a real character', () => {
    const actor = fixture('test-subject.legacy.json');
    // The system derives each value from its import on load; saved files hold only the import.
    for (const attr of Object.values<any>(actor.system.attributes)) attr.value = attr.import;
    const stats = adapter.extractCharacterStats(actor);
    expect(stats.attributes).toEqual({ ST: 12, DX: 13, IQ: 11, HT: 12, WILL: 12, PER: 12 });
    expect(stats.fatiguePoints).toEqual({ current: 10, max: 12 });
    expect(stats.basicSpeed).toBe(6.25);
    expect(adapter.extractBasicInfo(actor)).toEqual({ hitPoints: { current: 11, max: 14 } });
  });

  it('survives an actor with no system data', () => {
    expect(adapter.extractCharacterStats({}).attributes).toEqual({});
    expect(adapter.extractBasicInfo({})).toEqual({});
  });

  it('inlines the filled-in fields of an item', () => {
    const item = { type: 'equipment', system: { eqt: { weight: 3, cost: 500, notes: '' } } };
    expect(adapter.formatItemDetails(item)).toEqual({ weight: 3, cost: 500 });
    expect(adapter.formatItemDetails({ type: 'loot', system: {} })).toEqual({});
  });
});

describe('generic tools in a GURPS world', () => {
  const query = vi.fn();
  const systemRegistry = new SystemRegistry(logger);
  systemRegistry.register(adapter);
  const options = { foundryClient: { query } as any, logger, systemRegistry };

  beforeEach(() => {
    clearSystemCache();
    query.mockReset();
  });

  it('search-compendium passes GURPS filters through and shows details', async () => {
    query.mockImplementation((name: string) =>
      Promise.resolve(
        name.endsWith('getWorldInfo')
          ? { system: { id: 'gurps' } }
          : [
              {
                id: 'b',
                name: 'Broadsword',
                type: 'skill',
                pack: 'world.basic',
                packLabel: 'Basic Set',
                details: { attribute: 'DX' },
              },
            ]
      )
    );
    const filters = { itemType: 'skill', attribute: 'DX', difficulty: 'A' };
    const result = await new CompendiumTools(options).handleSearchCompendium({
      query: 'broadsword',
      filters,
    });

    expect(query).toHaveBeenCalledWith(
      'foundry-mcp-bridge.searchCompendium',
      expect.objectContaining({ filters })
    );
    expect(result.gameSystem).toBe('gurps');
    expect(result.filterDescription).toBe('skill, attribute DX, difficulty A');
    expect(result.results[0].details).toEqual({ attribute: 'DX' });
  });

  it('manage-actors describe returns the GURPS schema', async () => {
    query.mockResolvedValue({ system: { id: 'gurps' } });
    const result = await new ActorManagementTools(options).handleManageActors({
      action: 'describe',
    });
    expect(result.schema).toContain('ACTOR TYPES: character, enemy');
  });
});
