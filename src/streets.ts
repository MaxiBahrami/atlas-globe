/**
 * Into the streets: on a host with a street map (EDUFY's Atlas), zooming on past the globe's closest view opens the
 * map there. Only the area (a square of `step` degrees, about 5 km) goes where a server sees it; the exact point the
 * globe was looking at can go after a '#', which browsers never send.
 */
export interface Streets {
  /** The map's address with {cell} ("59.30,18.05": the area's south-west corner), {lat} and {lon}. */
  url: string;
  /** The area's size in degrees. */
  step: number;
}

/** How far past the closest view (in steps of e) carries you in: about four turns of a mouse wheel. */
export const PUSH = 0.6;

export function streetsAddress(s: Streets, lat: number, lon: number): string {
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  lat = Math.max(-89.99, Math.min(89.99, lat));
  const corner = (v: number) => (Math.floor(v / s.step) * s.step).toFixed(2);
  return s.url.replace('{cell}', `${corner(lat)},${corner(lon)}`).replace('{lat}', lat.toFixed(5)).replace('{lon}', lon.toFixed(5));
}

/** How much a zoom past the closest view pushes on: 0 unless zooming in beyond it. */
export function overshoot(alt: number, factor: number, minAlt: number): number {
  const want = alt * factor;
  return factor < 1 && want < minAlt ? Math.log(minAlt / Math.max(want, 1e-12)) : 0;
}
