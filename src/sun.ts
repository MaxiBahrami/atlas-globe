/**
 * Where the sun is overhead at a given moment (the subsolar point), from the NOAA solar position
 * equations. Good to a fraction of a degree, which is far below what the eye can see on a globe.
 */
export interface LatLon { lat: number; lon: number } // degrees

const RAD = Math.PI / 180;

export function julianDay(date: Date): number {
  return date.getTime() / 86_400_000 + 2_440_587.5;
}

export function subsolarPoint(date: Date): LatLon {
  const jc = (julianDay(date) - 2_451_545) / 36_525; // Julian centuries since J2000
  const meanLong = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const meanAnom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const ecc = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const center = Math.sin(meanAnom * RAD) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
    + Math.sin(2 * meanAnom * RAD) * (0.019993 - 0.000101 * jc) + Math.sin(3 * meanAnom * RAD) * 0.000289;
  const trueLong = meanLong + center;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos(omega * RAD);
  const declination = Math.asin(Math.sin(obliq * RAD) * Math.sin(appLong * RAD)) / RAD;

  const y = Math.tan((obliq / 2) * RAD) ** 2;
  const eqTime = 4 / RAD * (y * Math.sin(2 * meanLong * RAD) - 2 * ecc * Math.sin(meanAnom * RAD)
    + 4 * ecc * y * Math.sin(meanAnom * RAD) * Math.cos(2 * meanLong * RAD)
    - 0.5 * y * y * Math.sin(4 * meanLong * RAD) - 1.25 * ecc * ecc * Math.sin(2 * meanAnom * RAD)); // minutes

  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  let lon = -(utcMinutes + eqTime - 720) / 4;
  lon = ((lon + 540) % 360) - 180;
  return { lat: declination, lon };
}

/** Is it day at this place? Positive: the sun is above the horizon (degrees of elevation, roughly). */
export function sunElevation(place: LatLon, date: Date): number {
  const s = subsolarPoint(date);
  const a = place.lat * RAD, b = s.lat * RAD, dl = (place.lon - s.lon) * RAD;
  const cosAngle = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(dl);
  return 90 - Math.acos(Math.max(-1, Math.min(1, cosAngle))) / RAD;
}
