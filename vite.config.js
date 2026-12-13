import { defineConfig } from 'vite';

// Relative base so the same dist/ works in Capacitor (file-ish webview),
// GitHub Actions artefacts, and any static sub-path. Never use '/'.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
