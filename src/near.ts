/**
 * The smaller towns by area (pipeline/towns_format.py, "by area"), for their names when the globe is close: an area is
 * named by its path of quarters ("0" south-west, "1" south-east, "2" north-west, "3" north-east), so its box follows
 * from its name, and only the areas in view are fetched.
 */

export interface NearTown {
  name: string;
  lat: number;
  lon: number;
  population: number;
  code: string;
}

/** [south, west, north, east] of an area; the same as box_of() in the pipeline. */
export function boxOf(area: string): [number, number, number, number] {
  let s = -90, w = -180, n = 90, e = 180;
  for (const q of area) {
    const midLat = (s + n) / 2, midLon = (w + e) / 2;
    if (q === '2' || q === '3') s = midLat; else n = midLat;
    if (q === '1' || q === '3') w = midLon; else e = midLon;
  }
  return [s, w, n, e];
}

export function readNearIndex(text: string): string[] {
  const [head, ...areas] = text.split('\n');
  const [magic, version, n] = head.split('\t');
  if (magic !== 'ATWN-NEAR-INDEX' || version !== '1' || areas.length !== Number(n)) throw new Error('not an area index this reader knows');
  return areas;
}

export function readNear(text: string): NearTown[] {
  const [head, ...rows] = text.split('\n');
  const [magic, version] = head.split('\t');
  if (magic !== 'ATWN-NEAR' || version !== '1') throw new Error('not an area file this reader knows');
  return rows.filter(Boolean).map((r) => {
    const [name, lat, lon, people, code] = r.split('\t');
    return { name, lat: +lat, lon: +lon, population: +people, code };
  });
}

/** The file of an area ("" is the whole world, written as "all"). */
export const fileOf = (area: string) => `near/${area || 'all'}.txt`;

/**
 * The areas that reach into a view centred at lat/lon and `span` degrees of latitude high (and as many kilometres
 * wide), at most `most` of them, nearest first.
 */
export function areasInView(areas: string[], lat: number, lon: number, span: number, most = 6): string[] {
  const s = lat - span, n = lat + span, wide = span / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lon0 = ((((lon + 180) % 360) + 360) % 360) - 180;
  const meets = (b: number[]) => {
    if (b[2] < s || b[0] > n) return false;
    // Across the date line too: try the view at lon and one turn either way.
    return [-360, 0, 360].some((k) => b[3] >= lon0 + k - wide && b[1] <= lon0 + k + wide);
  };
  const far = (b: number[]) => Math.hypot((b[0] + b[2]) / 2 - lat, ((b[1] + b[3]) / 2 - lon0) * Math.cos((lat * Math.PI) / 180));
  return areas.map((a) => ({ a, b: boxOf(a) })).filter(({ b }) => meets(b)).sort((x, y) => far(x.b) - far(y.b)).slice(0, most).map(({ a }) => a);
}
