import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base: the same dist/ works under GitHub Pages' /zombie-blaster/ subpath and at a local root.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    // Bundled JS/CSS go to dist/static/ so they never mix with the copied public/assets/ tree.
    assetsDir: 'static',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        // three.js changes far less often than game code; a separate chunk stays cached across deploys.
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
  server: {
    host: true,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
  },
  test: {
    include: ['tests/core/**/*.test.ts', 'tests/assets/**/*.test.ts', 'tests/render/**/*.test.ts', 'tests/audio/**/*.test.ts'],
    environment: 'node',
  },
});
