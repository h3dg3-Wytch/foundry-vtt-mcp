import { describe, it, expect, vi } from 'vitest';
import { GurpsCharacterTools } from './get-character.js';

function makeTools(queryImpl?: (method: string, data: any) => unknown) {
  const query = vi.fn(queryImpl ?? (async () => ({ success: true })));
  const logger: any = { info: vi.fn(), error: vi.fn(), child: () => logger };
  const foundryClient: any = { query };
  const tools = new GurpsCharacterTools({ foundryClient, logger });
  return { tools, query };
}

describe('GurpsCharacterTools.getToolDefinitions', () => {
  it('defines both read tools', () => {
    const names = makeTools()
      .tools.getToolDefinitions()
      .map(d => d.name);
    expect(names).toEqual(['gurps-get-character', 'gurps-get-entry']);
  });
});

describe('GurpsCharacterTools.handleGetCharacter', () => {
  it('forwards the actor to the bridge', async () => {
    const { tools, query } = makeTools();

    await tools.handleGetCharacter({ actor: 'Test Subject' });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsGetCharacter', {
      actor: 'Test Subject',
    });
  });

  it('rejects a missing actor without calling the bridge', async () => {
    const { tools, query } = makeTools();

    const result = await tools.handleGetCharacter({});

    expect(result).toMatchObject({ success: false });
    expect(query).not.toHaveBeenCalled();
  });

  it('returns bridge errors as a failed result', async () => {
    const { tools } = makeTools(async () => {
      throw new Error('Foundry not connected');
    });

    expect(await tools.handleGetCharacter({ actor: 'X' })).toEqual({
      success: false,
      error: 'Foundry not connected',
    });
  });
});

describe('GurpsCharacterTools.handleGetEntry', () => {
  it('forwards actor, entry and category', async () => {
    const { tools, query } = makeTools();

    await tools.handleGetEntry({ actor: 'Test Subject', entry: 'Broadsword', category: 'skills' });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsGetEntry', {
      actor: 'Test Subject',
      entry: 'Broadsword',
      category: 'skills',
    });
  });

  it('rejects an unknown category', async () => {
    const { tools, query } = makeTools();

    const result = await tools.handleGetEntry({ actor: 'A', entry: 'B', category: 'powers' });

    expect(result).toMatchObject({ success: false });
    expect(query).not.toHaveBeenCalled();
  });
});
