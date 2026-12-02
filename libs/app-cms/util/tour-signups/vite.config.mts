import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/libs/app-cms/util/tour-signups',
  resolve: { tsconfigPaths: true },
  test: {
    name: 'app-cms-util-tour-signups',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../../coverage/libs/app-cms/util/tour-signups',
      provider: 'v8'
    },
    passWithNoTests: true
  }
});
