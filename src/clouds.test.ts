import { describe, expect, it } from 'vitest';
import { cloudMap, cloudUrl, dayBefore, feather, seenShare } from './clouds';

const px = (...rgb: number[][]) => new Uint8ClampedArray(rgb.flatMap(([r, g, b]) => [r, g, b, 255]));
const SEA = [10, 20, 60], DESERT = [205, 170, 110], ICE = [235, 240, 245], CLOUD = [240, 240, 245], GLARE = [170, 175, 180], NONE = [0, 0, 0];

describe('yesterday', () => {
  it('names UTC days as NASA does, across a month and a year', () => {
    expect(dayBefore(new Date('2026-12-15T22:00:00Z'), 1)).toBe('2026-12-14');
    expect(dayBefore(new Date('2027-01-01T00:30:00Z'), 1)).toBe('2026-12-31');
    expect(dayBefore(new Date('2026-03-01T12:00:00Z'), 2)).toBe('2026-02-27');
  });

  it('asks NASA, or a host relay, for one satellite and one day', () => {
    const nasa = cloudUrl(null, 'NOAA21', '2026-12-14', 4096);
    expect(nasa).toContain('LAYERS=VIIRS_NOAA21_CorrectedReflectance_TrueColor');
    expect(nasa).toContain('WIDTH=4096&HEIGHT=2048&TIME=2026-12-14');
    expect(cloudUrl('/atlas/clouds/{sat}/{date}/{width}', 'NOAA20', '2026-12-14', 2048)).toBe('/atlas/clouds/NOAA20/2026-12-14/2048');
  });
});

describe('the cloud map', () => {
  // One pixel each: a cloud over the sea, open sea, desert, ice on the ordinary Earth, glare in one picture only,
  // a pixel neither satellite saw, and a cloud only one satellite saw.
  const a = px(CLOUD, SEA, DESERT, ICE, GLARE, NONE, CLOUD);
  const b = px(CLOUD, SEA, DESERT, ICE, SEA, NONE, NONE);
  const base = px(SEA, SEA, DESERT, ICE, SEA, SEA, SEA);
  const map = cloudMap(a, b, base);
  const cloud = (i: number) => map[i * 4];
  const seen = (i: number) => map[i * 4 + 1];

  it('finds white over the sea', () => expect(cloud(0)).toBeGreaterThan(230));
  it('leaves the sea and the desert clear', () => { expect(cloud(1)).toBe(0); expect(cloud(2)).toBeLessThan(10); });
  it('does not take the ice for cloud', () => expect(cloud(3)).toBeLessThan(10));
  it('drops glare that only one satellite saw', () => expect(cloud(4)).toBe(0));
  it('marks what no satellite saw', () => { expect(seen(5)).toBe(0); expect(seen(0)).toBe(255); });
  it('uses the one satellite that saw a place', () => { expect(seen(6)).toBe(255); expect(cloud(6)).toBeGreaterThan(230); });
  it('works with one picture missing', () => expect(cloudMap(null, b, base)[0]).toBeGreaterThan(230));
  it('counts how much was seen', () => expect(seenShare(map)).toBeCloseTo(6 / 7));
});

describe('the edge of what was seen', () => {
  it('fades in from the edge instead of a hard line, and stays unseen outside', () => {
    // 1 pixel wide is enough to test the columns; seen in the top 20 rows of 40.
    const w = 4, h = 40, map = new Uint8Array(w * h * 4);
    for (let y = 0; y < 20; y++) for (let x = 0; x < w; x++) map[(y * w + x) * 4 + 1] = 255;
    feather(map, w, h, 4);
    const seen = (y: number) => map[(y * w) * 4 + 1];
    expect(seen(5)).toBe(255);            // well inside
    expect(seen(17)).toBeGreaterThan(0);  // near the edge: partly
    expect(seen(17)).toBeLessThan(255);
    expect(seen(16)).toBeGreaterThanOrEqual(seen(17));
    expect(seen(20)).toBe(0);             // outside stays unseen
    expect(seen(30)).toBe(0);
  });
});
