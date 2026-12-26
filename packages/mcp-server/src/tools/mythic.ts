import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

export interface MythicToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const ODDS = [
  'impossible',
  'nearly-impossible',
  'very-unlikely',
  'unlikely',
  '50-50',
  'likely',
  'very-likely',
  'nearly-certain',
  'certain',
] as const;

/** Each name is the module's own function: "gods" is mgmeGods. */
const TABLES = [
  'random-event',
  'actions',
  'descriptions',
  'scene-adjust',
  'adv-tone',
  'alien-species',
  'army-descriptors',
  'caverns',
  'characters',
  'character-actions',
  'character-appearance',
  'character-background',
  'character-combat',
  'character-conversation',
  'character-descriptors',
  'character-identity',
  'character-motivations',
  'character-personality',
  'character-skills',
  'character-traits',
  'city-descriptors',
  'civilization-descriptors',
  'creature-abilities',
  'creature-descriptors',
  'cryptic-message',
  'curses',
  'domicile',
  'dungeon-descriptors',
  'dungeon-traps',
  'forest-descriptors',
  'gods',
  'legends',
  'locations',
  'magic-item',
  'mutation-descriptors',
  'names',
  'noble-house',
  'objects',
  'plot-twists',
  'powers',
  'scavenging-results',
  'smells',
  'sounds',
  'spell-effects',
  'starship-descriptors',
  'terrain-descriptors',
  'undead-descriptors',
  'visions',
] as const;

const fateSchema = z
  .object({ question: z.string().trim().max(300).optional(), odds: z.enum(ODDS) })
  .strict();
const rollSchema = z
  .object({ table: z.enum(TABLES).optional(), context: z.string().trim().max(300).optional() })
  .strict()
  .refine(d => !d.context || (d.table ?? 'random-event') === 'random-event', {
    message: 'only a random-event takes a context',
    path: ['context'],
  });
const chaosSchema = z.object({ change: z.enum(['increase', 'decrease']).optional() }).strict();

/** Mythic GM Emulator oracle, through the Mythic GME Tools Foundry module. */
export class MythicTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: MythicToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'MythicTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'mythic-fate-question',
        description:
          'Ask the Mythic GM Emulator oracle a yes/no question at the current Chaos level. The ' +
          'Mythic GME Tools module rolls and posts the answer to Foundry chat. Returns the ' +
          'answer (yes, no, or exceptional), the roll, and the random event if doubles triggered ' +
          'one. The answer is final: report it as rolled and do not ask again for a better one. ' +
          'The user decides the odds; suggest them if asked.',
        inputSchema: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'The yes/no question, shown in chat' },
            odds: { type: 'string', enum: [...ODDS], description: 'How likely a yes is' },
          },
          required: ['odds'],
          additionalProperties: false,
        },
      },
      {
        name: 'mythic-roll',
        description:
          'Roll a Mythic random event (event focus plus two meaning words) or a pair of words ' +
          'from one of its meaning tables, for inspiration. The Mythic GME Tools module rolls ' +
          'and posts it to Foundry chat. Give the words as rolled before interpreting them.',
        inputSchema: {
          type: 'object',
          properties: {
            table: {
              type: 'string',
              enum: [...TABLES],
              description: 'What to roll (default random-event)',
            },
            context: {
              type: 'string',
              description: 'For a random-event only: what it is about, shown in chat',
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'mythic-chaos',
        description:
          'Read the Mythic Chaos level, or move it one step. Change it only when the user says ' +
          'to, normally at the end of a scene: down if the characters were in control, up if not.',
        inputSchema: {
          type: 'object',
          properties: {
            change: {
              type: 'string',
              enum: ['increase', 'decrease'],
              description: 'Leave out to only read the level',
            },
          },
          additionalProperties: false,
        },
      },
    ];
  }

  handleFateQuestion(args: unknown) {
    return this.send('mythicFateQuestion', fateSchema, args);
  }

  handleRoll(args: unknown) {
    return this.send('mythicRoll', rollSchema, args);
  }

  handleChaos(args: unknown) {
    return this.send('mythicChaos', chaosSchema, args);
  }

  private async send(query: string, schema: z.ZodTypeAny, args: unknown) {
    const parsed = schema.safeParse(args ?? {});
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      return { success: false, error: `Invalid arguments: ${detail}` };
    }
    try {
      return await this.foundryClient.query(`foundry-mcp-bridge.${query}`, parsed.data);
    } catch (error) {
      this.logger.error(`${query} failed`, error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }
}
