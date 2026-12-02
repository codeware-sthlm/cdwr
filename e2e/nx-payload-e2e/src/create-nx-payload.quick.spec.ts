import { execSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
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
  jest.setTimeout(120_000);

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
});
