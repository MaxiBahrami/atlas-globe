import './style.css';
import { Globe } from './globe';
import { cameraOf, direction, hitSphere, latLonOf, project, rayOf, type View } from './geo';
import { countriesOf, focusOf, type Country } from './topo';
import { subsolarPoint, sunElevation } from './sun';
import { blockAround, levelFor, setTileSource, stitch } from './tiles';
import { countryOf, findTowns, latOf, lonOf, peopleText, readLocalNames, readTowns, type Towns } from './towns';
import { fileFor, findSmall, readSmall, type SmallTown } from './small';
import { areasInView, fileOf, readNear, readNearIndex, type NearTown } from './near';
import { BASE, CLOUDS, PLACES, STREETS, TILES, type Place } from './config';
import { overshoot, PUSH, streetsAddress } from './streets';
import { loadClouds } from './clouds';
import { countryName, lang, list, num, tr } from './i18n';

if (TILES) setTileSource(TILES);


const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const canvas = $<HTMLCanvasElement>('#globe');
const labels = $<HTMLDivElement>('#labels');
const tip = $<HTMLDivElement>('#tip');
const card = $<HTMLDivElement>('#card');
const search = $<HTMLInputElement>('#search');
const results = $<HTMLUListElement>('#results');
const clock = $<HTMLInputElement>('#clock');
const clockText = $<HTMLSpanElement>('#clock-text');
const status = $<HTMLParagraphElement>('#status');

let globe: Globe;
try { globe = new Globe(canvas); } catch (e) {
  status.textContent = tr('This browser cannot draw the globe (it needs WebGL2).');
  throw e;
}

const FOV = 32 * (Math.PI / 180);
const MIN_ALT = 0.012, MAX_ALT = 5;
const phone = () => innerWidth <= 760;
const view: View = { lat: 30, lon: 10, alt: phone() ? 4.6 : 3.3 };
/** On a wide screen the globe sits right of the text; on a phone it sits above it. */
const shift = (): [number, number] => (phone() ? [0, 0.3] : [0.32, 0]);
let velocity = { lat: 0, lon: 0 };
let flight: { from: View; to: View; start: number; ms: number } | null = null;
let idle = true;
let hover = 0, selected = 0;
let hourOffset = 0;
let countries: Country[] = [];

// ---- loading ----
// Yesterday's real clouds, once the Earth is showing (two pictures of 0.5–2 MB, read in about a tenth of a second).
function loadSky() {
  const go = () => loadClouds(CLOUDS, `${BASE}textures/day-4k.jpg`, small ? 2048 : 4096)
    .then((map) => { if (map) globe.setClouds(map); }).catch(() => { /* the drawn clouds stay */ });
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 }); else setTimeout(go, 500);
}
const small = globe.maxTexture < 8192 || Math.min(screen.width, screen.height) < 700;
const earth = (k: number) => globe.loadImages(`${BASE}textures/day-${k}k.jpg`, `${BASE}textures/night-${k}k.jpg`);
status.textContent = tr('Loading the Earth…');
Promise.all([
  // The 4k Earth (2 MB) shows first; on big screens the sharp 8k one (9 MB) takes its place when it arrives.
  earth(4).then(() => { if (!small) earth(8).catch(() => { /* the 4k Earth stays */ }); }),
  fetch(`${BASE}data/countries-50m.json`).then((r) => r.json()).then((topo) => {
    countries = countriesOf(topo);
    globe.buildMask(countries, small ? 2048 : 4096, small ? 1024 : 2048);
    // Country names in the page's language (Sverige, Suède): the browser knows them by their two-letter code.
    fetch(`${BASE}data/country-codes.json`).then((r) => (r.ok ? r.json() : {})).then((codes: Record<string, string>) => {
      for (const c of countries) { c.code = c.iso ? codes[c.iso] : undefined; c.name = countryName(c.code, c.english); }
    }).catch(() => { /* English names stay */ });
  }),
]).then(() => { status.textContent = ''; document.body.classList.add('ready'); loadTowns(); loadSky(); })
  .catch(() => { status.textContent = tr('The Earth did not load. Check the connection and reload.'); });

// ---- every town on Earth (GeoNames, built by pipeline/build_towns.py), fetched once the globe shows ----
let towns: Towns | null = null;
let townAt = new Float32Array(0); // each town as a point on the unit sphere, x y z
let townsLoaded: Promise<Towns> | null = null;
function loadTowns() {
  townsLoaded ??= fetch(`${BASE}data/towns.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((buf) => {
    const t = readTowns(buf);
    townAt = new Float32Array(t.count * 3);
    for (let i = 0; i < t.count; i++) townAt.set(direction(latOf(t, i), lonOf(t, i)), i * 3);
    towns = t;
    lastView = ''; // pick labels now
    return t;
  });
  townsLoaded.catch(() => { /* search still finds countries and the cities with stories */ });
}

// Other names (Göteborg, München, Москва, 京都): about 480 KB, so only fetched once someone starts to search.
let localNamesAsked = false;
function loadLocalNames() {
  if (localNamesAsked) return;
  localNamesAsked = true;
  loadTowns();
  Promise.all([townsLoaded!, fetch(`${BASE}data/town-names.txt`).then((r) => (r.ok ? r.text() : Promise.reject(r.status)))])
    .then(([t, text]) => {
      t.local = readLocalNames(text, t);
      if (search.value.trim()) search.dispatchEvent(new Event('input')); // the list may now find more
    })
    .catch(() => { localNamesAsked = false; /* English names still work; try again on the next search */ });
}

// The smaller towns (1,000 to 15,000 people, src/small.ts): only searched, so each file comes when a search needs it.
const smallFiles = new Map<string, SmallTown[] | 'loading'>();
function smallFor(query: string): SmallTown[] {
  const file = fileFor(query);
  if (!file) return [];
  const got = smallFiles.get(file);
  if (Array.isArray(got)) return got;
  if (!got) {
    smallFiles.set(file, 'loading');
    fetch(`${BASE}data/${file}`).then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then((text) => {
      smallFiles.set(file, readSmall(text));
      if (fileFor(search.value) === file) search.dispatchEvent(new Event('input')); // the list may now find more
    }).catch(() => smallFiles.delete(file)); // tried again with the next letter
  }
  return [];
}

/** The pinned city (with stories, or coming soon) that this town is, if any: it already has its own pin and card. */
const placeNear = (lat: number, lon: number) => PLACES.find((p) => Math.abs(p.lat - lat) < 0.2 && Math.abs(p.lon - lon) < 0.3);
const placeAt = (t: Towns, i: number) => placeNear(latOf(t, i), lonOf(t, i));
/** The card a town opens: the city it is, or the country whose stories cover it all (Diekirch is Luxembourg's). */
const placeFor = (lat: number, lon: number, code: string) =>
  placeNear(lat, lon) ?? PLACES.find((p) => p.live && p.wholeCountry && p.code === code);
const placeOfTown = (t: Towns, i: number) => placeFor(latOf(t, i), lonOf(t, i), t.countries[t.country[i]].code);

// ---- city lights on top: HTML, so they are sharp, readable and can be tapped ----
const pins = PLACES.map((p) => {
  const b = document.createElement('button');
  b.className = `pin ${p.live ? 'live' : 'soon'}`;
  b.innerHTML = `<span class="dot"></span><span class="name"></span>`;
  (b.querySelector('.name') as HTMLElement).textContent = p.name;
  b.setAttribute('aria-label', p.live ? tr('{0}: {1} places with stories', p.name, num(p.places ?? 0)) : tr('{0}: coming soon', p.name));
  b.addEventListener('click', (e) => { e.stopPropagation(); openPlace(p); });
  labels.appendChild(b);
  return { p, el: b, at: direction(p.lat, p.lon) };
});

/** The open city card's day-or-night line, kept true while the sun slider moves. */
let cardSun: (() => void) | null = null;

/** "Sweden · day there now", "France · night there then" (with the sun slider moved). */
function sunLine(country: string, at: { lat: number; lon: number }) {
  const day = sunElevation(at, now()) > 0, live = hourOffset === 0;
  if (day) return live ? tr('{0} · day there now', country) : tr('{0} · day there then', country);
  return live ? tr('{0} · night there now', country) : tr('{0} · night there then', country);
}

function openPlace(p: Place) {
  flyTo({ lat: p.lat, lon: p.lon, alt: 0.06 });
  selected = globe.countryAt(p.lat, p.lon);
  card.hidden = false;
  card.innerHTML = '';
  const kicker = el('p', 'kicker', '');
  const country = countryName(p.code, p.country);
  cardSun = () => { kicker.textContent = sunLine(country, p); };
  cardSun();
  const title = el('h2', '', p.name);
  const body = el('p', 'body', p.live ? tr('{0} places with stories, waiting in the fog.', num(p.places ?? 0)) : tr('Stories are coming here next.'));
  card.append(kicker, title, body);
  if (p.live && p.url) { const a = el('a', 'go', tr('Open the map')) as HTMLAnchorElement; a.href = p.url; card.append(a); }
  const close = el('button', 'close', tr('Close')); close.addEventListener('click', closeCard); card.append(close);
}

function openTown(t: Towns, i: number) {
  openTownAt(t.names[i], { lat: latOf(t, i), lon: lonOf(t, i) }, countryOf(t, i), t.population[i]);
}

/** A town's card, big or small: where it is, day or night there, how many people, no stories yet. */
function openTownAt(name: string, at: { lat: number; lon: number }, country: string, population: number) {
  flyTo({ ...at, alt: 0.05 });
  selected = globe.countryAt(at.lat, at.lon);
  card.hidden = false;
  card.innerHTML = '';
  const kicker = el('p', 'kicker', '');
  cardSun = () => { kicker.textContent = sunLine(country, at); };
  cardSun();
  card.append(kicker, el('h2', '', name), el('p', 'body', tr('{0}. No stories here yet: the fog is still whole.', peopleText(population))));
  const close = el('button', 'close', tr('Close')); close.addEventListener('click', closeCard); card.append(close);
}

/** A small town's country, named in the page's language (English from the towns file, when it is here). */
const smallCountry = (code: string) => countryName(code, towns?.countries.find((c) => c.code === code)?.name ?? code);

function openCountry(c: Country) {
  const f = focusOf(c);
  flyTo(f);
  selected = c.id;
  cardSun = null;
  const inside = PLACES.filter((p) => (c.code ? p.code === c.code : p.country === c.english));
  const live = inside.filter((p) => p.live);
  card.hidden = false; card.innerHTML = '';
  card.append(el('p', 'kicker', tr('Country')), el('h2', '', c.name),
    el('p', 'body', live.length ? tr('Stories in {0}.', list(live.map((p) => p.name))) : inside.length ? tr('Coming: {0}.', list(inside.map((p) => p.name))) : tr('No stories here yet. Walk it and clear your own fog.')));
  for (const p of live) { const b = el('button', 'go', tr('Go to {0}', p.name)); b.addEventListener('click', () => openPlace(p)); card.append(b); }
  const close = el('button', 'close', tr('Close')); close.addEventListener('click', closeCard); card.append(close);
}

/** Closes the card; the town names it covered come back. */
function closeCard() { card.hidden = true; selected = 0; lastView = ''; }

function el(tag: string, cls: string, text: string) { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = text; return e; }

// ---- moving the camera ----
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
function flyTo(to: View) {
  let dLon = to.lon - view.lon; dLon = ((dLon + 540) % 360) - 180;
  const target = { ...to, lon: view.lon + dLon };
  const distance = Math.hypot(target.lat - view.lat, dLon);
  flight = { from: { ...view }, to: target, start: performance.now(), ms: 1400 + Math.min(1600, distance * 14) };
  idle = false; velocity = { lat: 0, lon: 0 };
}

let drag: { x: number; y: number; t: number; moved: boolean } | null = null;
const pointers = new Map<number, { x: number; y: number }>();
let pinch = 0;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  flight = null; idle = false; velocity = { lat: 0, lon: 0 };
});
canvas.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch > 0) zoomBy(pinch / d);
    pinch = d;
    return;
  }
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    // Degrees per screen pixel at the centre of the view.
    const k = (2 * Math.tan(FOV / 2) * view.alt) / canvas.clientHeight * (180 / Math.PI) * 1.1;
    const dLon = -dx * k / Math.max(0.2, Math.cos(view.lat * Math.PI / 180)), dLat = dy * k;
    view.lon += dLon; view.lat = Math.max(-85, Math.min(85, view.lat + dLat));
    const dt = Math.max(1, performance.now() - drag.t);
    velocity = { lat: dLat / dt * 16, lon: dLon / dt * 16 };
    drag.x = e.clientX; drag.y = e.clientY; drag.t = performance.now();
  } else hoverAt(e.clientX, e.clientY);
});
const release = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = 0;
  if (drag && !drag.moved) clickAt(e.clientX, e.clientY);
  drag = null;
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerleave', () => { hover = 0; tip.hidden = true; });
// The wheel zooms over the globe and over the city and town names on it.
const onWheel = (e: WheelEvent) => { e.preventDefault(); flight = null; idle = false; zoomBy(Math.exp(e.deltaY * 0.0015)); };
canvas.addEventListener('wheel', onWheel, { passive: false });
labels.addEventListener('wheel', onWheel, { passive: false });

function zoomBy(f: number) {
  pushOn(overshoot(view.alt, f, MIN_ALT));
  view.alt = Math.max(MIN_ALT, Math.min(MAX_ALT, view.alt * f));
}

// ---- into the streets (only on a host with a street map) ----
// At the closest view, zooming on fills a small bar; full, the globe dives in and the map opens right there.
const dive = document.createElement('button');
dive.id = 'dive'; dive.type = 'button'; dive.hidden = true;
dive.innerHTML = `<span></span><i></i>`;
dive.querySelector('span')!.textContent = tr('Zoom in further to walk the streets');
dive.addEventListener('click', () => enterStreets());
document.body.append(dive);
let push = 0, pushAt = 0, diving = false;
function pushOn(over: number) {
  if (!STREETS || diving || over <= 0) return;
  push += over; pushAt = performance.now();
  if (push >= PUSH) enterStreets();
}
function enterStreets() {
  if (!STREETS || diving) return;
  diving = true; flight = null; velocity = { lat: 0, lon: 0 };
  const to = streetsAddress(STREETS, view.lat, view.lon);
  const [sx, sy] = shift();
  document.body.style.setProperty('--dive-origin', `${((sx + 1) / 2) * 100}% ${((1 - sy) / 2) * 100}%`);
  document.body.classList.add('to-streets');
  setTimeout(() => location.assign(to), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450);
}
// Back from the map (the page kept in memory): the globe as it was, not mid-dive.
addEventListener('pageshow', () => { diving = false; push = 0; document.body.classList.remove('to-streets'); });
function placeDive(w: number, h: number, dt: number) {
  if (!STREETS) return;
  if (push > 0 && performance.now() - pushAt > 600) push = Math.max(0, push - dt * 0.0008);
  const show = !diving && !flight && view.alt <= MIN_ALT * 1.6;
  dive.hidden = !show;
  if (!show) return;
  const [sx, sy] = shift();
  dive.style.left = `${((sx + 1) / 2) * w}px`;
  dive.style.top = `${((1 - sy) / 2) * h}px`;
  dive.style.setProperty('--p', String(Math.min(1, push / PUSH)));
}

function surfaceAt(clientX: number, clientY: number) {
  const box = canvas.getBoundingClientRect();
  const x = ((clientX - box.left) / box.width) * 2 - 1, y = 1 - ((clientY - box.top) / box.height) * 2;
  const cam = cameraOf(view);
  const tanY = Math.tan(FOV / 2), tanX = tanY * (box.width / box.height);
  const [sx, sy] = shift();
  const rd = rayOf(cam, x - sx, y - sy, tanX, tanY);
  const t = hitSphere(cam.pos, rd);
  if (t == null) return null;
  return latLonOf([cam.pos[0] + rd[0] * t, cam.pos[1] + rd[1] * t, cam.pos[2] + rd[2] * t]);
}

function hoverAt(x: number, y: number) {
  const at = surfaceAt(x, y);
  hover = at ? globe.countryAt(at.lat, at.lon) : 0;
  const c = countries[hover - 1];
  if (c) { tip.hidden = false; tip.textContent = c.name; tip.style.transform = `translate(${x + 14}px, ${y + 14}px)`; }
  else tip.hidden = true;
}

function clickAt(x: number, y: number) {
  const at = surfaceAt(x, y);
  if (!at) return;
  const id = globe.countryAt(at.lat, at.lon);
  if (id) openCountry(countries[id - 1]);
}

// ---- search: cities with stories first, then countries ----
const placeSub = (p: Place) => (p.live ? tr('{0} places with stories', num(p.places ?? 0)) : tr('Coming soon'));
/** A country found by its name in the page's language or in English ("sweden" on the Swedish page too). */
const startsWith = (c: Country, q: string) => c.name.toLowerCase().startsWith(q) || c.english.toLowerCase().startsWith(q);
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  results.innerHTML = '';
  if (!q) { results.hidden = true; return; }
  const hits: { label: string; sub: string; go: () => void }[] = [
    ...PLACES.filter((p) => p.name.toLowerCase().includes(q)).map((p) => ({ label: p.name, sub: placeSub(p), go: () => openPlace(p) })),
    ...countries.filter((c) => startsWith(c, q)).slice(0, 3).map((c) => ({ label: c.name, sub: tr('Country'), go: () => openCountry(c) })),
    // Towns big and small in one list, by how they were found and then by size.
    ...[
      ...(towns ? findTowns(towns, q, 8).flatMap(({ i, as, tier, score }) => {
        const t = towns!, p = placeOfTown(t, i);
        if (p && p.name.toLowerCase().includes(q)) return []; // listed above already
        const label = as ?? t.names[i], aka = as ? `${t.names[i]} · ` : ''; // found by another name: say which town
        if (p) return [{ tier, score, label, sub: aka + placeSub(p), go: () => openPlace(p) }];
        return [{ tier, score, label, sub: `${aka}${countryOf(t, i)} · ${peopleText(t.population[i])}`, go: () => openTown(t, i) }];
      }) : []),
      ...findSmall(smallFor(q), q, 8).map(({ town: s, tier, score }) => {
        const country = smallCountry(s.code), aka = s.as ? `${s.name} · ` : '', p = placeFor(s.lat, s.lon, s.code);
        // Near a city with stories (Mondorf-les-Bains is Luxembourg's): its card, as for a big town there.
        if (p) return { tier, score, label: s.as || s.name, sub: aka + placeSub(p), go: () => openPlace(p) };
        return { tier, score, label: s.as || s.name, sub: `${aka}${country} · ${peopleText(s.population)}`,
          go: () => openTownAt(s.name, { lat: s.lat, lon: s.lon }, country, s.population) };
      }),
    ].sort((a, b) => a.tier - b.tier || b.score - a.score).slice(0, 8),
    ...countries.filter((c) => !startsWith(c, q) && (c.name.toLowerCase().includes(q) || c.english.toLowerCase().includes(q))).slice(0, 2).map((c) => ({ label: c.name, sub: tr('Country'), go: () => openCountry(c) })),
  ].slice(0, 8);
  for (const h of hits) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.append(el('span', 'r-name', h.label), el('span', 'r-sub', h.sub));
    b.addEventListener('click', () => { h.go(); results.hidden = true; search.value = ''; search.blur(); });
    li.append(b); results.append(li);
  }
  results.hidden = hits.length === 0;
  fitResults();
});

/** The list opens downward if it fits, else upward, and is never taller than the room it has. */
function fitResults() {
  if (results.hidden) return;
  const box = (search.closest('.search') ?? search).getBoundingClientRect();
  const below = innerHeight - box.bottom - 16, above = box.top - 16;
  const up = below < Math.min(results.scrollHeight, 260) && above > below;
  results.classList.toggle('up', up);
  results.style.maxHeight = `${Math.max(120, Math.min(430, (up ? above : below) - 6))}px`;
}
addEventListener('resize', fitResults);
search.addEventListener('focus', loadLocalNames);
search.addEventListener('keydown', (e) => { if (e.key === 'Enter') (results.querySelector('button') as HTMLButtonElement | null)?.click(); });

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-go]')) b.addEventListener('click', () => openPlace(PLACES.find((p) => p.id === b.dataset.go)!));

// ---- time: the real sun now, or scrubbed through the day ----
clock.addEventListener('input', () => { hourOffset = Number(clock.value); cardSun?.(); wantDetail(); });
const now = () => new Date(Date.now() + hourOffset * 3_600_000);

// ---- close-up detail from NASA tiles once the camera is low ----
let detailKey = '';
let detailTimer = 0;
function wantDetail() {
  clearTimeout(detailTimer);
  detailTimer = window.setTimeout(async () => {
    if (view.alt > 0.35) { globe.setDetail(null); detailKey = ''; return; }
    const degPerPx = ((2 * Math.tan(FOV / 2) * view.alt) / (canvas.clientHeight * Math.min(2, devicePixelRatio))) * (180 / Math.PI);
    const z = levelFor(degPerPx);
    const half = Math.min(25, (Math.tan(FOV / 2) * view.alt * (canvas.clientWidth / canvas.clientHeight)) * (180 / Math.PI) * 1.3);
    const block = blockAround(view.lat, ((view.lon + 540) % 360) - 180, half, z);
    // Fetch only what can be seen: the land where the sun is up, the lights where it is down (both at dusk).
    const sunUp = sunElevation({ lat: view.lat, lon: ((view.lon + 540) % 360) - 180 }, now());
    const wantDay = sunUp > -8, wantNight = sunUp < 6;
    const key = `${block.z}/${block.row0}/${block.col0}/${block.rows}/${block.cols}/${wantDay}/${wantNight}`;
    if (key === detailKey) return;
    detailKey = key;
    const [day, night] = await Promise.all([wantDay ? stitch(block, 'day') : null, wantNight ? stitch(block, 'night') : null]);
    if (detailKey === key) globe.setDetail(day, night, block.box);
  }, 180);
}

// ---- town names close up: the biggest towns that fit, never on top of each other ----
const MAX_TOWN_LABELS = 16;
/** A town name on the globe: what it says, where its dot is (on the unit sphere) and what a tap opens. */
interface Shown { name: string; aria: string; at: ArrayLike<number>; open: () => void }
let shownTowns: Shown[] = [];
const townLabels = Array.from({ length: MAX_TOWN_LABELS }, (_, k) => {
  const b = document.createElement('button');
  b.className = 'pin town';
  b.hidden = true;
  b.innerHTML = '<span class="dot"></span><span class="name"></span>';
  b.addEventListener('click', (e) => { e.stopPropagation(); shownTowns[k]?.open(); });
  labels.prepend(b); // under the glowing story pins
  return b;
});

// The smaller towns' names (src/near.ts) once the globe is this close: only the areas in view are fetched.
const NEAR_ALT = 0.12;
let nearIndex: string[] | 'loading' | null = null;
const nearFiles = new Map<string, NearTown[] | 'loading'>();
function nearTownsInView(): NearTown[] {
  if (!nearIndex) {
    nearIndex = 'loading';
    fetch(`${BASE}data/near/index.txt`).then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((text) => { nearIndex = readNearIndex(text); lastView = ''; })
      .catch(() => setTimeout(() => { nearIndex = null; }, 30_000)); // offline: try again in a while, not every frame
  }
  if (!Array.isArray(nearIndex)) return [];
  const out: NearTown[] = [];
  for (const area of areasInView(nearIndex, view.lat, view.lon, Math.max(0.3, view.alt * 35))) {
    const got = nearFiles.get(area);
    if (Array.isArray(got)) out.push(...got);
    else if (!got) {
      nearFiles.set(area, 'loading');
      fetch(`${BASE}data/${fileOf(area)}`).then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
        .then((text) => { nearFiles.set(area, readNear(text)); lastView = ''; })
        .catch(() => setTimeout(() => nearFiles.delete(area), 30_000));
    }
  }
  return out.sort((a, b) => b.population - a.population);
}

type Cam = ReturnType<typeof cameraOf>;
function screenOf(cam: Cam, x: number, y: number, z: number, tanX: number, tanY: number, w: number, h: number) {
  const s = project(cam, [x, y, z], tanX, tanY);
  if (!s) return null;
  const [sx, sy] = shift();
  return { x: ((s.x + sx + 1) / 2) * w, y: ((1 - s.y - sy) / 2) * h };
}

function pickTownLabels(cam: Cam, tanX: number, tanY: number, w: number, h: number) {
  shownTowns = [];
  const t = towns;
  if (!t || view.alt > 1.6) return; // from a whole continent down: the biggest that fit, so capitals first
  const taken: { x: number; y: number }[] = [];
  for (const pin of pins) {
    const s = screenOf(cam, pin.at[0], pin.at[1], pin.at[2], tanX, tanY, w, h);
    if (s) taken.push(s);
  }
  // Leave the text panel and the open card alone (a label reaches about 130 px to the right of its dot).
  const c = card.hidden ? null : card.getBoundingClientRect();
  const free = (p: { x: number; y: number }) => p.x > 24 && p.x < w - 24 && p.y > 64 && p.y < h - 56 &&
    (phone() ? p.y < h * 0.55 : p.x > Math.min(420, w * 0.36)) &&
    !(c && p.x > c.left - 140 && p.x < c.right && p.y > c.top - 16 && p.y < c.bottom + 16);
  // Each label as a box: the dot, then the name to its right (about 7 px a letter at 12 px).
  const boxes: { l: number; r: number; t: number; b: number }[] = taken.map((p) => ({ l: p.x - 12, r: p.x + 110, t: p.y - 13, b: p.y + 13 }));
  const fits = (at: ArrayLike<number>, name: string) => {
    const s = screenOf(cam, at[0], at[1], at[2], tanX, tanY, w, h);
    if (!s || !free(s)) return false;
    const box = { l: s.x - 10, r: s.x + 16 + name.length * 7, t: s.y - 12, b: s.y + 12 };
    if (box.r > w - 8) return false; // the name would run off the screen
    if (boxes.some((o) => box.l < o.r + 8 && box.r > o.l - 8 && box.t < o.b && box.b > o.t)) return false;
    boxes.push(box);
    return true;
  };
  for (let i = 0; i < t.count && shownTowns.length < MAX_TOWN_LABELS; i++) {
    const at = townAt.subarray(i * 3, i * 3 + 3);
    if (placeAt(t, i) || !fits(at, t.names[i])) continue;
    const p = placeOfTown(t, i);
    shownTowns.push({ name: t.names[i], aria: `${t.names[i]}, ${countryOf(t, i)}`, at, open: () => (p ? openPlace(p) : openTown(t, i)) });
  }
  // Close up, the smaller towns fill what is left, the biggest first (Torekov by Båstad).
  if (view.alt <= NEAR_ALT) {
    for (const n of nearTownsInView()) {
      if (shownTowns.length >= MAX_TOWN_LABELS) break;
      const p = placeFor(n.lat, n.lon, n.code);
      if (p && Math.abs(p.lat - n.lat) < 0.02 && Math.abs(p.lon - n.lon) < 0.03) continue; // the city's own pin
      const at = direction(n.lat, n.lon);
      if (!fits(at, n.name)) continue;
      const country = smallCountry(n.code);
      shownTowns.push({ name: n.name, aria: `${n.name}, ${country}`, at,
        open: () => (p ? openPlace(p) : openTownAt(n.name, { lat: n.lat, lon: n.lon }, country, n.population)) });
    }
  }
  townLabels.forEach((b, k) => {
    const sh = shownTowns[k];
    if (!sh) { b.hidden = true; return; }
    (b.querySelector('.name') as HTMLElement).textContent = sh.name;
    b.setAttribute('aria-label', sh.aria);
  });
}

function placeTownLabels(cam: Cam, tanX: number, tanY: number, w: number, h: number) {
  townLabels.forEach((b, k) => {
    const sh = shownTowns[k];
    if (!sh) { b.hidden = true; return; }
    const s = screenOf(cam, sh.at[0], sh.at[1], sh.at[2], tanX, tanY, w, h);
    b.hidden = !s;
    if (s) b.style.transform = `translate(${s.x}px, ${s.y}px)`;
  });
}

// ---- every frame ----
let last = performance.now();
let lastView = '';
function frame(t: number) {
  const dt = Math.min(64, t - last); last = t;
  if (flight) {
    const k = Math.min(1, (t - flight.start) / flight.ms), e = ease(k);
    view.lat = flight.from.lat + (flight.to.lat - flight.from.lat) * e;
    view.lon = flight.from.lon + (flight.to.lon - flight.from.lon) * e;
    // Rise a little in the middle of a long flight, as a plane would.
    const lift = Math.sin(Math.PI * k) * Math.min(1.2, Math.hypot(flight.to.lat - flight.from.lat, flight.to.lon - flight.from.lon) / 60);
    view.alt = flight.from.alt * (1 - e) + flight.to.alt * e + lift;
    if (k >= 1) flight = null;
  } else if (!drag) {
    view.lat = Math.max(-85, Math.min(85, view.lat + velocity.lat * (dt / 16)));
    view.lon += velocity.lon * (dt / 16);
    velocity.lat *= 0.92; velocity.lon *= 0.92;
    if (idle) view.lon += dt * 0.0022;
  }
  const sun = subsolarPoint(now());
  const { tanX, tanY, cam } = globe.render(view, sun, { time: t / 1000, hover, selected, clouds: 1, fovY: FOV, shift: shift() });

  const w = canvas.clientWidth, h = canvas.clientHeight;
  const key0 = `${view.lat.toFixed(2)}/${view.lon.toFixed(2)}/${view.alt.toFixed(3)}`;
  for (const pin of pins) {
    const s = project(cam, pin.at, tanX, tanY);
    if (!s || Math.abs(s.x) > 1.2 || Math.abs(s.y) > 1.2) { pin.el.hidden = true; continue; }
    pin.el.hidden = !pin.p.live && view.alt > 1.4;
    const [sx, sy] = shift();
    pin.el.style.transform = `translate(${((s.x + sx + 1) / 2) * w}px, ${((1 - s.y - sy) / 2) * h}px)`;
  }

  placeDive(w, h, dt);
  if (towns && key0 !== lastView) pickTownLabels(cam, tanX, tanY, w, h);
  placeTownLabels(cam, tanX, tanY, w, h);

  const d = now();
  clockText.textContent = hourOffset === 0 ? tr('The sun right now') : tr('{0} h: {1} UTC', `${hourOffset > 0 ? '+' : ''}${hourOffset.toLocaleString(lang)}`, d.toUTCString().slice(17, 22));

  if (key0 !== lastView) { lastView = key0; wantDetail(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
