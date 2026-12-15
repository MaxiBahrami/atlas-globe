/**
 * Close-up detail from NASA GIBS (Global Imagery Browse Services), public domain. Its EPSG:4326 tiles are
 * plain longitude/latitude squares, the same projection as the globe's base picture, so a block of tiles
 * stitched into one canvas can be laid over the globe as a "detail window".
 *
 * Tile grid: level z tiles are 288 / 2^z degrees square, 512 px, counted from the top-left corner (-180°, 90°).
 */
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
/** The two NASA layers on the same 500 m grid: the land by day, and the lights at night (Black Marble 2016). */
export type Layer = 'day' | 'night';
const LAYERS: Record<Layer, string> = {
  day: `${GIBS}/BlueMarble_NextGeneration/default/default/500m/{z}/{row}/{col}.jpeg`,
  night: `${GIBS}/VIIRS_Black_Marble/default/default/500m/{z}/{row}/{col}.png`,
};
export const MAX_LEVEL = 7; // about 500 m a pixel
export const TILE = 512;

export const spanOf = (z: number) => 288 / 2 ** z;

export function levelFor(degreesPerScreenPixel: number): number {
  for (let z = 0; z <= MAX_LEVEL; z++) if (spanOf(z) / TILE <= degreesPerScreenPixel * 1.5) return z;
  return MAX_LEVEL;
}

export interface Block { z: number; col0: number; row0: number; cols: number; rows: number; box: [number, number, number, number] }

/** The tiles that cover a place's surroundings, at most maxTiles a side. */
export function blockAround(lat: number, lon: number, halfSpanDeg: number, z: number, maxTiles = 8): Block {
  const span = spanOf(z);
  const cols = Math.ceil(360 / span), rows = Math.ceil(180 / span);
  let col0 = Math.floor((lon - halfSpanDeg + 180) / span), col1 = Math.floor((lon + halfSpanDeg + 180) / span);
  let row0 = Math.floor((90 - (lat + halfSpanDeg)) / span), row1 = Math.floor((90 - (lat - halfSpanDeg)) / span);
  col0 = Math.max(0, col0); row0 = Math.max(0, row0);
  col1 = Math.min(cols - 1, col1, col0 + maxTiles - 1); row1 = Math.min(rows - 1, row1, row0 + maxTiles - 1);
  const lon0 = -180 + col0 * span, lat1 = 90 - row0 * span;
  const lon1 = Math.min(180, -180 + (col1 + 1) * span), lat0 = Math.max(-90, 90 - (row1 + 1) * span);
  return { z, col0, row0, cols: col1 - col0 + 1, rows: row1 - row0 + 1, box: [lon0, lat0, lon1, lat1] };
}

/** A host can fetch the tiles through itself (EDUFY does, so phones only ever talk to EDUFY): {layer} {z} {row} {col}. */
let source: string | null = null;
export function setTileSource(template: string | null) { source = template; }

export const tileUrl = (layer: Layer, z: number, row: number, col: number) =>
  (source ? source.replace('{layer}', layer) : LAYERS[layer]).replace('{z}', String(z)).replace('{row}', String(row)).replace('{col}', String(col));

const cache = new Map<string, Promise<HTMLImageElement | null>>();
function image(url: string): Promise<HTMLImageElement | null> {
  let p = cache.get(url);
  if (!p) {
    p = new Promise((ok) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => ok(img);
      img.onerror = () => ok(null);
      img.src = url;
    });
    cache.set(url, p);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Stitches a block into one canvas. Tiles past the edge of the world are left dark. */
export async function stitch(b: Block, layer: Layer = 'day'): Promise<HTMLCanvasElement> {
  const cv = document.createElement('canvas');
  const span = spanOf(b.z);
  // The last row/column can be cut by the world's edge: size the canvas to the real box.
  cv.width = Math.round(((b.box[2] - b.box[0]) / span) * TILE);
  cv.height = Math.round(((b.box[3] - b.box[1]) / span) * TILE);
  const g = cv.getContext('2d')!;
  await Promise.all(Array.from({ length: b.rows * b.cols }, async (_, i) => {
    const row = b.row0 + Math.floor(i / b.cols), col = b.col0 + (i % b.cols);
    const img = await image(tileUrl(layer, b.z, row, col));
    if (img) g.drawImage(img, (col - b.col0) * TILE, (row - b.row0) * TILE, TILE, TILE);
  }));
  return cv;
}
