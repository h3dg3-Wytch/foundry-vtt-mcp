import { z } from 'zod';
import { FoundryClient } from '../../foundry-client.js';
import { Logger } from '../../logger.js';

export interface GurpsEditToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const ATTRIBUTES = ['ST', 'DX', 'IQ', 'HT', 'Will', 'Per', 'HP', 'FP'] as const;
const ADD_CATEGORIES = ['traits', 'skills', 'spells', 'melee', 'ranged', 'equipment'] as const;
const CATEGORIES = [...ADD_CATEGORIES, 'notes'] as const;
const COMPARISONS = ['>', '<', '≥', '≤'] as const;
const OPERATORS = ['×', '÷', '+', '−'] as const;

const name = z.string().trim().min(1);

const trackerSchema = z
  .object({
    name,
    newName: name.optional(),
    alias: z.string().optional(),
    value: z.number().int().optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    isDamageTracker: z.boolean().optional(),
    thresholds: z
      .array(
        z
          .object({
            comparison: z.enum(COMPARISONS),
            operator: z.enum(OPERATORS),
            value: z.number(),
            condition: z.string().min(1),
            color: z
              .string()
              .regex(/^#[0-9a-f]{6}$/i, 'color must look like "#ee5000"')
              .optional(),
          })
          .strict()
      )
      .optional(),
    remove: z.literal(true).optional(),
  })
  .strict()
  .refine(t => !t.remove || Object.keys(t).length === 2, {
    message: 'remove goes with name only',
  })
  .refine(t => t.min === undefined || t.max === undefined || t.min <= t.max, {
    message: 'min is above max',
  });

const updateActorSchema = z
  .object({
    actor: name,
    attributes: z
      .object(
        Object.fromEntries(
          ATTRIBUTES.map(key => [key, z.number().int().min(0).optional()])
        ) as Record<(typeof ATTRIBUTES)[number], z.ZodOptional<z.ZodNumber>>
      )
      .strict()
      .optional(),
    trackers: z.array(trackerSchema).min(1).optional(),
    notes: z
      .array(z.object({ text: name, entry: name.optional() }).strict())
      .min(1)
      .optional(),
    portrait: name.optional(),
  })
  .strict()
  .refine(d => Object.keys(d.attributes ?? {}).length > 0 || d.trackers || d.notes || d.portrait, {
    message: 'give attributes, trackers, notes or portrait',
  });

const text = z.string().optional();
const entrySchema = z
  .object({
    uuid: name.optional(),
    category: z.enum(ADD_CATEGORIES).optional(),
    name: name.optional(),
    notes: text,
    pageRef: text,
    points: z.number().int().optional(),
    level: z.number().int().optional(),
    relativeLevel: text,
    difficulty: z
      .string()
      .regex(/^(ST|DX|IQ|HT|Will|Per)\/(E|A|H|VH|W)$/i, 'difficulty must look like "DX/A"')
      .optional(),
    class: text,
    college: text,
    cost: z.union([z.number().min(0), z.string()]).optional(),
    maintain: text,
    duration: text,
    castTime: text,
    resist: text,
    mode: text,
    damage: text,
    st: text,
    reach: text,
    parry: text,
    block: text,
    acc: text,
    range: text,
    rof: text,
    shots: text,
    rcl: text,
    bulk: text,
    count: z.number().min(0).optional(),
    weight: z.number().min(0).optional(),
    equipped: z.boolean().optional(),
    carried: z.boolean().optional(),
    techLevel: text,
    legalityClass: text,
    uses: z.number().int().min(0).optional(),
    maxUses: z.number().int().min(0).optional(),
  })
  .strict()
  .refine(e => e.uuid !== undefined || (e.category !== undefined && e.name !== undefined), {
    message: 'give uuid, or category and name',
  })
  .refine(e => e.category !== 'equipment' || typeof e.cost !== 'string', {
    message: 'cost of equipment must be a number',
  });

const addEntriesSchema = z
  .object({ actor: name, entries: z.array(entrySchema).min(1).max(20) })
  .strict();

const removeEntriesSchema = z
  .object({
    actor: name,
    entries: z.array(name).min(1).max(20),
    category: z.enum(CATEGORIES).optional(),
    includeContents: z.boolean().optional(),
  })
  .strict();

function invalid(error: z.ZodError) {
  const detail = error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  return { success: false, error: `Invalid arguments: ${detail}` };
}

const string = (description?: string) => ({
  type: 'string',
  ...(description ? { description } : {}),
});
const integer = (description?: string) => ({
  type: 'integer',
  ...(description ? { description } : {}),
});
const ACTOR = string('Actor name or id, or a scene token id (for an unlinked token)');

/**
 * GURPS edits: small changes during play. Character building stays in GCS, and each result says
 * what the next GCS re-import would undo.
 */
export class GurpsEditTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: GurpsEditToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'GurpsEditTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'gurps-update-actor',
        description:
          '[GURPS only] Change a GURPS actor’s attributes, HP or FP maximum, resource trackers ' +
          '(add, set up, rename, remove), notes or portrait. For current HP, FP or tracker ' +
          'values in play use gurps-adjust-pools. GURPS does not recalculate what depends on an ' +
          'attribute (HP, Dodge, skill levels, …): the result says what stays as it was, so ' +
          'lasting changes belong in GCS. Pass its warnings on to the user.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: ACTOR,
            attributes: {
              type: 'object',
              description: 'New scores. HP and FP are the maximums.',
              properties: Object.fromEntries(ATTRIBUTES.map(key => [key, integer()])),
              additionalProperties: false,
            },
            trackers: {
              type: 'array',
              description: 'Trackers to change, by name or alias; an unknown name adds one',
              items: {
                type: 'object',
                properties: {
                  name: string('Current name or alias, or the name of a new tracker'),
                  newName: string('Rename it'),
                  alias: string('Short name, e.g. "PM"'),
                  value: integer('Default for a new tracker: max, or min for a damage tracker'),
                  min: integer('Default 0'),
                  max: integer(),
                  isDamageTracker: {
                    type: 'boolean',
                    description: 'Counts up from min, like damage taken, instead of down from max',
                  },
                  thresholds: {
                    type: 'array',
                    description:
                      'Named states, replacing the current ones. Each compares the value with ' +
                      'max (operator) value: "<", "×", 0.5 is "below half of max".',
                    items: {
                      type: 'object',
                      properties: {
                        comparison: { type: 'string', enum: [...COMPARISONS] },
                        operator: { type: 'string', enum: [...OPERATORS] },
                        value: { type: 'number' },
                        condition: string('Name shown, e.g. "Low"'),
                        color: string('Hex color, e.g. "#ee5000"'),
                      },
                      required: ['comparison', 'operator', 'value', 'condition'],
                      additionalProperties: false,
                    },
                  },
                  remove: { type: 'boolean', enum: [true], description: 'Delete this tracker' },
                },
                required: ['name'],
                additionalProperties: false,
              },
            },
            notes: {
              type: 'array',
              description: 'Notes to add, or to rewrite when entry is given',
              items: {
                type: 'object',
                properties: {
                  text: string('The note'),
                  entry: string('Id of the note to rewrite, from gurps-get-entry'),
                },
                required: ['text'],
                additionalProperties: false,
              },
            },
            portrait: string(
              'Image path in Foundry’s data folder, or a URL. Token images do not change.'
            ),
          },
          required: ['actor'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-add-entries',
        description:
          '[GURPS only] Add traits (advantages, disadvantages, perks, quirks), skills, spells, ' +
          'attacks or equipment to a GURPS actor: loot, a temporary advantage, and so on. Copy ' +
          'an item by uuid (search-compendium finds them), or give category, name and fields; ' +
          'fields given with a uuid override the item’s. Skill and spell levels come from ' +
          'difficulty and points or from relativeLevel; Magery counts for spells, but Talents ' +
          'and other bonuses do not, so give level when they apply. A GCS re-import keeps added ' +
          'equipment and removes the rest. Pass the warnings on to the user.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: ACTOR,
            entries: {
              type: 'array',
              minItems: 1,
              maxItems: 20,
              items: {
                type: 'object',
                properties: {
                  uuid: string('Item to copy: "Compendium.<packId>.Item.<itemId>"'),
                  category: {
                    type: 'string',
                    enum: [...ADD_CATEGORIES],
                    description: 'Required without uuid',
                  },
                  name: string('Required without uuid'),
                  notes: string(),
                  pageRef: string('e.g. "B271"'),
                  points: integer('Traits, skills, spells. Negative for a disadvantage.'),
                  level: integer('Skill, spell or attack level, or a trait’s level'),
                  relativeLevel: string('Skills, spells, attacks: e.g. "DX+1"'),
                  difficulty: string('Skills and spells: e.g. "DX/A", "IQ/H"'),
                  class: string('Spells'),
                  college: string('Spells'),
                  cost: {
                    type: ['number', 'string'],
                    description: 'Equipment: price of one ($). Spells: energy cost.',
                  },
                  maintain: string('Spells'),
                  duration: string('Spells'),
                  castTime: string('Spells'),
                  resist: string('Spells'),
                  mode: string('Attacks: e.g. "Swung"'),
                  damage: string('Attacks: e.g. "2d+1 cut"'),
                  st: string('Attacks: minimum ST'),
                  reach: string('Melee'),
                  parry: string('Melee: the score, e.g. "10", or "No"'),
                  block: string('Melee'),
                  acc: string('Ranged'),
                  range: string('Ranged'),
                  rof: string('Ranged'),
                  shots: string('Ranged'),
                  rcl: string('Ranged'),
                  bulk: string('Ranged'),
                  count: { type: 'number', description: 'Equipment, default 1' },
                  weight: { type: 'number', description: 'Equipment: weight of one, in lb' },
                  equipped: { type: 'boolean', description: 'Equipment' },
                  carried: { type: 'boolean', description: 'Equipment, default true' },
                  techLevel: string('Equipment'),
                  legalityClass: string('Equipment'),
                  uses: integer('Equipment'),
                  maxUses: integer('Equipment'),
                },
                additionalProperties: false,
              },
            },
          },
          required: ['actor', 'entries'],
          additionalProperties: false,
        },
      },
      {
        name: 'gurps-remove-entries',
        description:
          '[GURPS only] Remove traits, skills, spells, attacks, equipment or notes from a GURPS ' +
          'actor, by id (from gurps-get-entry) or full name. This cannot be undone, so remove ' +
          'only what the user asked for. Nothing is removed if any name is unknown or matches ' +
          'more than one entry. Ids shift after a removal: look them up again.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: ACTOR,
            entries: {
              type: 'array',
              minItems: 1,
              maxItems: 20,
              items: { type: 'string' },
              description: 'Ids ("skills.00003") or full names',
            },
            category: {
              type: 'string',
              enum: [...CATEGORIES],
              description: 'Look only in this list',
            },
            includeContents: {
              type: 'boolean',
              description: 'Also remove what a container holds; without it, a full one is refused',
            },
          },
          required: ['actor', 'entries'],
          additionalProperties: false,
        },
      },
    ];
  }

  private async run(schema: z.ZodTypeAny, args: unknown, method: string, action: string) {
    const parsed = schema.safeParse(args);
    if (!parsed.success) return invalid(parsed.error);
    this.logger.info(action, { actor: parsed.data.actor });
    try {
      return await this.foundryClient.query(`foundry-mcp-bridge.${method}`, parsed.data);
    } catch (error) {
      this.logger.error(`Failed: ${action}`, error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async handleUpdateActor(args: unknown) {
    return this.run(updateActorSchema, args, 'gurpsUpdateActor', 'GURPS update actor');
  }

  async handleAddEntries(args: unknown) {
    return this.run(addEntriesSchema, args, 'gurpsAddEntries', 'GURPS add entries');
  }

  async handleRemoveEntries(args: unknown) {
    return this.run(removeEntriesSchema, args, 'gurpsRemoveEntries', 'GURPS remove entries');
  }
}
