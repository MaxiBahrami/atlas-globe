/**
 * The smaller towns (1,000 to 15,000 people), for search only: never drawn, so never fetched with the globe. They come
 * in 256 files by the head of each name (its first 4 letters, spaces left out; see pipeline/towns_format.py, "the
 * smaller towns"), and a search fetches only the file of what was typed.
 */
import { simplify, typoTier, Typos } from './towns';

export interface SmallTown {
  key: string;        // the name searched, simplified
  name: string;       // the town's own name
  as: string;         // the other name it was found by ("" when its own)
  lat: number;
  lon: number;
  population: number;
  code: string;       // the country, ISO 3166 alpha-2
}

/** A small town found by search, with the same tiers and scores as findTowns() so the two lists can be merged. */
export interface SmallHit {
  town: SmallTown;
  tier: number;
  score: number;
}

export const BUCKETS = 256;
export const HEAD = 4;

/** The first 4 letters of a simplified name, spaces left out; the same as head_of() in the pipeline. */
export const headOf = (key: string) => [...key.replace(/ /g, '')].slice(0, HEAD).join('');

/** FNV-1a over a head's code points; the same as bucket_of() in the pipeline. */
export function bucketOf(head: string): number {
  let h = 0x811c9dc5;
  for (const ch of head) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h % BUCKETS;
}

/** The file a search for `query` needs, or null before its 3rd letter (each letter would fetch a file, for names that
 * short there are none worth it). */
export function fileFor(query: string): string | null {
  const head = headOf(simplify(query));
  return [...head].length >= 3 ? `small/${bucketOf(head).toString(16).padStart(2, '0')}.txt` : null;
}

export function readSmall(text: string): SmallTown[] {
  const rows = text.split('\n');
  const [magic, version] = rows[0].split('\t');
  if (magic !== 'ATWN-SMALL' || version !== '1') throw new Error('not a small towns file this reader knows');
  return rows.slice(1).filter(Boolean).map((r) => {
    const [key, name, as, lat, lon, people, code] = r.split('\t');
    return { key, name, as, lat: +lat, lon: +lon, population: +people, code };
  });
}

/**
 * Small towns for what someone typed, as findTowns() ranks them: the exact name (another name a little after), then
 * names that start with it or have a word that does, then from 4 letters names a typo or two away (only letters left out
 * first). One hit per town.
 */
export function findSmall(rows: SmallTown[], query: string, limit = 8): SmallHit[] {
  const q = simplify(query);
  if (!q) return [];
  const word = ' ' + q;
  const best = new Map<string, SmallHit>();
  const offer = (town: SmallTown, tier: number, score: number) => {
    const id = `${town.name}|${town.lat}|${town.lon}`, b = best.get(id);
    if (!b || tier < b.tier || (tier === b.tier && score > b.score)) best.set(id, { town, tier, score });
  };
  for (const r of rows) {
    const other = r.as ? 0.5 : 1;
    if (r.key === q) offer(r, r.as ? 0.5 : 0, r.population);
    else if (r.key.startsWith(q)) offer(r, 1, r.population * 4 * other);
    else if (r.key.includes(word)) offer(r, 1, r.population * other);
  }
  if (best.size < limit && q.length >= 4) {
    const most = q.length >= 8 ? 2 : 1, near = new Typos(q, most);
    for (const r of rows) {
      const d = near.to(r.key);
      if (d <= most) offer(r, typoTier(q, r.key, most), r.population / (r.as ? 2 + 6 * d : 1 + 3 * d));
    }
  }
  return [...best.values()].sort((a, b) => a.tier - b.tier || b.score - a.score).slice(0, limit);
}
