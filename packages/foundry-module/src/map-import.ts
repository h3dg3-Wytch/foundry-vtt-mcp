/**
 * Import a finished map image as a new scene: upload it to the world, then create a scene whose
 * grid matches the map's real width. Works with an image from any source.
 */

export type MapGrid = 'hex' | 'square' | 'none';

export interface MapImportRequest {
  /** File name to store the image under, already unique to its content. */
  filename: string;
  /** Image bytes, base64. */
  imageData: string;
  mimeType: string;
  sceneName: string;
  /** Real width of the whole image, in `units`. */
  mapWidth: number;
  grid?: MapGrid;
  /** Size of one grid space, in `units`. */
  gridDistance?: number;
  units?: string;
  /** Grid line color, "#rrggbb". */
  gridColor?: string;
  /** Grid line opacity, 0 to 1. */
  gridOpacity?: number;
  /** 0 (day) to 1 (night). */
  darkness?: number;
  activate?: boolean;
}

/** Smallest grid space, in pixels, that still leaves tokens readable. */
const MIN_GRID_PIXELS = 50;

/** CONST.GRID_TYPES. Hexes are flat-topped columns, as on GURPS battle maps. */
const GRID_TYPES: Record<MapGrid, number> = { none: 0, square: 1, hex: 4 };

/**
 * Scene size and grid size for an image that is `mapWidth` units wide. Foundry needs a whole
 * number of pixels per grid space, so the scene is scaled a little to keep the distances exact.
 */
export function sceneGeometry(
  image: { width: number; height: number },
  mapWidth: number,
  gridDistance: number
): { width: number; height: number; gridSize: number } {
  const spaces = mapWidth / gridDistance;
  const gridSize = Math.max(MIN_GRID_PIXELS, Math.round(image.width / spaces));
  const width = Math.round(spaces * gridSize);
  return { width, height: Math.round((width * image.height) / image.width), gridSize };
}

function decode(base64: string, mimeType: string): Blob {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

async function upload(blob: Blob, filename: string): Promise<string> {
  const picker =
    (globalThis as any).foundry?.applications?.apps?.FilePicker?.implementation ??
    (globalThis as any).FilePicker;
  const folder = `worlds/${(game as any).world.id}/maps`;
  try {
    await picker.createDirectory('data', folder);
  } catch (error) {
    // It is there already after the first import; any other problem shows up in the upload.
    console.debug('[foundry-mcp-bridge] Map folder not created:', error);
  }
  const file = new File([blob], filename, { type: blob.type });
  const response = await picker.upload('data', folder, file, {}, { notify: false });
  if (!response?.path) throw new Error('Foundry did not accept the image upload');
  return response.path;
}

export async function importMap(data: MapImportRequest): Promise<Record<string, unknown>> {
  const system = game.system as any;
  const isGurps = system.id === 'gurps';
  const grid = data.grid ?? (isGurps ? 'hex' : 'square');
  const gridDistance = data.gridDistance ?? (isGurps ? 1 : Number(system.grid?.distance) || 5);
  const units = data.units ?? (isGurps ? 'yd' : system.grid?.units || 'ft');

  const blob = decode(data.imageData, data.mimeType);
  const bitmap = await createImageBitmap(blob);
  const image = { width: bitmap.width, height: bitmap.height };
  bitmap.close();

  const { width, height, gridSize } = sceneGeometry(image, data.mapWidth, gridDistance);
  const warnings: string[] = [];
  if (Array.from((game.scenes as any) ?? []).some((s: any) => s.name === data.sceneName)) {
    warnings.push(`There was already a scene named "${data.sceneName}"; this is a second one.`);
  }

  const src = await upload(blob, data.filename);
  const generation = Number((game as any).release?.generation ?? 0);
  const scene = await (globalThis as any).Scene.create({
    name: data.sceneName,
    width,
    height,
    padding: 0,
    grid: {
      type: GRID_TYPES[grid],
      size: gridSize,
      distance: gridDistance,
      units,
      color: data.gridColor ?? '#000000',
      alpha: data.gridOpacity ?? 0.25,
    },
    // An imported picture has no light sources, so the whole map is lit until the GM adds some.
    environment: { darknessLevel: data.darkness ?? 0, globalLight: { enabled: true } },
    // Foundry 14 moved the background image onto the scene's levels.
    ...(generation >= 14
      ? { levels: [{ name: 'Base', background: { src } }] }
      : { background: { src } }),
  });
  if (!scene) throw new Error('Foundry did not create the scene');
  if (data.activate) await scene.activate();

  return {
    success: true,
    scene: { id: scene.id, name: scene.name, active: !!data.activate },
    image: { path: src, ...image },
    size: { width, height },
    grid: { type: grid, pixels: gridSize, distance: gridDistance, units },
    mapSize: `${data.mapWidth} × ${Math.round((data.mapWidth * height * 10) / width) / 10} ${units}`,
    warnings,
  };
}
