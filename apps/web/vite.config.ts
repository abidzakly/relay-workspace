import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The dashboard is private: dev + preview servers bind to loopback only (never 0.0.0.0).
// In dev, /api and /apks are proxied to the Fastify dashboard listener on 127.0.0.1:3000. The proxy keeps the
// browser's Host/Origin (127.0.0.1:5173), which the server's allowlist accepts in non-production.
// The version shown in the sidebar and the scene HUD: the nearest release tag (`v0.6.0`, or `v0.6.0-3-gabc1234` for
// commits after it). RELAY_VERSION overrides it; with no git and no override the build says `dev`.
function appVersion(): string {
  if (process.env.RELAY_VERSION) return process.env.RELAY_VERSION;
  try {
    return execSync('git describe --tags --always', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3000', '/apks': 'http://127.0.0.1:3000' },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { outDir: 'dist' },
});
