import { resolve } from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The suggestion reel's mockup page. Named shots.vite.mts, not vite.config.*, so the Nx vite
// plugin does not infer targets on the cdwr project from it; `cdwr agent shots` starts it with
// createServer and chooses the port.
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/tools/cdwr-shots',
  clearScreen: false,
  server: {
    host: 'localhost',
    strictPort: true,
    // The mockups import `@codeware/*` source and the desk's styles from outside this folder
    fs: { allow: [resolve(import.meta.dirname, '../../../..')] }
  },
  plugins: [react(), tailwindcss()],
  resolve: { tsconfigPaths: true }
});
