import { describe, expect, it } from 'vitest';
import { overshoot, PUSH, streetsAddress } from './streets';

const edufy = { url: '/atlas/streets?cell={cell}#at={lat},{lon}', step: 0.05 };

describe('into the streets', () => {
  it('sends only the area to the server, the exact point after #', () => {
    expect(streetsAddress(edufy, 59.3293, 18.0686)).toBe('/atlas/streets?cell=59.30,18.05#at=59.32930,18.06860');
  });
  it('names areas the way EDUFY does (the south-west corner), also west and south', () => {
    expect(streetsAddress(edufy, 49.6116, 6.1319)).toContain('cell=49.60,6.10');
    expect(streetsAddress(edufy, -33.8688, 151.2093)).toContain('cell=-33.90,151.20');
    expect(streetsAddress(edufy, 40.7128, -74.006)).toContain('cell=40.70,-74.05');
  });
  it('wraps a globe turned past the date line', () => {
    expect(streetsAddress(edufy, 10, 370)).toContain('cell=10.00,10.00');
    expect(streetsAddress(edufy, 10, -190)).toContain('cell=10.00,170.00');
  });
  it('pushes only when zooming in past the closest view', () => {
    expect(overshoot(0.05, 0.9, 0.012)).toBe(0);         // still above it
    expect(overshoot(0.012, 1.2, 0.012)).toBe(0);        // zooming out
    expect(overshoot(0.012, Math.exp(-0.15), 0.012)).toBeCloseTo(0.15); // one wheel turn at the bottom
    expect(overshoot(0.013, 0.5, 0.012)).toBeCloseTo(Math.log(0.012 / 0.0065));
    expect(4 * 0.15).toBeGreaterThanOrEqual(PUSH);        // four wheel turns are enough
  });
});
