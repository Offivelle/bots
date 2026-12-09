import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type UserConfig } from 'vite';

const DAEMON = `http://127.0.0.1:${process.env.OFFIVELLE_DAEMON_PORT ?? 7430}`;
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/**
 * The website's live office (`vite build --mode site`, run by `pnpm site:build`): one small script
 * for the home page (src/site/page.ts), which loads the 3D office only when the visitor's device
 * can show it. It goes to apps/site/dist/office; the site build copies the world files it uses.
 */
const site: UserConfig = {
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  base: '/office/',
  // Not the app's 50 MB of people and rooms: the site build copies only what the page shows.
  publicDir: false,
  build: {
    // pnpm site:build passes --outDir apps/site/dist/office.
    outDir: 'dist-site',
    emptyOutDir: true,
    assetsDir: '',
    manifest: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: { input: { page: 'src/site/page.ts' } },
  },
};

export default defineConfig(({ mode }) =>
  mode === 'site'
    ? site
    : {
        plugins: [react()],
        // Settings → About shows it.
        define: { __APP_VERSION__: JSON.stringify(version) },
        server: {
          // `pnpm dev:phone` (OFFIVELLE_LAN=1) also serves the world on the home network / Tailscale.
          host: process.env.OFFIVELLE_LAN === '1' ? '0.0.0.0' : 'localhost',
          allowedHosts: ['.local', '.ts.net'],
          // The world page's port (7431 since Offivelle Cluster took 7420): the daemon answers only it.
          port: Number(process.env.OFFIVELLE_WEB_PORT) || 7431,
          strictPort: true,
          // Same-origin API + WebSocket: the browser only ever talks to localhost:7431.
          proxy: {
            // xfwd: the daemon sees who is really asking (the owner's terminal opens on this Mac only).
            '/v1': { target: DAEMON, ws: true, xfwd: true },
          },
        },
        build: {
          chunkSizeWarningLimit: 2500,
        },
      },
);
