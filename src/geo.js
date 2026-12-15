const RAD = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalize = (a) => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
export function direction(latDeg, lonDeg) {
    const lat = latDeg * RAD, lon = lonDeg * RAD;
    return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
}
export function latLonOf(v) {
    const n = normalize(v);
    return { lat: Math.asin(Math.max(-1, Math.min(1, n[1]))) / RAD, lon: Math.atan2(n[0], n[2]) / RAD };
}
/** Distance along the ray to the unit sphere, or null when it misses. */
export function hitSphere(origin, dir, radius = 1) {
    const b = dot(origin, dir);
    const c = dot(origin, origin) - radius * radius;
    const h = b * b - c;
    if (h < 0)
        return null;
    const t = -b - Math.sqrt(h);
    return t > 0 ? t : null;
}
/** Great-circle distance in km between two places. */
export function kmBetween(a, b) {
    const d = Math.acos(Math.max(-1, Math.min(1, dot(direction(a.lat, a.lon), direction(b.lat, b.lon)))));
    return d * 6371;
}
export function cameraOf(view) {
    const up = direction(view.lat, view.lon);
    const pos = scale(up, 1 + view.alt);
    const f = scale(up, -1);
    // Keep north up on screen: the right vector is east at this place.
    const east = normalize(cross([0, 1, 0], up).every((x) => Math.abs(x) < 1e-6) ? [1, 0, 0] : cross([0, 1, 0], up));
    const r = east;
    const u = cross(r, f);
    return { pos, f, r, u };
}
/** The ray through a screen point (-1..1 on both axes, y up). */
export function rayOf(cam, x, y, tanX, tanY) {
    return normalize(add(cam.f, add(scale(cam.r, x * tanX), scale(cam.u, y * tanY))));
}
/** Where a place lands on screen (-1..1), or null when it is behind the Earth or the camera. */
export function project(cam, p, tanX, tanY) {
    const v = add(p, scale(cam.pos, -1));
    // Hidden behind the horizon: a surface point is seen only when the camera is above its tangent plane.
    if (dot(p, cam.pos) < 1)
        return null;
    const z = dot(v, cam.f);
    if (z <= 0)
        return null;
    return { x: dot(v, cam.r) / z / tanX, y: dot(v, cam.u) / z / tanY };
}
