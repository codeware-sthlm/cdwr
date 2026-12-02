import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/libs/shared/util/site-gate',
  resolve: { tsconfigPaths: true },
  test: {
    name: 'shared-util-site-gate',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../../coverage/libs/shared/util/site-gate',
      provider: 'v8'
    },
    passWithNoTests: true
  }
});
