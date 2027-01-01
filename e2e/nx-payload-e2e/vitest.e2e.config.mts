import { defineConfig } from 'vitest/config';

// Not named `vitest.config`, or the @nx/vitest plugin infers a `test` target
// that would run the e2e suite under `nx affected -t test`
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/e2e/nx-payload-e2e',
  resolve: { tsconfigPaths: true },
  test: {
    name: 'nx-payload-e2e',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    setupFiles: ['./vitest.setup.ts'],
    globalSetup: ['../utils/start-local-registry.ts'],
    // The specs share one local registry and workspace folder
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 300_000,
    reporters: ['default']
  }
});
