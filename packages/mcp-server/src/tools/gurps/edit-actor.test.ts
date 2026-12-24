import { describe, expect, it, vi } from 'vitest';
import { GurpsEditTools } from './edit-actor.js';

function makeTools(queryImpl?: () => unknown) {
  const query = vi.fn(queryImpl ?? (async () => ({ success: true })));
  const logger: any = { info: vi.fn(), error: vi.fn(), child: () => logger };
  const tools = new GurpsEditTools({ foundryClient: { query } as any, logger });
  return { tools, query };
}

describe('GurpsEditTools', () => {
  it('defines the three edit tools', () => {
    expect(
      makeTools()
        .tools.getToolDefinitions()
        .map(d => d.name)
    ).toEqual(['gurps-update-actor', 'gurps-add-entries', 'gurps-remove-entries']);
  });

  it('forwards valid calls to the bridge', async () => {
    const { tools, query } = makeTools();
    const update = { actor: 'A', trackers: [{ name: 'Mana', max: 12 }] };
    const add = {
      actor: 'A',
      entries: [{ category: 'skills', name: 'Climbing', difficulty: 'DX/A', points: 1 }],
    };
    const remove = { actor: 'A', entries: ['skills.00001'] };

    await tools.handleUpdateActor(update);
    await tools.handleAddEntries(add);
    await tools.handleRemoveEntries(remove);

    expect(query.mock.calls).toEqual([
      ['foundry-mcp-bridge.gurpsUpdateActor', update],
      ['foundry-mcp-bridge.gurpsAddEntries', add],
      ['foundry-mcp-bridge.gurpsRemoveEntries', remove],
    ]);
  });

  it.each([
    [{ actor: 'A' }, /give attributes, trackers, notes or portrait/],
    [{ actor: 'A', attributes: {} }, /give attributes/],
    [{ actor: 'A', attributes: { Luck: 3 } }, /Luck/],
    [{ actor: 'A', trackers: [{ name: 'M', remove: true, max: 3 }] }, /remove goes with name only/],
    [{ actor: 'A', trackers: [{ name: 'M', min: 3, max: 1 }] }, /min is above max/],
  ])('refuses update %j', async (args, error) => {
    const { tools, query } = makeTools();
    expect(((await tools.handleUpdateActor(args)) as any).error).toMatch(error);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    [{ category: 'skills' }, /give uuid, or category and name/],
    [{ category: 'skills', name: 'X', difficulty: 'DX' }, /difficulty must look like/],
    [{ category: 'equipment', name: 'X', cost: 'lots' }, /cost of equipment must be a number/],
    [{ category: 'notes', name: 'X' }, /category/],
    [{ category: 'traits', name: 'X', bogus: 1 }, /bogus/],
  ])('refuses entry %j', async (entry, error) => {
    const { tools, query } = makeTools();
    const result: any = await tools.handleAddEntries({ actor: 'A', entries: [entry] });
    expect(result.error).toMatch(error);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns bridge errors as a failed result', async () => {
    const { tools } = makeTools(async () => {
      throw new Error('Foundry not connected');
    });
    expect(await tools.handleRemoveEntries({ actor: 'A', entries: ['X'] })).toEqual({
      success: false,
      error: 'Foundry not connected',
    });
  });
});
