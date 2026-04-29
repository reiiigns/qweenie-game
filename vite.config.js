import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build can be served from any subdirectory
  // (e.g. /site/archive/qweenie-game/ on GitHub Pages).
  base: './',
  build: {
    emptyOutDir: true,
  },
});
