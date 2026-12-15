/**
 * Every town on Earth, from public/data/towns.bin (written by pipeline/build_towns.py; the layout is
 * described in pipeline/towns_format.py). The columns are viewed in place, so reading the file is
 * instant: no JSON, no copying.
 */

export interface Towns {
  count: number;
  lat: Int16Array;          // lat / 90  * 32767
  lon: Int16Array;          // lon / 180 * 32767
  population: Uint32Array;
  country: Uint8Array;      // index into countries
  names: string[];
  keys: string[];           // names made easy to match: "São Paulo" -> "sao paulo"
  countries: { code: string; name: string }[];
}

const SCALE = 32767;
const HEADER = 24;

/** Lower case, accents off, anything that is not a letter or digit becomes one space. */
export function simplify(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function readTowns(buf: ArrayBuffer): Towns {
  const v = new DataView(buf);
  const magic = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
  if (magic !== 'ATWN') throw new Error('not a towns file');
  const version = v.getUint16(4, true);
  if (version !== 1) throw new Error(`towns file version ${version}, this reader knows 1`);
  const n = v.getUint32(8, true), m = v.getUint32(12, true);
  const namesLen = v.getUint32(16, true), countriesLen = v.getUint32(20, true);
  let o = HEADER;
  const lat = new Int16Array(buf, o, n); o += 2 * n;
  const lon = new Int16Array(buf, o, n); o += 2 * n;
  const population = new Uint32Array(buf, o, n); o += 4 * n;
  const country = new Uint8Array(buf, o, n); o += n;
  const text = new TextDecoder();
  const names = n ? text.decode(new Uint8Array(buf, o, namesLen)).split('\n') : []; o += namesLen;
  const rows = m ? text.decode(new Uint8Array(buf, o, countriesLen)).split('\n') : []; o += countriesLen;
  if (names.length !== n || rows.length !== m || o !== buf.byteLength) throw new Error('towns file is cut short or has extra bytes');
  const countries = rows.map((r) => { const [code, name] = r.split('\t'); return { code, name: name ?? code }; });
  return { count: n, lat, lon, population, country, names, keys: names.map(simplify), countries };
}

export const latOf = (t: Towns, i: number) => (t.lat[i] * 90) / SCALE;
export const lonOf = (t: Towns, i: number) => (t.lon[i] * 180) / SCALE;
export const countryOf = (t: Towns, i: number) => t.countries[t.country[i]].name;

/**
 * Towns whose name starts with the query, or has a word that does ("york" finds New York).
 * Whole-name starts come first; inside each group the larger town wins, which is the file's order.
 */
export function findTowns(t: Towns, query: string, limit = 6): number[] {
  const q = simplify(query);
  if (!q) return [];
  const starts: number[] = [], inside: number[] = [];
  const word = ' ' + q;
  for (let i = 0; i < t.count && starts.length < limit; i++) {
    const k = t.keys[i];
    if (k.startsWith(q)) starts.push(i);
    else if (inside.length < limit && k.includes(word)) inside.push(i);
  }
  return [...starts, ...inside].slice(0, limit);
}

/** "1.5 million people", "572,000 people", "15,300 people". */
export function peopleText(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} million people`;
  const r = n >= 1e5 ? Math.round(n / 1000) * 1000 : Math.round(n / 100) * 100;
  return `${r.toLocaleString('en-US')} people`;
}
