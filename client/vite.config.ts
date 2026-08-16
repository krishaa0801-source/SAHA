import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';

// Builds the auth SPA (login/signup) that mounts inside the existing
// static Saha's Wardrobe site. Output goes to ../auth-dist so server.js
// can serve it alongside the plain HTML pages without touching them.
export default defineConfig({
  plugins: [
    react(),
    // Opt-in bundle report: `ANALYZE=true npm run build` writes
    // auth-dist/stats.html (a treemap of what's actually driving each
    // chunk's size) instead of doing this by hand every time someone
    // wants to check whether a change grew the bundle. Silent no-op on a
    // normal build/deploy.
    process.env.ANALYZE && visualizer({ filename: '../auth-dist/stats.html', gzipSize: true, brotliSize: true }),
  ],
  // Distinct prefix so built JS/CSS assets never collide with the
  // existing static /assets/ folder (logo, gif) served from repo root.
  base: '/auth/',
  server: {
    // Forwards /api calls to the Express server during `npm run dev` so the
    // login/signup pages can be developed against the real backend without
    // a separate CORS setup.
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
  build: {
    outDir: '../auth-dist',
    emptyOutDir: true,
  },
});
