import { resolve } from 'path';

import { workspaceRoot } from '@nx/devkit';
import { defineConfig, devices } from '@playwright/test';

/**
 * Screenshot capture for the docs review — not a test suite.
 *
 * Deliberately named so `@nx/playwright/plugin` (which infers from
 * `playwright.config.*`) leaves it alone: it is run by the `docs-shots`
 * target against a cms that is already running, with no web server, no global
 * setup and no re-seed.
 */
export default defineConfig({
  testDir: './docs-shots',
  outputDir: resolve(
    workspaceRoot,
    'dist/.playwright/apps/cms-e2e/docs-shots/test-output'
  ),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: process.env['BASE_URL'] || 'http://localhost:3000',
    navigationTimeout: 60_000
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
