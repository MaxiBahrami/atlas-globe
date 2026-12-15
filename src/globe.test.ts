import { describe, expect, it } from 'vitest';
import { subsolarPoint, sunElevation } from './sun';
import { cameraOf, direction, hitSphere, kmBetween, latLonOf, project, rayOf } from './geo';
import { contains, countriesOf, decodeArcs, focusOf } from './topo';
import { blockAround, levelFor, spanOf, tileUrl } from './tiles';
import { readFileSync } from 'node:fs';

describe('the sun', () => {
  it('is over the Tropic of Cancer at the June solstice and the Tropic of Capricorn in December', () => {
    expect(subsolarPoint(new Date('2026-06-21T12:00:00Z')).lat).toBeCloseTo(23.44, 0);
    expect(subsolarPoint(new Date('2026-12-21T12:00:00Z')).lat).toBeCloseTo(-23.44, 0);
  });
  it('is near longitude 0 at noon UTC, within the equation of time (at most 4.1°)', () => {
    for (const d of ['2026-02-11', '2026-05-14', '2026-11-03']) expect(Math.abs(subsolarPoint(new Date(`${d}T12:00:00Z`)).lon)).toBeLessThan(4.2);
  });
  it('is up in Stockholm on a December noon and down at midnight', () => {
    const sthlm = { lat: 59.33, lon: 18.07 };
    expect(sunElevation(sthlm, new Date('2026-12-15T11:00:00Z'))).toBeGreaterThan(5);
    expect(sunElevation(sthlm, new Date('2026-12-15T23:00:00Z'))).toBeLessThan(-40);
  });
});

describe('the geometry', () => {
  it('turns a place into a direction and back', () => {
    for (const [lat, lon] of [[59.33, 18.07], [-33.9, 151.2], [0, -179.9], [89, 10]]) {
      const back = latLonOf(direction(lat, lon));
      expect(back.lat).toBeCloseTo(lat, 6);
      expect(back.lon).toBeCloseTo(lon, 6);
    }
  });
  it('measures Stockholm to Luxembourg as about 1,320 km, and a quarter of the Earth as 10,007 km', () => {
    expect(kmBetween({ lat: 59.3293, lon: 18.0686 }, { lat: 49.6116, lon: 6.1319 })).toBeGreaterThan(1300);
    expect(kmBetween({ lat: 59.3293, lon: 18.0686 }, { lat: 49.6116, lon: 6.1319 })).toBeLessThan(1345);
    expect(kmBetween({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })).toBeCloseTo(10007.5, 0);
  });
  it('sees the place right under the camera in the middle of the screen, and picks it back from there', () => {
    const view = { lat: 48.86, lon: 2.35, alt: 0.5 };
    const cam = cameraOf(view);
    const s = project(cam, direction(view.lat, view.lon), 0.5, 0.3)!;
    expect(Math.abs(s.x) + Math.abs(s.y)).toBeLessThan(1e-9);
    const rd = rayOf(cam, 0, 0, 0.5, 0.3);
    const t = hitSphere(cam.pos, rd)!;
    const hit = latLonOf([cam.pos[0] + rd[0] * t, cam.pos[1] + rd[1] * t, cam.pos[2] + rd[2] * t]);
    expect(hit.lat).toBeCloseTo(view.lat, 6);
    expect(hit.lon).toBeCloseTo(view.lon, 6);
  });
  it('keeps north up and hides places behind the Earth', () => {
    const cam = cameraOf({ lat: 0, lon: 0, alt: 1 });
    expect(project(cam, direction(10, 0), 1, 1)!.y).toBeGreaterThan(0);
    expect(project(cam, direction(0, 10), 1, 1)!.x).toBeGreaterThan(0);
    expect(project(cam, direction(0, 180), 1, 1)).toBeNull();
  });
});

describe('the borders', () => {
  const topo = JSON.parse(readFileSync('public/data/countries-50m.json', 'utf8'));
  const countries = countriesOf(topo);
  const named = (n: string) => countries.find((c) => c.name === n)!;
  it('reads every country', () => {
    expect(countries.length).toBeGreaterThan(230);
    expect(decodeArcs(topo).length).toBe(topo.arcs.length);
  });
  it('finds the right country for a place', () => {
    expect(contains(named('Sweden'), 15, 62)).toBe(true); // inland: Stockholm's own centre is on the water at this detail
    expect(contains(named('Norway'), 15, 62)).toBe(false);
    expect(contains(named('Luxembourg'), 6.13, 49.61)).toBe(true);
    expect(contains(named('France'), 6.13, 49.61)).toBe(false);
    expect(contains(named('Brazil'), -47.9, -15.8)).toBe(true);
  });
  it('frames a country: Luxembourg close, Russia far', () => {
    expect(focusOf(named('Luxembourg')).alt).toBeLessThan(focusOf(named('Russia')).alt);
  });
});

describe('the close-up tiles', () => {
  it('asks NASA for the land by day as JPEG and the lights at night as PNG, on the same grid', () => {
    expect(tileUrl('day', 7, 12, 87)).toBe('https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_NextGeneration/default/default/500m/7/12/87.jpeg');
    expect(tileUrl('night', 7, 12, 87)).toBe('https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_Black_Marble/default/default/500m/7/12/87.png');
  });
  it('picks finer tiles as the view gets closer, never past 500 m', () => {
    expect(levelFor(1)).toBeLessThan(levelFor(0.01));
    expect(levelFor(0.000001)).toBe(7);
  });
  it('covers Stockholm with tiles of the right size', () => {
    const b = blockAround(59.33, 18.07, 2, 7);
    expect(b.box[0]).toBeLessThanOrEqual(18.07 - 2 + spanOf(7));
    expect(b.box[2]).toBeGreaterThanOrEqual(18.07);
    expect(b.box[1]).toBeLessThanOrEqual(59.33);
    expect(b.box[3]).toBeGreaterThanOrEqual(59.33);
    expect(b.cols).toBeLessThanOrEqual(8);
  });
});

describe('the towns file', async () => {
  const { readTowns, findTowns, latOf, lonOf, countryOf, peopleText, simplify } = await import('./towns');
  // Written by the Python pipeline's tests: the same bytes are checked on both sides.
  const bytes = readFileSync('pipeline/fixtures/sample.bin');
  const towns = readTowns(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const named = (n: string) => towns.names.indexOf(n);

  it('reads what Python wrote, largest first', () => {
    expect(towns.names[0]).toBe('São Paulo');
    expect(towns.count).toBe(10); // Paris 06 Luxembourg was left out as a district of Paris
    expect(towns.names).not.toContain('Paris 06 Luxembourg');
    expect([...towns.population]).toEqual([...towns.population].sort((a, b) => b - a));
  });
  it('puts each town in the right place and country', () => {
    const i = named('Stockholm');
    expect(kmBetween({ lat: latOf(towns, i), lon: lonOf(towns, i) }, { lat: 59.32938, lon: 18.06871 })).toBeLessThan(0.7);
    expect(countryOf(towns, i)).toBe('Sweden');
    expect(lonOf(towns, named('Suva'))).toBeCloseTo(178.44, 1);
  });
  it('finds towns without accents, by any word, largest first', () => {
    expect(findTowns(towns, 'sao').map((i) => towns.names[i])).toEqual(['São Paulo']);
    expect(findTowns(towns, 'GOTE').map((i) => towns.names[i])).toEqual(['Göteborg']);
    expect(findTowns(towns, 'alzette').map((i) => towns.names[i])).toEqual(['Esch-sur-Alzette']);
    expect(findTowns(towns, 'spring').map((i) => towns.population[i])).toEqual([155929, 114394]);
    expect(findTowns(towns, 'paris').map((i) => towns.names[i])).toEqual(['Paris']);
    expect(findTowns(towns, 'marseille').map((i) => towns.names[i])).toEqual(['Marseille 01']);
    expect(findTowns(towns, '   ')).toEqual([]);
    expect(simplify('Esch-sur-Alzette')).toBe('esch sur alzette');
  });
  it('refuses a broken file', () => {
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    new Uint8Array(copy)[0] = 0;
    expect(() => readTowns(copy)).toThrow('not a towns file');
    expect(() => readTowns(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - 2))).toThrow();
  });
  it('says how many people live there in plain words', () => {
    expect(peopleText(1515017)).toBe('1.5 million people');
    expect(peopleText(10021295)).toBe('10 million people');
    expect(peopleText(572799)).toBe('573,000 people');
    expect(peopleText(15321)).toBe('15,300 people');
  });
});
