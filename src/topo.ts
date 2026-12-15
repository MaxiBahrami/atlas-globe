/**
 * Reads a TopoJSON file (the shared-border format Natural Earth's countries come in) into plain polygons,
 * without a library: arcs are quantized and delta-encoded, and a negative arc index means "reversed".
 */
export type Ring = [number, number][]; // [lon, lat]
export interface Country {
  id: number;
  name: string;      // in the page's language once the country codes have come (main.ts), English before
  english: string;
  iso?: string;      // ISO 3166 numeric, as the borders file names it ("752")
  code?: string;     // ISO 3166 alpha-2 ("SE"), once data/country-codes.json has come
  polygons: Ring[][];
  box: [number, number, number, number]; // lon0, lat0, lon1, lat1
}

interface Topology {
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: [number, number][][];
  objects: Record<string, { type: string; geometries: Geometry[] }>;
}
interface Geometry { type: string; id?: string; arcs?: number[][] | number[][][]; properties?: { name?: string } }

export function decodeArcs(topo: Topology): Ring[] {
  const t = topo.transform;
  return topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      if (!t) return [dx, dy] as [number, number];
      x += dx; y += dy;
      return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]] as [number, number];
    });
  });
}

function ringOf(indexes: number[], arcs: Ring[]): Ring {
  const ring: Ring = [];
  for (const i of indexes) {
    const arc = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
    // Consecutive arcs share their joining point: keep it once.
    arc.forEach((p, k) => { if (k > 0 || ring.length === 0) ring.push(p); });
  }
  return ring;
}

export function countriesOf(topo: Topology, object = 'countries'): Country[] {
  const arcs = decodeArcs(topo);
  const out: Country[] = [];
  topo.objects[object].geometries.forEach((g) => {
    let polygons: Ring[][] = [];
    if (g.type === 'Polygon') polygons = [(g.arcs as number[][]).map((r) => ringOf(r, arcs))];
    else if (g.type === 'MultiPolygon') polygons = (g.arcs as number[][][]).map((p) => p.map((r) => ringOf(r, arcs)));
    else return;
    let lon0 = 180, lat0 = 90, lon1 = -180, lat1 = -90;
    for (const p of polygons) for (const [x, y] of p[0]) { lon0 = Math.min(lon0, x); lon1 = Math.max(lon1, x); lat0 = Math.min(lat0, y); lat1 = Math.max(lat1, y); }
    const name = g.properties?.name ?? 'Unknown';
    out.push({ id: out.length + 1, name, english: name, iso: g.id, polygons, box: [lon0, lat0, lon1, lat1] });
  });
  return out;
}

export function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and outside every hole of one of its polygons. */
export function contains(c: Country, lon: number, lat: number): boolean {
  const [x0, y0, x1, y1] = c.box;
  if (lon < x0 || lon > x1 || lat < y0 || lat > y1) return false;
  return c.polygons.some(([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h)));
}

/** The middle of a country's largest piece, and how far to stand back to see all of it (Earth radii). */
export function focusOf(c: Country): { lat: number; lon: number; alt: number } {
  let best = c.polygons[0][0], bestArea = -1;
  for (const p of c.polygons) {
    let a = 0;
    const r = p[0];
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
    if (Math.abs(a) > bestArea) { bestArea = Math.abs(a); best = r; }
  }
  let lon0 = 180, lat0 = 90, lon1 = -180, lat1 = -90;
  for (const [x, y] of best) { lon0 = Math.min(lon0, x); lon1 = Math.max(lon1, x); lat0 = Math.min(lat0, y); lat1 = Math.max(lat1, y); }
  const lat = (lat0 + lat1) / 2;
  const span = Math.max(lat1 - lat0, (lon1 - lon0) * Math.cos((lat * Math.PI) / 180));
  return { lat, lon: (lon0 + lon1) / 2, alt: Math.max(0.08, Math.min(2.2, span / 30)) };
}
