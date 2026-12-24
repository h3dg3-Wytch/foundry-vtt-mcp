import { z } from 'zod';
import { FoundryClient } from '../../foundry-client.js';
import { Logger } from '../../logger.js';

export interface GurpsCharacterToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const ENTRY_CATEGORIES = [
  'traits',
  'skills',
  'spells',
  'melee',
  'ranged',
  'equipment',
  'notes',
] as const;

const getCharacterSchema = z.object({ actor: z.string().min(1) }).strict();

const getEntrySchema = z
  .object({
    actor: z.string().min(1),
    entry: z.string().min(1),
    category: z.enum(ENTRY_CATEGORIES).optional(),
  })
  .strict();

function invalid(error: z.ZodError) {
  const detail = error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  return { success: false, error: `Invalid arguments: ${detail}` };
}

/**
 * GURPS read tools: a compact character summary and full detail for named entries.
 */
export class GurpsCharacterTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: GurpsCharacterToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'GurpsCharacterTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'gurps-get-character',
        description:
          '[GURPS only] Read a GURPS character or enemy: ST/DX/IQ/HT/Will/Per, HP and FP ' +
          '(current/max), Basic Speed, Move, Dodge, thrust/swing damage, encumbrance, posture, ' +
          'current maneuver, active conditions (stunned, reeling, …), ' +
          'hit locations with DR, resource trackers, reaction modifiers, and the name and level ' +
          'of every trait, skill, spell, melee and ranged attack and equipment item. Values are ' +
          'live (active effects included). Use gurps-get-entry for an entry’s full detail ' +
          '(notes, page reference, modifiers, roll formulas).',
        inputSchema: {
          type: 'object',
          properties: {
            actor: {
              type: 'string',
              description:
                'Actor name or id, or a scene token id (an unlinked token reads its own copy)',
            },
          },
          required: ['actor'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-get-entry',
        description:
          '[GURPS only] Full data for entries on a GURPS actor, matched by name (exact first, ' +
          'then partial), by the dotted path or by the uuid. One name can match several ' +
          'entries, e.g. "Broadsword" returns the skill, each melee mode and the equipment ' +
          'item; pass category to narrow it.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: {
              type: 'string',
              description: 'Actor name or id, or a scene token id',
            },
            entry: {
              type: 'string',
              description: 'Entry name (case-insensitive), dotted path or uuid',
            },
            category: {
              type: 'string',
              enum: [...ENTRY_CATEGORIES],
              description: 'Only search this list',
            },
          },
          required: ['actor', 'entry'],
          additionalProperties: false,
        },
      },
    ];
  }

  async handleGetCharacter(args: unknown) {
    const parsed = getCharacterSchema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);

    this.logger.info('Reading GURPS character', { actor: parsed.data.actor });
    try {
      return await this.foundryClient.query('foundry-mcp-bridge.gurpsGetCharacter', parsed.data);
    } catch (error) {
      this.logger.error('Failed to read GURPS character', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async handleGetEntry(args: unknown) {
    const parsed = getEntrySchema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);

    this.logger.info('Reading GURPS entry', parsed.data);
    try {
      return await this.foundryClient.query('foundry-mcp-bridge.gurpsGetEntry', parsed.data);
    } catch (error) {
      this.logger.error('Failed to read GURPS entry', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }
}
