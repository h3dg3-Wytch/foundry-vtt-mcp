import { z } from 'zod';
import { FoundryClient } from '../../foundry-client.js';
import { Logger } from '../../logger.js';

export interface GurpsPlayActionToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const rollSchema = z
  .object({
    actor: z.string().min(1),
    formula: z.string().min(1),
    modifier: z.number().int().optional(),
    modifierReason: z.string().optional(),
    private: z.boolean().optional(),
  })
  .strict();

const requestRollSchema = z
  .object({
    formula: z.string().min(1),
    label: z.string().optional(),
    players: z.array(z.string().min(1)).optional(),
    isPublic: z.boolean(),
    userConfirmedVisibility: z.literal(true),
  })
  .strict();

const applyDamageSchema = z
  .object({
    target: z.string().min(1),
    damage: z.number().int().min(0).optional(),
    dice: z
      .string()
      .regex(/^\s*\d+d\d*\s*([+-]\s*\d+)?\s*$/i, 'dice must look like "2d+1" or "1d-2"')
      .optional(),
    damageType: z.string().min(1),
    hitLocation: z.string().optional(),
    armorDivisor: z.number().positive().optional(),
    attacker: z.string().optional(),
    private: z.boolean().optional(),
  })
  .strict()
  .refine(d => (d.damage === undefined) !== (d.dice === undefined), {
    message: 'give exactly one of damage or dice',
  });

const adjustPoolsSchema = z
  .object({
    actor: z.string().min(1),
    pool: z.string().min(1),
    change: z.number().int().optional(),
    set: z.number().int().optional(),
    max: z.number().int().min(0).optional(),
  })
  .strict()
  .refine(d => !(d.change !== undefined && d.set !== undefined), {
    message: 'give change or set, not both',
  })
  .refine(d => d.change !== undefined || d.set !== undefined || d.max !== undefined, {
    message: 'give change, set or max',
  });

function invalid(error: z.ZodError) {
  const detail = error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  return { success: false, error: `Invalid arguments: ${detail}` };
}

const FORMULA_HELP =
  'GURPS On-the-Fly formula, with or without brackets: "S:Broadsword" (skill), "Sp:Fireball" ' +
  '(spell), "M:Broadsword" (melee attack), "R:Regular Bow" (ranged), "D:Broadsword" (that ' +
  'attack’s damage), "Dodge", "Parry", "Block", "HT", "Will-2", "Per", "Fright Check", ' +
  '"3d6", "2d+1 cut". Quote names with spaces: S:"Guns (Pistol)".';

/**
 * GURPS play actions: roll for an actor, ask players to roll, apply damage, adjust pools.
 * Each one runs the GURPS system's own code in Foundry, so results match a sheet click.
 */
export class GurpsPlayActionTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: GurpsPlayActionToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'GurpsPlayActionTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'gurps-roll',
        description:
          '[GURPS only] Roll for a GURPS character or token using the system’s own roll code: ' +
          'skills, spells, attacks, defenses, attributes, damage or plain dice. Posts the same ' +
          'chat card as a click on the sheet (Foundry dice, Dice So Nice included) and returns ' +
          'the target number, modifiers, roll, margin and critical result. Modifiers waiting in ' +
          'the GM’s modifier bucket apply too, as with a click. Rolls are public unless private ' +
          'is set (then only the GM sees them).',
        inputSchema: {
          type: 'object',
          properties: {
            actor: {
              type: 'string',
              description: 'Actor name or id, or a scene token id (for an unlinked token)',
            },
            formula: { type: 'string', description: FORMULA_HELP },
            modifier: {
              type: 'integer',
              description: 'Situational modifier to add, e.g. -2 (goes into the modifier bucket)',
            },
            modifierReason: {
              type: 'string',
              description: 'Why the modifier applies, shown on the chat card',
            },
            private: { type: 'boolean', description: 'Roll for the GM only' },
          },
          required: ['actor', 'formula'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-request-roll',
        description:
          '[GURPS only] Ask players to roll: posts a clickable GURPS roll formula to chat; the ' +
          'player who clicks rolls it for their own character. Use this instead of ' +
          'request-player-rolls in GURPS games. VISIBILITY: before calling, make sure the user ' +
          'said whether the request is PUBLIC (everyone sees it) or PRIVATE (only the named ' +
          'players and the GM); if they did not, ask, then set userConfirmedVisibility.',
        inputSchema: {
          type: 'object',
          properties: {
            formula: { type: 'string', description: FORMULA_HELP },
            label: {
              type: 'string',
              description:
                'Short text shown above the link, e.g. "Everyone roll to notice the ambush"',
            },
            players: {
              type: 'array',
              items: { type: 'string' },
              description: 'User names or ids to whisper to (required for a private request)',
            },
            isPublic: { type: 'boolean', description: 'true: everyone sees it' },
            userConfirmedVisibility: {
              type: 'boolean',
              enum: [true],
              description: 'Must be true: the user said public or private, or you asked them',
            },
          },
          required: ['formula', 'isPublic', 'userConfirmedVisibility'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-apply-damage',
        description:
          '[GURPS only] Apply damage to a GURPS character or token through the system’s damage ' +
          'calculator: DR at the hit location, armor divisor, wounding modifier for the damage ' +
          'type, then HP (or FP for fatigue) loss, with the system’s chat card. Returns the ' +
          'injury, the HP before and after, threshold notes (reeling, HT rolls, death checks) ' +
          'and effects such as shock, major wound or knockback. Effects are reported, not ' +
          'applied: set them with toggle-token-condition if wanted.',
        inputSchema: {
          type: 'object',
          properties: {
            target: { type: 'string', description: 'Actor name or id, or a scene token id' },
            damage: {
              type: 'integer',
              description: 'Basic damage in points (before DR). Give this or dice.',
            },
            dice: {
              type: 'string',
              description: 'GURPS dice to roll for basic damage, e.g. "2d+1". Give this or damage.',
            },
            damageType: {
              type: 'string',
              description:
                'cut, imp, cr, pi-, pi, pi+, pi++, burn, cor, tox, fat, aff, spec, or a tracker alias',
            },
            hitLocation: {
              type: 'string',
              description: 'e.g. Torso, Skull, Vitals, Neck, Right Arm; default is the torso',
            },
            armorDivisor: { type: 'number', description: 'e.g. 2 for (2), 0.5 for (0.5)' },
            attacker: { type: 'string', description: 'Attacking actor, shown as the speaker' },
            private: { type: 'boolean', description: 'Only the GM and the target’s owners see it' },
          },
          required: ['target', 'damageType'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-adjust-pools',
        description:
          '[GURPS only] Change HP, FP or a resource tracker (motes, Willpower, and so on, by ' +
          'name or alias) on a GURPS character or token. Use change for a delta (-3 spends 3) ' +
          'or set for a new value; a tracker’s max can also be set. HP and FP may go negative ' +
          'as in play, with threshold notes; trackers refuse to go below their minimum.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: { type: 'string', description: 'Actor name or id, or a scene token id' },
            pool: {
              type: 'string',
              description: 'HP, FP, or a tracker name or alias (e.g. "Personal Motes" or "PM")',
            },
            change: { type: 'integer', description: 'Amount to add (negative to spend or lose)' },
            set: { type: 'integer', description: 'New current value' },
            max: { type: 'integer', description: 'New maximum (trackers only)' },
          },
          required: ['actor', 'pool'],
          additionalProperties: false,
        },
      },
    ];
  }

  private async forward(method: string, data: unknown, action: string) {
    this.logger.info(action, data as Record<string, unknown>);
    try {
      return await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
    } catch (error) {
      this.logger.error(`Failed: ${action}`, error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async handleRoll(args: unknown) {
    const parsed = rollSchema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);
    return this.forward('gurpsRoll', parsed.data, 'GURPS roll');
  }

  async handleRequestRoll(args: unknown) {
    const parsed = requestRollSchema.safeParse(args);
    if (!parsed.success) {
      const visibility = parsed.error.issues.some(i =>
        ['isPublic', 'userConfirmedVisibility'].includes(String(i.path[0]))
      );
      if (visibility) {
        return {
          success: false,
          error:
            'Ask the user whether this roll request is PUBLIC (everyone sees it) or PRIVATE ' +
            '(only the named players and the GM), then call again with isPublic and ' +
            'userConfirmedVisibility: true.',
        };
      }
      return invalid(parsed.error);
    }
    const { formula, label, players, isPublic } = parsed.data;
    const data = {
      formula,
      isPublic,
      ...(label !== undefined ? { label } : {}),
      ...(players !== undefined ? { players } : {}),
    };
    return this.forward('gurpsRequestRoll', data, 'GURPS roll request');
  }

  async handleApplyDamage(args: unknown) {
    const parsed = applyDamageSchema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);
    return this.forward('gurpsApplyDamage', parsed.data, 'GURPS apply damage');
  }

  async handleAdjustPools(args: unknown) {
    const parsed = adjustPoolsSchema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);
    return this.forward('gurpsAdjustPools', parsed.data, 'GURPS adjust pools');
  }
}
