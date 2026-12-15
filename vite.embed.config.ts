import { defineConfig } from 'vite';

/**
 * The globe as one script and one stylesheet for a host page (EDUFY's Atlas): `npm run build:embed` writes
 * dist-embed/atlas-globe.js and atlas-globe.css. Not minified, so the host keeps readable files and its own
 * tests can read the tr('…') texts; the host's deploy minifies them. The host passes data addresses, cities and
 * translations in the page (see src/config.ts and src/i18n.ts).
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist-embed',
    emptyOutDir: true,
    minify: false,
    lib: { entry: 'src/main.ts', formats: ['es'], fileName: () => 'atlas-globe.js', cssFileName: 'atlas-globe' },
  },
});
