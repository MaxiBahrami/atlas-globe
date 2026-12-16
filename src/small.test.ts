import { describe, expect, it } from 'vitest';
import { bucketOf, fileFor, findSmall, headOf, readSmall } from './small';

const FILE = [
  'ATWN-SMALL\t1\t70',
  'skanor med falsterbo\tSkanör med Falsterbo\t\t55.400\t12.850\t7077\tSE',
  'ely\tEly\t\t39.247\t-114.889\t4134\tUS',
  'new york mills\tNew York Mills\t\t43.105\t-75.291\t3308\tUS',
  'пушкино\tPushkino\tПушкино\t56.010\t37.847\t9000\tRU',
  'pushkino\tPushkino\t\t56.010\t37.847\t9000\tRU',
  'elyria heights\tElyria Heights\t\t41.4\t-82.1\t1200\tUS',
  'skarsta\tSkarsta\t\t59.0\t17.0\t14000\tSE',
].join('\n');

describe('the smaller towns', () => {
  it('names each file as the pipeline does', () => {
    // pipeline/test_towns.py pins the same numbers.
    expect(['sanj', 'ely', 'моск', '京都', 'york'].map(bucketOf)).toEqual([109, 167, 64, 130, 70]);
    expect(headOf('san jose del monte')).toBe('sanj');
    expect(fileFor('San José')).toBe(`small/${bucketOf('sanj').toString(16).padStart(2, '0')}.txt`);
    expect(fileFor('  ')).toBeNull();
    expect(fileFor('ys')).toBeNull();
    expect(fileFor('ely')).toBe(`small/${bucketOf('ely').toString(16)}.txt`);
  });

  it('reads a file and finds by name, by a word inside and by a typo', () => {
    const rows = readSmall(FILE);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({ key: 'skanor med falsterbo', name: 'Skanör med Falsterbo', as: '', lat: 55.4, lon: 12.85, population: 7077, code: 'SE' });
    expect(findSmall(rows, 'Ely').map((h) => [h.town.name, h.tier])).toEqual([['Ely', 0], ['Elyria Heights', 1]]);
    expect(findSmall(rows, 'york')[0].town.name).toBe('New York Mills');
    expect(findSmall(rows, 'skanör')[0].town.name).toBe('Skanör med Falsterbo');
    // A missed letter comes before a wrong one, though Skarsta ("skar…", one wrong letter) has twice the people.
    expect(findSmall(rows, 'skanr').map((h) => [h.town.name, h.tier])).toEqual([['Skanör med Falsterbo', 1.5], ['Skarsta', 2]]);
    // One hit per town, by the way it was found best.
    const p = findSmall(rows, 'Пушкино');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ tier: 0.5, town: { as: 'Пушкино' } });
    expect(() => readSmall('ATWN-NAMES\t1\t3')).toThrow();
  });
});
