import { describe, expect, it, vi } from 'vitest';
import { MythicTools } from './mythic.js';

function makeTools(query = vi.fn(async (): Promise<any> => ({ success: true }))) {
  const logger: any = { error: vi.fn(), child: () => logger };
  return { tools: new MythicTools({ foundryClient: { query } as any, logger }), query };
}

describe('Mythic tools', () => {
  it('sends each request to its own query', async () => {
    const { tools, query } = makeTools();
    await tools.handleFateQuestion({ question: ' Is it locked? ', odds: 'likely' });
    await tools.handleRoll({ table: 'gods' });
    await tools.handleChaos(undefined);
    expect(query.mock.calls).toEqual([
      ['foundry-mcp-bridge.mythicFateQuestion', { question: 'Is it locked?', odds: 'likely' }],
      ['foundry-mcp-bridge.mythicRoll', { table: 'gods' }],
      ['foundry-mcp-bridge.mythicChaos', {}],
    ]);
  });

  it('refuses bad arguments without contacting Foundry', async () => {
    const { tools, query } = makeTools();
    const results: any[] = [
      await tools.handleFateQuestion({ question: 'Is it?' }),
      await tools.handleFateQuestion({ odds: 'maybe' }),
      await tools.handleRoll({ table: 'dragons' }),
      await tools.handleRoll({ table: 'gods', context: 'x' }),
      await tools.handleChaos({ change: 'reset' }),
    ];
    for (const result of results) expect(result.error).toMatch(/Invalid arguments/);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns a connection failure as an error', async () => {
    const { tools } = makeTools(vi.fn(async () => Promise.reject(new Error('not connected'))));
    expect(await tools.handleChaos({})).toEqual({ success: false, error: 'not connected' });
  });
});
