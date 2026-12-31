import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL('../../../../../apps/agent-host/worktree-prune.sh', import.meta.url)
);

// The script fixes its PATH and checkout, so only the argument checks run here. Each refusal
// must leave before sudo and node, which a marker file would show.
describe('worktree-prune.sh argument checks', () => {
  requireTools('zsh');

  let dir: string;
  let marker: string;

  const run = (...args: string[]) =>
    spawnSync('zsh', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}` }
    });

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-prune-sh-')));
    marker = join(dir, 'called');
    mkdirSync(join(dir, 'bin'));
    for (const name of ['sudo', 'node']) {
      writeFileSync(join(dir, 'bin', name), `#!/bin/sh\ntouch "${marker}"\n`);
      chmodSync(join(dir, 'bin', name), 0o755);
    }
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ['an unknown flag', ['--force']],
    ['a value', ['--yes', 'extra']],
    ['the flag of another command', ['--covers', '1']],
    ['a flag glued to a value', ['--json=1']],
    ['a path', ['/work/codeware-cod-1']]
  ])('refuses %s', (_name, args) => {
    const r = run(...args);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(
      'usage: worktree-prune.sh [--dry-run] [--yes] [--json]'
    );
    expect(existsSync(marker)).toBe(false);
  });
});

// The rest follows `cd /work/codeware-agent`, which a Mac lacks, so it is read, not run
describe('worktree-prune.sh crossing', () => {
  const script = readFileSync(SCRIPT, 'utf8');

  it('checks every argument before it asks for the token or runs node', () => {
    const check = script.indexOf('--dry-run | --yes | --json) args+=("$a") ;;');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(script.indexOf('sudo -n -u agent'));
    expect(check).toBeLessThan(script.indexOf('exec timeout'));
  });

  it('runs as the sessions user with their worktrees and its own paths', () => {
    expect(script).toContain('export HOME=/home/session');
    expect(script).toContain(
      'export AGENT_QUEUE_HOST=container AGENT_QUEUE_WORKTREE_REPO=/work/codeware-session'
    );
    expect(script).toContain('export PATH=/usr/local/bin:/usr/bin:/bin');
    expect(script).toContain(
      'exec timeout -k 60 3300 node tools/cdwr/bin/cdwr.mjs agent worktree prune "${args[@]}"'
    );
  });
});
