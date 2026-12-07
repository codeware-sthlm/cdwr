import { workspaceRoot } from '@nx/devkit';
import { nxE2EPreset } from '@nx/playwright/preset';
import { defineConfig, devices } from '@playwright/test';

import { PORT } from './src/port';

const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './src' }),
  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'on-first-retry'
  },
  webServer: {
    // The harness page: the desk from fixture data, with no Linear or Supabase behind it
    command: 'pnpm exec vite --config apps/desk-e2e/vite.config.mts',
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    cwd: workspaceRoot,
    timeout: 120_000,
    // Started through pnpm, so the signal has to reach Vite itself, or it keeps the port
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 }
  },
  // Layout is measured, so each spec sets its own viewport
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
