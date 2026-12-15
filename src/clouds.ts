/**
 * Yesterday's real clouds. NASA's two VIIRS satellites (NOAA-20 and NOAA-21) photograph the whole sunlit Earth
 * every day; GIBS stitches each day into one true-colour picture. The two fly about 50 minutes apart, so the sun's
 * glare on the sea falls in different places: taking the darker of the two, pixel by pixel, removes it. What is
 * white there and not white on the ordinary Earth picture (ice, salt flats) is a cloud.
 *
 * Where no satellite saw anything (the polar night), the map says so and the globe keeps its drawn clouds.
 */

export type Satellite = 'NOAA20' | 'NOAA21';
export const SATELLITES: Satellite[] = ['NOAA20', 'NOAA21'];

const GIBS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0'
  + '&CRS=EPSG:4326&BBOX=-90,-180,90,180&FORMAT=image/jpeg&LAYERS=VIIRS_{sat}_CorrectedReflectance_TrueColor'
  + '&WIDTH={width}&HEIGHT={height}&TIME={date}';

/** A UTC day as NASA names it (2026-12-14), `back` days before `now`. */
export function dayBefore(now: Date, back: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back));
  return d.toISOString().slice(0, 10);
}

/** Where one satellite's picture of one day comes from: NASA itself, or a host's relay ({sat}, {date}, {width}). */
export function cloudUrl(template: string | null, sat: Satellite, date: string, width: number): string {
  return (template ?? GIBS).replace('{sat}', sat).replace('{date}', date)
    .replace('{width}', String(width)).replace('{height}', String(width / 2));
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** A pixel no satellite saw is black (no picture there, not a dark sea). */
const SEEN = 16;

/**
 * The cloud map from the two satellites' pictures and the ordinary Earth, all RGBA of the same size.
 * Red: how much cloud (0–255). Green: 255 where a satellite saw the ground, 0 where none did.
 * Either picture may be missing (null).
 */
export function cloudMap(a: Uint8ClampedArray | null, b: Uint8ClampedArray | null, base: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(base.length);
  for (let i = 0; i < base.length; i += 4) {
    const seenA = !!a && Math.max(a[i], a[i + 1], a[i + 2]) > SEEN;
    const seenB = !!b && Math.max(b[i], b[i + 1], b[i + 2]) > SEEN;
    out[i + 3] = 255;
    if (!seenA && !seenB) continue;
    // White means every colour is bright: the smallest of the three. Glare is in one picture only: the darker wins.
    // Clouds are grey to white, every colour nearly equal; deserts are bright too, but yellow.
    let white = 255, top = 0;
    if (seenA) { white = Math.min(a![i], a![i + 1], a![i + 2]); top = Math.max(a![i], a![i + 1], a![i + 2]); }
    if (seenB) {
      const w = Math.min(b![i], b![i + 1], b![i + 2]);
      if (w < white) { white = w; top = Math.max(b![i], b![i + 1], b![i + 2]); }
    }
    const ground = Math.min(base[i], base[i + 1], base[i + 2]);
    const cloud = smooth(56, 158, white) * smooth(0.6, 0.85, white / Math.max(top, 1)) * (1 - smooth(90, 166, ground));
    out[i] = Math.round(cloud * 255);
    out[i + 1] = 255;
  }
  return out;
}

/**
 * Softens where the satellites stopped seeing (the edge of the polar night, the gaps between passes): green fades
 * from 255 inside to 0 at the edge over about `radius` pixels, so the real clouds hand over to the drawn ones
 * gradually instead of along a jagged line. Everything outside stays 0. Left and right wrap around the Earth.
 */
export function feather(map: Uint8Array, w: number, h: number, radius: number): void {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = map[i * 4 + 1] / 255;
  const tmp = new Float32Array(w * h);
  const span = 2 * radius + 1;
  // Rows: a running sum that wraps around the date line.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += g[row + ((k % w) + w) % w];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / span;
      sum += g[row + (x + radius + 1) % w] - g[row + ((x - radius) % w + w) % w];
    }
  }
  // Columns: past the poles counts as unseen.
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = 0; k <= radius && k < h; k++) sum += tmp[k * w + x];
    for (let y = 0; y < h; y++) {
      const blurred = sum / span;
      // Half-way in the blur is the edge itself: from there inward it climbs to fully seen.
      const v = Math.max(0, Math.min(1, blurred * 2 - 1));
      map[(y * w + x) * 4 + 1] = Math.min(map[(y * w + x) * 4 + 1], Math.round(v * 255));
      const add = y + radius + 1, drop = y - radius;
      if (add < h) sum += tmp[add * w + x];
      if (drop >= 0) sum -= tmp[drop * w + x];
    }
  }
}

/** How much of the map a satellite saw (0–1): a day still being photographed is mostly empty. */
export function seenShare(map: Uint8Array): number {
  let seen = 0;
  for (let i = 1; i < map.length; i += 4) if (map[i] > 127) seen++;
  return seen / (map.length / 4);
}

export interface CloudPixels { raw: true; data: Uint8Array; w: number; h: number; date: string }

function pixels(src: string | HTMLImageElement, w: number, h: number): Promise<Uint8ClampedArray | null> {
  return new Promise((ok) => {
    const draw = (img: HTMLImageElement) => {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, w, h);
      try { ok(g.getImageData(0, 0, w, h).data); } catch { ok(null); }
    };
    if (typeof src !== 'string') { draw(src); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => draw(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

/**
 * Yesterday's clouds (or the day before, if yesterday is not finished yet), `width` pixels around the Earth.
 * Null when neither day could be fetched: the drawn clouds stay.
 */
export async function loadClouds(template: string | null, base: string, width: number, now = new Date()): Promise<CloudPixels | null> {
  const w = width, h = width / 2;
  const ground = await pixels(base, w, h);
  if (!ground) return null;
  for (const back of [1, 2]) {
    const date = dayBefore(now, back);
    const [a, b] = await Promise.all(SATELLITES.map((s) => pixels(cloudUrl(template, s, date, width), w, h)));
    if (!a && !b) continue;
    const data = cloudMap(a, b, ground);
    // December's polar night leaves about a fifth unseen; a day still being photographed leaves far more.
    if (seenShare(data) < 0.55) continue;
    feather(data, w, h, Math.round(w / 90)); // about 4° of fade
    return { raw: true, data, w, h, date };
  }
  return null;
}
