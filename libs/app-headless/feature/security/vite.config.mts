import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/libs/app-headless/feature/security',
  resolve: { tsconfigPaths: true },
  test: {
    name: 'app-headless-feature-security',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory:
        '../../../../coverage/libs/app-headless/feature/security',
      provider: 'v8'
    },
    passWithNoTests: true
  }
});
