import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

export interface MapImportToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const MAX_BYTES = 40 * 1024 * 1024;

const importMapSchema = z
  .object({
    imagePath: z.string().trim().min(1),
    sceneName: z.string().trim().min(1),
    mapWidth: z.number().positive(),
    grid: z.enum(['hex', 'square', 'none']).optional(),
    gridDistance: z.number().positive().optional(),
    units: z.string().trim().min(1).optional(),
    gridColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'must look like "#ffffff"')
      .optional(),
    gridOpacity: z.number().min(0).max(1).optional(),
    darkness: z.number().min(0).max(1).optional(),
    activate: z.boolean().optional(),
  })
  .strict();

/** Image type from the file's first bytes, so only real images leave this computer. */
function imageType(bytes: Buffer): { mimeType: string; extension: string } | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  return undefined;
}

/** Import a map image from this computer into Foundry as a scene. */
export class MapImportTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: MapImportToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'MapImportTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'import-map',
        description:
          'Turn a map image file on this computer into a new Foundry scene: uploads the image ' +
          'and sets a grid that matches the map’s real width. Works with maps from any source ' +
          '(another AI, Dungeondraft, a download). In a GURPS world the grid defaults to 1-yard ' +
          'hexes, elsewhere to the game system’s squares. mapWidth decides the scale: ask the ' +
          'user if it is unclear. A map drawn as N D&D squares is N × 5 ft wide (about N × 1.67 ' +
          'yards). Walls, doors and lights are not created; the whole map is lit.',
        inputSchema: {
          type: 'object',
          properties: {
            imagePath: {
              type: 'string',
              description: 'Full path of a PNG, JPEG or WebP file ("~/" works)',
            },
            sceneName: { type: 'string', description: 'Name for the new scene' },
            mapWidth: {
              type: 'number',
              description: 'Real width of the whole image in units, e.g. 50 for 50 yards',
            },
            grid: { type: 'string', enum: ['hex', 'square', 'none'] },
            gridDistance: {
              type: 'number',
              description: 'Size of one grid space in units (GURPS default 1)',
            },
            units: { type: 'string', description: 'e.g. "yd" (GURPS default) or "ft"' },
            gridColor: {
              type: 'string',
              description:
                'Grid line color as "#rrggbb" (default black). Use "#ffffff" on a dark or night map, ' +
                'where black lines cannot be seen.',
            },
            gridOpacity: {
              type: 'number',
              description:
                'Grid line opacity, 0 to 1 (default 0.25). About 0.4 suits white lines on a dark map.',
            },
            darkness: {
              type: 'number',
              description:
                'Scene darkness, 0 (default) to 1. Leave at 0 for an image already drawn at night.',
            },
            activate: {
              type: 'boolean',
              description: 'Switch everyone to the new scene (default false)',
            },
          },
          required: ['imagePath', 'sceneName', 'mapWidth'],
          additionalProperties: false,
        },
      },
    ];
  }

  async handleImportMap(args: unknown) {
    const parsed = importMapSchema.safeParse(args);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      return { success: false, error: `Invalid arguments: ${detail}` };
    }
    const { imagePath, ...options } = parsed.data;
    const path = imagePath.startsWith('~/') ? join(homedir(), imagePath.slice(2)) : imagePath;
    if (!isAbsolute(path)) return { success: false, error: 'imagePath must be a full path' };

    try {
      const info = await stat(path).catch(() => undefined);
      if (!info?.isFile()) return { success: false, error: `No file at ${path}` };
      if (info.size > MAX_BYTES) {
        return { success: false, error: 'The image is over 40 MB; save a smaller copy first' };
      }
      const bytes = await readFile(path);
      const type = imageType(bytes);
      if (!type) return { success: false, error: 'Only PNG, JPEG and WebP images can be imported' };

      // The hash keeps a different picture with the same name from replacing an older map.
      const stem = basename(path, extname(path))
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60);
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
      const filename = `${stem || 'map'}-${hash}.${type.extension}`;

      this.logger.info('Importing map', { filename, bytes: bytes.length });
      return await this.foundryClient.query('foundry-mcp-bridge.import-map', {
        ...options,
        filename,
        mimeType: type.mimeType,
        imageData: bytes.toString('base64'),
      });
    } catch (error) {
      this.logger.error('Map import failed', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }
}
