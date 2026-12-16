# Atlas Globe

A real-time Earth in the browser, written from scratch in **TypeScript and GLSL on raw WebGL2**. No three.js, no globe library, no 3D model.

**[Live demo →](https://maxibahrami.github.io/atlas-globe/)**

![The globe: the Earth with the sun where it really is right now, city lights on the night side](docs/globe.jpg)

It is the front door of **Atlas**, a city exploration game on [biruni.pro](https://biruni.pro/atlas): pick a city on the globe, then walk its streets as the fog lifts one story at a time.

## What it does

- **The real sun.** The day and night line is computed from the date (NOAA's solar position equations), so the globe shows the Earth as it is lit *right now*. A slider moves the sun through the day.
- **City lights at night.** NASA's Black Marble lights fade in as the sun sets, place by place.
- **An atmosphere that scatters light.** A ray march through the air with Rayleigh and Mie scattering gives the blue rim, the orange dusk band and the haze over the day side.
- **Yesterday's real clouds.** NASA's two VIIRS satellites photograph the whole sunlit Earth every day. The globe fetches both pictures of yesterday, keeps the darker of the two pixel by pixel (the sun's glare on the sea is in only one of them), and calls white what is not white on the ordinary Earth (so ice stays ice). Where no satellite could see, in the polar night, drawn clouds take over, faded in so there is no edge. Close to the ground the clouds thin out.
- **Into the streets.** On a site with a street map (EDUFY's Atlas), zooming on past the closest view fills a small bar; full, the globe dives in and the map opens right there. Only the area (about 5 km) goes to the server; the exact point rides after the `#`, which browsers never send.
- **Sun glint on the oceans, cloud shadows and a star field**, all from the same shader.
- **Deep zoom, by day and by night.** Close in, NASA GIBS tiles stream in and are stitched into a detail texture, down to about 500 m per pixel: Blue Marble land where the sun is up, Black Marble city lights where it is down, both at dusk. Auto-exposure keeps a low winter sun readable.
- **Fast first look.** A 2 MB Earth appears first; on big screens the sharp 8k Earth replaces it when it arrives.
- **Countries you can touch.** The borders are rasterised from TopoJSON into a mask (land, border, country id), so the shader can outline and tint the country under the cursor. A click flies there.
- **Every town on Earth.** About 150,000 towns: search them without accents ("sao paulo" finds São Paulo), by their local names ("göteborg", "москва", "京都"), and with typos ("gothenbrug", "new yrok"); as you zoom in, the biggest towns in view get a name, never on top of each other. The 119,000 smaller ones (1,000 to 15,000 people, from Skanör to Torekov) are found by search and, zoomed in close, named on the globe too, without slowing the globe's start.
- **Search** for any country, town or city with stories, fly-to with eased camera paths, drag with inertia, pinch and wheel zoom, and a phone layout.

## How it works

The whole planet is **one full-screen triangle and one fragment shader**. Every pixel casts a ray from the camera and intersects it with a unit sphere analytically. The hit point gives latitude and longitude for texture lookups, and the surface normal gives lighting. Rays that miss the sphere march through the atmosphere shell and fall back to the stars.

That design has some useful properties:

- **No mesh, so no polygon edges** at any zoom level. The silhouette is mathematically round.
- **No seam at the date line.** Equirectangular lookups use `textureGrad` with gradients taken from a continuous direction, so mipmapping does not break where longitude wraps from 180 to −180.
- **The CPU and GPU share the same maths.** `geo.ts` (camera, ray, projection) mirrors the shader exactly, so HTML pins, hover hit-tests and clicks line up with the pixels.

```
src/
  shaders.ts   the GLSL: ray-sphere, atmosphere march, clouds, glint, lights, tone map (ACES)
  clouds.ts    yesterday's clouds from the two satellites' pictures
  streets.ts   the address of the street map under the globe's closest view
  small.ts     the smaller towns, a file at a time as someone searches
  near.ts      the smaller towns by area, for their names close up
  globe.ts     WebGL2 setup, textures and mipmaps, the country mask, the render call
  geo.ts       camera, rays, projection, great-circle distance
  sun.ts       Julian day and the subsolar point (NOAA)
  topo.ts      TopoJSON decoding, point-in-polygon, framing a country
  tiles.ts     NASA GIBS tile levels, the tile block around a place, stitching
  main.ts      the page: input, fly-to, pins, search, cards, the time slider
  config.ts    what a host page can set: data address, tile relay, its cities
  i18n.ts      texts and country names in the page's language
```

## The towns pipeline (Python)

`pipeline/build_towns.py` turns the GeoNames town list into `public/data/towns.bin`, a column-wise binary file the browser views in place with typed arrays: no JSON, no parsing, no copying. The layout is written down in `pipeline/towns_format.py`.

```
header (24 bytes)  magic "ATWN", version, counts, block sizes
lat     int16[n]   lat / 90 * 32767       about 300 m steps
lon     int16[n]   lon / 180 * 32767
people  uint32[n]
country uint8[n]   index into the country block
names   UTF-8, one per line, largest town first
```

Every column starts on a multiple of its own size, so `new Int16Array(buffer, 24, n)` just works. The pipeline leaves out parts of cities and places that no longer exist, and merges the same town listed twice. It uses the standard library only.

Local names go in a second file, `public/data/town-names.txt` (one tab-separated line per town, about 600 KB as served), fetched only when someone starts to search, so the globe never waits for it. Of GeoNames' alternate names it keeps names in Latin letters plus names in the town's own country's script (Москва for Moscow, 京都 for Kyoto, but not the Chinese name of Paris), and leaves out codes, machine-made spellings and names that only wrap the main one ("Kyoto-shi").

Search (`src/towns.ts`) ranks the exact name first, then an exact local name, then names that start with the query or have a word that does, bigger towns first. If that leaves room, it looks for names one typo away (two from 8 letters on), counting two swapped letters as one typo and matching names that are still being typed. Reading all 137,000 names takes a few milliseconds.

The smaller towns (GeoNames' cities1000, less those already in `towns.bin`, and only those with a count of people) are only searched, never drawn, so the globe never fetches them up front. They are split into 256 files, `public/data/small/xx.txt`, by the head of each name: its first 4 letters with spaces left out ("San José" is "sanj"), and each later word of 4 letters or more, so "york" finds New York Mills. A search fetches only the file for what was typed, from its 3rd letter: about 18 KB gzipped, 60 KB at most. They keep other names only in another script (Пушкино); their Latin spellings tripled the size. Their hits are ranked the same way as the big towns' and merged into one list.

For their names on the globe the same towns are also kept by area, in `public/data/near/`: the world is cut in four, and each quarter in four again, until an area holds at most 1,200 towns (268 areas, 3.9 MB, 18 KB gzipped at most). An area is named by its path of quarters, so its box follows from its name and `index.txt` only lists the names. Zoomed in close, the globe fetches the areas in view and lets the smaller towns fill the labels the big ones leave, the biggest first.

```bash
python3 pipeline/build_towns.py --cities downloads/cities15000.zip --small downloads/cities1000.zip \
  --countries downloads/countryInfo.txt --out public/data/towns.bin
python3 -m unittest discover -s pipeline -v
```

The Python tests write `pipeline/fixtures/sample.bin` and `sample-names.txt`, and the TypeScript tests read the same bytes, so the writer and the browser's reader cannot drift apart.

## Run it

```bash
npm install
npm run dev      # http://localhost:5190
npm test         # vitest: the sun, the geometry, the borders, the tiles, the towns file
npm run build
```

Every push to `main` is type-checked, tested (TypeScript and Python) and deployed to GitHub Pages by `.github/workflows/pages.yml`.

## In another site

The same globe is the front page of Atlas on [EDUFY](https://biruni.pro/atlas), in English, Swedish and French. `npm run build:embed` writes one readable script and one stylesheet to `dist-embed/`; the host page provides:

- `<script type="application/json" id="globe-config">`: where the data folder is, addresses for the close-up NASA tiles and yesterday's clouds (so a site can fetch them through itself), and a street map to dive into, and its own cities with their place counts
- `<script type="application/json" id="globe-i18n">`: translations keyed by the English text. Every text in the code goes through `tr('…')` with the English written out, so a host can list them from the built file
- `<html lang>`: numbers and country names follow it (`Intl.NumberFormat`, `Intl.DisplayNames`), using `data/country-codes.json` to turn the border file's ISO numbers into two-letter codes
- the font: `fonts/fonts.css` here, the host's own copy there

## Next

- More cities with stories: Gothenburg, Paris, Berlin and London are pinned as coming soon

## Credits

- **Earth by day:** NASA Blue Marble ([Visible Earth](https://visibleearth.nasa.gov/)). Public domain.
- **Earth at night:** NASA Black Marble 2016 ([NASA Earth Observatory](https://earthobservatory.nasa.gov/features/NightLights)). Public domain.
- **Close-up tiles:** [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api), Blue Marble Next Generation by day and VIIRS Black Marble by night. Loaded live from NASA.
- **Borders:** [Natural Earth](https://www.naturalearthdata.com/) (public domain), via [world-atlas](https://github.com/topojson/world-atlas) (ISC).
- **Towns:** [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns with 1,000 people or more.
- **Font:** Hanken Grotesk, SIL Open Font License 1.1; see `public/fonts/OFL.txt`.

The code is source-available under the [PolyForm Strict License 1.0.0](LICENSE): you may read it and use it for personal, non-commercial purposes, but not change, share or sell it. For any other use, ask me first.
