import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/libs/shared/util/infisical-cli',
  resolve: { tsconfigPaths: true },

  test: {
    name: 'shared-util-infisical-cli',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../../coverage/libs/shared/util/infisical-cli',
      provider: 'v8'
    },
    passWithNoTests: true
  }
});
