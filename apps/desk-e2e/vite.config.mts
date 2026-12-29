import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { PORT } from './src/port';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';

// The desk's page from fixture data: the desk's plugins around a harness entry of its own, so
// the desk's bundle never carries the fixtures
export default defineConfig(() => ({
  root: `${import.meta.dirname}/harness`,
  cacheDir: '../../../node_modules/.vite/apps/desk-e2e',
  clearScreen: false,
  // The desk's icons, which the header and the sidebar show
  publicDir: `${import.meta.dirname}/../desk/public`,
  envPrefix: ['VITE_'],
  server: { port: PORT, strictPort: true, host: 'localhost' },
  plugins: [react(), tailwindcss(), nxReadySignal()],
  resolve: { tsconfigPaths: true }
}));
