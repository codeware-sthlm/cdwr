import { execSync } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { LOCAL_PLUGIN_TAG } from '@codeware/e2e/utils';

/**
 * The published command itself, as `npx create-nx-payload` runs it.
 *
 * The other suites apply the preset through `@cdwr/nx-payload` directly, so
 * none of them would notice a `create-nx-payload` that crashes on start.
 */

describe('create-nx-payload from the local registry', () => {
  vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

  // Outside the repo, so npx cannot pick up the workspace's own copy
  const cwd = mkdtempSync(join(tmpdir(), 'create-nx-payload-e2e-'));
  const run = (args: string) =>
    execSync(`npx -y create-nx-payload@${LOCAL_PLUGIN_TAG} ${args}`, {
      cwd,
      encoding: 'utf-8',
      stdio: 'pipe'
    });

  afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it('should print the version under test', () => {
    expect(run('--version').trim()).toMatch(/-e2e$/);
  });

  it('should print its help', () => {
    expect(run('--help')).toContain('--packageManager');
  });

  // The user's path: npm resolves the plugin's peers on its own, without the
  // peer pinning and `legacy-peer-deps` the other suites set up
  it('should create a workspace with npm', () => {
    run(
      `npm-ws --payloadAppName payload-admin --payloadAppDirectory apps/payload-admin --database mongodb --pluginVersion ${LOCAL_PLUGIN_TAG} --pm npm --nxCloud skip --skipGit --no-interactive`
    );

    expect(
      existsSync(join(cwd, 'npm-ws/apps/payload-admin/src/payload.config.ts'))
    ).toBe(true);
  }, 600_000);
});
