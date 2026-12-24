import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MapImportTools } from './map-import.js';

let dir: string;
const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'map-import-'));
  writeFileSync(join(dir, 'City Block (night).jpg'), jpeg);
  writeFileSync(join(dir, 'secrets.png'), 'not an image');
});
afterAll(() => rmSync(dir, { recursive: true }));

function makeTools() {
  const query = vi.fn(async () => ({ success: true }));
  const logger: any = { info: vi.fn(), error: vi.fn(), child: () => logger };
  return { tools: new MapImportTools({ foundryClient: { query } as any, logger }), query };
}

describe('import-map', () => {
  it('sends the image with a safe, content-based file name', async () => {
    const { tools, query } = makeTools();
    await tools.handleImportMap({
      imagePath: join(dir, 'City Block (night).jpg'),
      sceneName: 'City Block',
      mapWidth: 50,
    });
    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.import-map', {
      sceneName: 'City Block',
      mapWidth: 50,
      filename: expect.stringMatching(/^City-Block-night-[0-9a-f]{8}\.jpg$/),
      mimeType: 'image/jpeg',
      imageData: jpeg.toString('base64'),
    });
  });

  it.each([
    ['secrets.png', {}, /Only PNG, JPEG and WebP/],
    ['missing.png', {}, /No file at/],
    ['City Block (night).jpg', { mapWidth: 0 }, /mapWidth/],
    ['City Block (night).jpg', { colour: 'red' }, /colour/],
    ['City Block (night).jpg', { gridColor: 'white' }, /gridColor/],
    ['City Block (night).jpg', { gridOpacity: 40 }, /gridOpacity/],
  ])('refuses %s with %j', async (file, extra, error) => {
    const { tools, query } = makeTools();
    const args = { imagePath: join(dir, file), sceneName: 'X', mapWidth: 50, ...extra };
    expect((await tools.handleImportMap(args)).error).toMatch(error);
    expect(query).not.toHaveBeenCalled();
  });

  it('passes grid color and opacity on', async () => {
    const { tools, query } = makeTools();
    const grid = { gridColor: '#ffffff', gridOpacity: 0.4 };
    await tools.handleImportMap({
      imagePath: join(dir, 'City Block (night).jpg'),
      sceneName: 'X',
      mapWidth: 30,
      ...grid,
    });
    expect(query).toHaveBeenCalledWith(expect.any(String), expect.objectContaining(grid));
  });

  it('refuses a relative path', async () => {
    const { tools } = makeTools();
    const result: any = await tools.handleImportMap({
      imagePath: 'map.png',
      sceneName: 'X',
      mapWidth: 5,
    });
    expect(result.error).toMatch(/full path/);
  });
});
