import { describe, it, expect, vi } from 'vitest';
import { GurpsPlayActionTools } from './play-actions.js';

function makeTools(queryImpl?: (method: string, data: any) => unknown) {
  const query = vi.fn(queryImpl ?? (async () => ({ success: true })));
  const logger: any = { info: vi.fn(), error: vi.fn(), child: () => logger };
  const foundryClient: any = { query };
  const tools = new GurpsPlayActionTools({ foundryClient, logger });
  return { tools, query };
}

describe('GurpsPlayActionTools.getToolDefinitions', () => {
  it('defines the four play-action tools', () => {
    const names = makeTools()
      .tools.getToolDefinitions()
      .map(d => d.name);
    expect(names).toEqual([
      'gurps-roll',
      'gurps-request-roll',
      'gurps-apply-damage',
      'gurps-adjust-pools',
    ]);
  });
});

describe('gurps-roll', () => {
  it('forwards a roll to the bridge', async () => {
    const { tools, query } = makeTools();

    await tools.handleRoll({ actor: 'Test Subject', formula: '[S:Broadsword]', modifier: -2 });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsRoll', {
      actor: 'Test Subject',
      formula: '[S:Broadsword]',
      modifier: -2,
    });
  });

  it('rejects a missing formula and unknown keys', async () => {
    const { tools, query } = makeTools();

    expect(await tools.handleRoll({ actor: 'X' })).toMatchObject({ success: false });
    expect(await tools.handleRoll({ actor: 'X', formula: 'HT', bonus: 2 })).toMatchObject({
      success: false,
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('returns bridge errors as a failed result', async () => {
    const { tools } = makeTools(async () => {
      throw new Error('Foundry not connected');
    });

    expect(await tools.handleRoll({ actor: 'X', formula: 'HT' })).toEqual({
      success: false,
      error: 'Foundry not connected',
    });
  });
});

describe('gurps-request-roll', () => {
  it('asks for visibility when it is missing', async () => {
    const { tools, query } = makeTools();

    const result = await tools.handleRequestRoll({ formula: 'Per' });

    expect(result).toMatchObject({ success: false });
    expect(result.error).toMatch(/PUBLIC.*PRIVATE/);
    expect(query).not.toHaveBeenCalled();
  });

  it('forwards without the confirmation flag', async () => {
    const { tools, query } = makeTools();

    await tools.handleRequestRoll({
      formula: 'Per',
      label: 'Notice the ambush',
      isPublic: true,
      userConfirmedVisibility: true,
    });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsRequestRoll', {
      formula: 'Per',
      label: 'Notice the ambush',
      isPublic: true,
    });
  });
});

describe('gurps-apply-damage', () => {
  it('needs exactly one of damage or dice', async () => {
    const { tools, query } = makeTools();

    expect(await tools.handleApplyDamage({ target: 'X', damageType: 'cut' })).toMatchObject({
      success: false,
    });
    expect(
      await tools.handleApplyDamage({ target: 'X', damageType: 'cut', damage: 10, dice: '2d' })
    ).toMatchObject({ success: false });
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects malformed dice', async () => {
    const { tools } = makeTools();

    expect(
      await tools.handleApplyDamage({ target: 'X', damageType: 'cut', dice: 'lots' })
    ).toMatchObject({ success: false });
  });

  it('forwards damage to the bridge', async () => {
    const { tools, query } = makeTools();

    await tools.handleApplyDamage({
      target: 'Test Bandit',
      damage: 10,
      damageType: 'cut',
      hitLocation: 'Torso',
    });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsApplyDamage', {
      target: 'Test Bandit',
      damage: 10,
      damageType: 'cut',
      hitLocation: 'Torso',
    });
  });
});

describe('gurps-adjust-pools', () => {
  it('needs change, set or max, and not both change and set', async () => {
    const { tools, query } = makeTools();

    expect(await tools.handleAdjustPools({ actor: 'X', pool: 'HP' })).toMatchObject({
      success: false,
    });
    expect(
      await tools.handleAdjustPools({ actor: 'X', pool: 'HP', change: -1, set: 3 })
    ).toMatchObject({ success: false });
    expect(query).not.toHaveBeenCalled();
  });

  it('forwards a tracker change', async () => {
    const { tools, query } = makeTools();

    await tools.handleAdjustPools({ actor: 'Obeth Herinckx', pool: 'PM', change: -3 });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.gurpsAdjustPools', {
      actor: 'Obeth Herinckx',
      pool: 'PM',
      change: -3,
    });
  });
});
