import { afterEach, describe, expect, it, vi } from 'vitest';
import { importMap, sceneGeometry, type MapImportRequest } from './map-import.js';

describe('sceneGeometry', () => {
  it('sizes the grid so the image spans its real width', () => {
    expect(sceneGeometry({ width: 2775, height: 2775 }, 50, 1)).toEqual({
      width: 2800,
      height: 2800,
      gridSize: 56,
    });
  });

  it('scales a small image up to keep grid spaces readable', () => {
    expect(sceneGeometry({ width: 1000, height: 500 }, 40, 1)).toEqual({
      width: 2000,
      height: 1000,
      gridSize: 50,
    });
  });

  it('counts grid spaces by their distance', () => {
    expect(sceneGeometry({ width: 3000, height: 3000 }, 150, 5).gridSize).toBe(100);
  });
});

function setup(options: { system?: any; generation?: number; scenes?: any[] } = {}) {
  const activate = vi.fn();
  const create = vi.fn(async (data: any) => ({ id: 'scene-1', ...data, activate }));
  const picker = {
    createDirectory: vi.fn(async () => {
      throw new Error('EEXIST');
    }),
    upload: vi.fn(async (_s: string, folder: string, file: File) => ({
      path: `${folder}/${file.name}`,
    })),
  };
  vi.stubGlobal('game', {
    world: { id: 'w' },
    system: options.system ?? { id: 'gurps' },
    release: { generation: options.generation ?? 14 },
    scenes: options.scenes ?? [],
  });
  vi.stubGlobal('foundry', { applications: { apps: { FilePicker: { implementation: picker } } } });
  vi.stubGlobal('Scene', { create });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 800, close: vi.fn() }));
  return { create, picker, activate };
}

const request: MapImportRequest = {
  filename: 'street-abc.jpg',
  imageData: btoa('image'),
  mimeType: 'image/jpeg',
  sceneName: 'Street',
  mapWidth: 10,
};

afterEach(() => vi.unstubAllGlobals());

describe('importMap', () => {
  it('uses 1-yard hexes in GURPS and does not switch scenes', async () => {
    const { create, activate } = setup();
    const result: any = await importMap(request);

    expect(create.mock.calls[0][0]).toMatchObject({
      name: 'Street',
      width: 1000,
      height: 800,
      grid: { type: 4, size: 100, distance: 1, units: 'yd' },
      levels: [{ background: { src: 'worlds/w/maps/street-abc.jpg' } }],
    });
    expect(result.mapSize).toBe('10 × 8 yd');
    expect(activate).not.toHaveBeenCalled();
  });

  it('uses the system grid elsewhere and the older background field before Foundry 14', async () => {
    const { create } = setup({
      system: { id: 'dnd5e', grid: { distance: 5, units: 'ft' } },
      generation: 13,
    });
    await importMap({ ...request, mapWidth: 50 });
    const scene = create.mock.calls[0][0];
    expect(scene.grid).toMatchObject({ type: 1, size: 100, distance: 5, units: 'ft' });
    expect(scene.background).toEqual({ src: 'worlds/w/maps/street-abc.jpg' });
    expect(scene).not.toHaveProperty('levels');
  });

  it('draws the grid in the requested color and opacity', async () => {
    const { create } = setup();
    await importMap(request);
    await importMap({ ...request, gridColor: '#ffffff', gridOpacity: 0 });
    expect(create.mock.calls[0][0].grid).toMatchObject({ color: '#000000', alpha: 0.25 });
    expect(create.mock.calls[1][0].grid).toMatchObject({ color: '#ffffff', alpha: 0 });
  });

  it('activates on request and warns about a repeated name', async () => {
    const { activate } = setup({ scenes: [{ name: 'Street' }] });
    const result: any = await importMap({ ...request, activate: true });
    expect(activate).toHaveBeenCalled();
    expect(result.warnings).toHaveLength(1);
  });

  it('creates no scene when the upload fails', async () => {
    const { create, picker } = setup();
    picker.upload.mockResolvedValue(undefined as any);
    await expect(importMap(request)).rejects.toThrow(/did not accept/);
    expect(create).not.toHaveBeenCalled();
  });
});
