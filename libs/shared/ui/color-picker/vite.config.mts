import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../../node_modules/.vite/libs/shared/ui/color-picker',
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    name: 'shared-ui-color-picker',
    watch: false,
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../../coverage/libs/shared/ui/color-picker',
      provider: 'v8' as const
    },
    passWithNoTests: true
  }
}));
