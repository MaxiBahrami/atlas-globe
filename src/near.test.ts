import { describe, expect, it } from 'vitest';
import { areasInView, boxOf, fileOf, readNear, readNearIndex } from './near';

describe('the smaller towns by area', () => {
  it('works out an area’s box from its name, as the pipeline does', () => {
    // pipeline/test_towns.py pins the same boxes.
    expect(boxOf('')).toEqual([-90, -180, 90, 180]);
    expect(boxOf('2')).toEqual([0, -180, 90, 0]);
    expect(boxOf('31')).toEqual([0, 90, 45, 180]);
    expect(boxOf('3021')).toEqual([22.5, 22.5, 33.75, 45]);
    expect(fileOf('')).toBe('near/all.txt');
  });

  it('reads the index and an area', () => {
    expect(readNearIndex('ATWN-NEAR-INDEX\t1\t2\n30\n31')).toEqual(['30', '31']);
    expect(() => readNearIndex('ATWN-NEAR-INDEX\t1\t3\n30')).toThrow();
    expect(readNear('ATWN-NEAR\t1\t30\nTorekov\t56.426\t12.627\t1100\tSE')).toEqual([{ name: 'Torekov', lat: 56.426, lon: 12.627, population: 1100, code: 'SE' }]);
  });

  it('picks the areas in view, nearest first, across the date line too', () => {
    const areas = ['30', '31', '20', '21', '0', '1'];
    // Skåne (56 N, 13 E) is in 32 (45..90 N, 0..90 E); 30 ends at 45 N, 33 starts at 90 E.
    expect(areasInView(['32', '30', '33'], 56, 13, 1)).toEqual(['32']);
    expect(areasInView(areas, 10, 89, 2)).toEqual(['30', '31']);
    expect(areasInView(['20', '21', '31'], 10, 179.5, 1)).toEqual(['31', '20']); // 20 starts at 180 W
    expect(areasInView(areas, -30, 150, 1)).toEqual(['1']);
    expect(areasInView(['32', '30', '33', '31'], 50, 45, 40, 2)).toHaveLength(2);
  });
});
