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
 * The exact name comes first ("york" is York); after that bigger towns win, and a name that starts
 * with the query counts as four times the people of one that only has the word inside.
 */
export function findTowns(t: Towns, query: string, limit = 6): number[] {
  const q = simplify(query);
  if (!q) return [];
  const exact: number[] = [], found: { i: number; score: number }[] = [];
  const word = ' ' + q;
  // The file is largest first, so the first few of each kind are the ones that can win. The whole list is
  // still read (about a millisecond), so a small town with exactly that name is never missed.
  let starts = 0, inside = 0;
  for (let i = 0; i < t.count; i++) {
    const k = t.keys[i];
    if (k === q) exact.push(i);
    else if (k.startsWith(q)) { if (starts++ < limit) found.push({ i, score: t.population[i] * 4 }); }
    else if (k.includes(word)) { if (inside++ < limit) found.push({ i, score: t.population[i] }); }
  }
  found.sort((a, b) => b.score - a.score);
  return [...exact, ...found.map((f) => f.i)].slice(0, limit);
}

/** "1.5 million people", "572,000 people", "15,300 people". */
export function peopleText(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} million people`;
  const r = n >= 1e5 ? Math.round(n / 1000) * 1000 : Math.round(n / 100) * 100;
  return `${r.toLocaleString('en-US')} people`;
}
