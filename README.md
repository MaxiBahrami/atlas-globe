# Atlas Globe

A real-time Earth in the browser, written from scratch in **TypeScript and GLSL on raw WebGL2**. No three.js, no globe library, no 3D model.

**[Live demo →](https://maxibahrami.github.io/atlas-globe/)**

![The globe: the Earth with the sun where it really is right now, city lights on the night side](docs/globe.jpg)

It is the front door of **Atlas**, a city exploration game on [biruni.pro](https://biruni.pro/atlas): pick a city on the globe, then walk its streets as the fog lifts one story at a time.

## What it does

- **The real sun.** The day and night line is computed from the date (NOAA's solar position equations), so the globe shows the Earth as it is lit *right now*. A slider moves the sun through the day.
- **City lights at night.** NASA's Black Marble lights fade in as the sun sets, place by place.
- **An atmosphere that scatters light.** A ray march through the air with Rayleigh and Mie scattering gives the blue rim, the orange dusk band and the haze over the day side.
- **Sun glint on the oceans, drifting clouds with their own shadows, and a star field**, all from the same shader.
- **Deep zoom, by day and by night.** Close in, NASA GIBS tiles stream in and are stitched into a detail texture, down to about 500 m per pixel: Blue Marble land where the sun is up, Black Marble city lights where it is down, both at dusk. Auto-exposure keeps a low winter sun readable.
- **Fast first look.** A 2 MB Earth appears first; on big screens the sharp 8k Earth replaces it when it arrives.
- **Countries you can touch.** The borders are rasterised from TopoJSON into a mask (land, border, country id), so the shader can outline and tint the country under the cursor. A click flies there.
- **Search** for any country or a city with stories, fly-to with eased camera paths, drag with inertia, pinch and wheel zoom, and a phone layout.

## How it works

The whole planet is **one full-screen triangle and one fragment shader**. Every pixel casts a ray from the camera and intersects it with a unit sphere analytically. The hit point gives latitude and longitude for texture lookups, and the surface normal gives lighting. Rays that miss the sphere march through the atmosphere shell and fall back to the stars.

That design has some useful properties:

- **No mesh, so no polygon edges** at any zoom level. The silhouette is mathematically round.
- **No seam at the date line.** Equirectangular lookups use `textureGrad` with gradients taken from a continuous direction, so mipmapping does not break where longitude wraps from 180 to −180.
- **The CPU and GPU share the same maths.** `geo.ts` (camera, ray, projection) mirrors the shader exactly, so HTML pins, hover hit-tests and clicks line up with the pixels.

```
src/
  shaders.ts   the GLSL: ray-sphere, atmosphere march, clouds (fbm), glint, lights, tone map (ACES)
  globe.ts     WebGL2 setup, textures and mipmaps, the country mask, the render call
  geo.ts       camera, rays, projection, great-circle distance
  sun.ts       Julian day and the subsolar point (NOAA)
  topo.ts      TopoJSON decoding, point-in-polygon, framing a country
  tiles.ts     NASA GIBS tile levels, the tile block around a place, stitching
  main.ts      the page: input, fly-to, pins, search, cards, the time slider
```

## Run it

```bash
npm install
npm run dev      # http://localhost:5190
npm test         # vitest: the sun, the geometry, the borders, the tiles
npm run build
```

Every push to `main` is type-checked, tested and deployed to GitHub Pages by `.github/workflows/pages.yml`.

## Next

- A Python data pipeline that builds the country mask and a gazetteer of towns ahead of time
- Rust compiled to WebAssembly for instant search over every town on Earth
- Real daily clouds from NASA GIBS
- The last zoom step flowing straight into Atlas's street map

## Credits

- **Earth by day:** NASA Blue Marble ([Visible Earth](https://visibleearth.nasa.gov/)). Public domain.
- **Earth at night:** NASA Black Marble 2016 ([NASA Earth Observatory](https://earthobservatory.nasa.gov/features/NightLights)). Public domain.
- **Close-up tiles:** [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api), Blue Marble Next Generation by day and VIIRS Black Marble by night. Loaded live from NASA.
- **Borders:** [Natural Earth](https://www.naturalearthdata.com/) (public domain), via [world-atlas](https://github.com/topojson/world-atlas) (ISC).
- **Font:** Hanken Grotesk, SIL Open Font License 1.1; see `public/fonts/OFL.txt`.

The code is MIT licensed; see `LICENSE`.
