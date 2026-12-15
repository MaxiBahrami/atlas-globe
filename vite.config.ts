import { defineConfig } from 'vite';

// GitHub Pages serves the demo under /atlas-globe/; locally it runs at the root.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/atlas-globe/' : '/',
}));
