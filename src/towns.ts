/**
 * Every town on Earth, from public/data/towns.bin (written by pipeline/build_towns.py; the layout is
 * described in pipeline/towns_format.py). The columns are viewed in place, so reading the file is
 * instant: no JSON, no copying.
 */
import { countryName, num, tr } from './i18n';

export interface Towns {
  count: number;
  lat: Int16Array;          // lat / 90  * 32767
  lon: Int16Array;          // lon / 180 * 32767
  population: Uint32Array;
  country: Uint8Array;      // index into countries
  names: string[];
  keys: string[];           // names made easy to match: "São Paulo" -> "sao paulo"
  countries: { code: string; name: string }[];
  local: LocalNames | null; // other names, once public/data/town-names.txt has come
}

/** Every other name, flat: names[k] is a name of town[k]. In town order, so largest towns first here too. */
export interface LocalNames {
  town: Uint32Array;
  names: string[];
  keys: string[];
}

/** A town found by search; `as` is the other name it was found by ("Göteborg" for Gothenburg). */
export interface TownHit {
  i: number;
  as?: string;
  /** How it was found (0 exact, 0.5 exact other name, 1 start or word, 1.5 letters left out, 2 other typo) and how
   * strongly: for merging lists. */
  tier: number;
  score: number;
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
  return { count: n, lat, lon, population, country, names, keys: names.map(simplify), countries, local: null };
}

/** Reads public/data/town-names.txt (see pipeline/towns_format.py): a first line, then one line per town. */
export function readLocalNames(text: string, t: Towns): LocalNames {
  const rows = text.split('\n');
  const [magic, version, n] = rows[0].split('\t');
  if (magic !== 'ATWN-NAMES' || version !== '1') throw new Error('not a local names file this reader knows');
  if (Number(n) !== t.count || rows.length !== t.count + 1) throw new Error('local names are for another towns file');
  const town: number[] = [], names: string[] = [];
  for (let i = 0; i < t.count; i++) {
    const row = rows[i + 1];
    if (row) for (const name of row.split('\t')) { town.push(i); names.push(name); }
  }
  return { town: Uint32Array.from(town), names, keys: names.map(simplify) };
}

export const latOf = (t: Towns, i: number) => (t.lat[i] * 90) / SCALE;
export const lonOf = (t: Towns, i: number) => (t.lon[i] * 180) / SCALE;
/** The town's country, named in the page's language. */
export const countryOf = (t: Towns, i: number) => { const c = t.countries[t.country[i]]; return countryName(c.code, c.name); };

/**
 * Towns for what someone typed, best first:
 *   1. the exact name ("york" is York), then an exact other name ("goteborg" is Gothenburg)
 *   2. names that start with it, or have a word that does ("york" finds New York); bigger towns win,
 *      a name that starts with it counts four times the people of one with the word inside, and other
 *      names count half as much as main ones
 *   3. if that leaves room: names one typo away (two from 8 letters on), also while still typing
 *      ("gothenbrug", "munchn", "kyot"); a typo that only left letters out comes first ("skanr" is Skanör before
 *      Skardu): on a phone a missed letter is the usual typo
 * The whole list is read every time (a few milliseconds), so a small town with exactly that name is never missed.
 */
export function findTowns(t: Towns, query: string, limit = 6): TownHit[] {
  const q = simplify(query);
  if (!q) return [];
  const best = new Map<number, { tier: number; score: number; as?: string }>();
  const offer = (i: number, tier: number, score: number, as?: string) => {
    const b = best.get(i);
    if (!b || tier < b.tier || (tier === b.tier && score > b.score)) best.set(i, { tier, score, as });
  };
  const word = ' ' + q;
  // Lists are largest first, so only the first few of each kind can win.
  let starts = 0, inside = 0;
  for (let i = 0; i < t.count; i++) {
    const k = t.keys[i];
    if (k === q) offer(i, 0, t.population[i]);
    else if (k.startsWith(q)) { if (starts++ < limit) offer(i, 1, t.population[i] * 4); }
    else if (k.includes(word)) { if (inside++ < limit) offer(i, 1, t.population[i]); }
  }
  const L = t.local;
  if (L) {
    let lStarts = 0, lInside = 0;
    for (let k = 0; k < L.keys.length; k++) {
      const key = L.keys[k], i = L.town[k];
      if (key === q) offer(i, 0.5, t.population[i], L.names[k]);
      else if (key.startsWith(q)) { if (lStarts++ < limit) offer(i, 1, t.population[i] * 2, L.names[k]); }
      else if (key.includes(word)) { if (lInside++ < limit) offer(i, 1, t.population[i] * 0.5, L.names[k]); }
    }
  }
  if (best.size < limit && q.length >= 4) {
    const most = q.length >= 8 ? 2 : 1;
    const near = new Typos(q, most);
    for (let i = 0; i < t.count; i++) {
      const d = near.to(t.keys[i]);
      if (d <= most) offer(i, typoTier(q, t.keys[i], most), t.population[i] / (1 + 3 * d));
    }
    // An other name only counts for towns whose own name was not near enough: "stokholm" is Stockholm,
    // not Stockholm as "Stokholmas".
    const byOwnName = new Set(best.keys());
    if (L) for (let k = 0; k < L.keys.length; k++) {
      const i = L.town[k];
      if (byOwnName.has(i)) continue;
      const d = near.to(L.keys[k]);
      if (d <= most) offer(i, typoTier(q, L.keys[k], most), t.population[i] / (2 + 6 * d), L.names[k]);
    }
  }
  // An other name only a letter off the town's own (Lisboa, Stokholm; two letters from 8 letters on) is shown
  // as the town's own name.
  const sameAsOwn = (as: string, i: number) => {
    const a = simplify(as), own = t.keys[i], most = own.length >= 8 ? 2 : 1;
    return Math.abs(a.length - own.length) <= most && new Typos(a, most).to(own) <= most;
  };
  return [...best].sort((a, b) => a[1].tier - b[1].tier || b[1].score - a[1].score)
    .slice(0, limit).map(([i, b]) => (b.as && !sameAsOwn(b.as, i) ? { i, as: b.as, tier: b.tier, score: b.score } : { i, tier: b.tier, score: b.score }));
}

/**
 * A typo's tier: 1.5 if every typed letter is in the name's start in the same order and only letters were left out
 * ("skanr" in "skanor", "munchn" in "munchen"), else 2 (a wrong, extra or swapped letter).
 */
export function typoTier(q: string, key: string, most: number): number {
  const start = key.slice(0, q.length + most);
  let j = 0;
  for (let i = 0; i < start.length && j < q.length; i++) if (start[i] === q[j]) j++;
  return j === q.length ? 1.5 : 2;
}

/**
 * How many typos turn the query into a name, or into the start of one (so "munchn" finds "münchen" before
 * it is typed out): changed, missing, extra, or two letters swapped each count one. Above `most`, it stops
 * early and says most + 1.
 */
export class Typos {
  private rows: Int32Array[];
  constructor(private q: string, private most: number) {
    this.rows = [0, 1, 2].map(() => new Int32Array(64));
  }

  to(key: string): number {
    const q = this.q, most = this.most, n = q.length;
    if (key.length < n - most) return most + 1;
    const m = Math.min(key.length, n + most); // only the start of a long name matters
    if (this.rows[0].length <= m) this.rows = [0, 1, 2].map(() => new Int32Array(m + 1));
    let [before, prev, cur] = this.rows;
    for (let j = 0; j <= m; j++) prev[j] = j;
    for (let i = 1; i <= n; i++) {
      cur[0] = i;
      let rowMin = i;
      for (let j = 1; j <= m; j++) {
        const same = q.charCodeAt(i - 1) === key.charCodeAt(j - 1);
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (same ? 0 : 1));
        if (i > 1 && j > 1 && q.charCodeAt(i - 1) === key.charCodeAt(j - 2) && q.charCodeAt(i - 2) === key.charCodeAt(j - 1)) {
          v = Math.min(v, before[j - 2] + 1);
        }
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > most) return most + 1;
      [before, prev, cur] = [prev, cur, before];
    }
    // prev is the last row: the best match against any start of the name that is at least nearly as long
    let d = most + 1;
    for (let j = Math.max(0, n - most); j <= m; j++) if (prev[j] < d) d = prev[j];
    return d;
  }
}

/** "1.5 million people", "572,000 people", "15,300 people" (in the page's language). */
export function peopleText(n: number): string {
  if (n >= 1e6) return tr('{0} million people', num(n / 1e6, n >= 1e7 ? 0 : 1));
  const r = n >= 1e5 ? Math.round(n / 1000) * 1000 : Math.round(n / 100) * 100;
  return tr('{0} people', num(r));
}
