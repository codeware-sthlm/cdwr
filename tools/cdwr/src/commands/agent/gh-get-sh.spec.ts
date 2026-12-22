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

const SCRIPT_PATH = fileURLToPath(
  new URL('../../../agent-queue/gh-get.sh', import.meta.url)
);

const PREFIX = 'api --method GET repos/codeware-sthlm/cdwr/';

describe('gh-get.sh', () => {
  requireTools('zsh');

  let dir: string;
  let bin: string;
  let calls: string;

  // A gh that records its argv, one line per call
  const fakeGh = (): void => {
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\nfor a in "$@"; do printf '[%s]' "$a" >> "${calls}.args"; done\nprintf '\\n' >> "${calls}.args"\n`
    );
    chmodSync(join(bin, 'gh'), 0o755);
  };

  const run = (...args: string[]) =>
    spawnSync('zsh', [SCRIPT_PATH, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` }
    });

  const ghCalls = (): string[] =>
    existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];

  const ghArgs = (): string[] =>
    existsSync(`${calls}.args`)
      ? readFileSync(`${calls}.args`, 'utf8').trim().split('\n')
      : [];

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'gh-get-sh-')));
    bin = join(dir, 'bin');
    calls = join(dir, 'calls');
    mkdirSync(bin);
    fakeGh();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads a plain path with GET', () => {
    const result = run('actions/runs');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(ghCalls()).toEqual([`${PREFIX}actions/runs`]);
  });

  it('appends key=value fields as -f', () => {
    const result = run('actions/runs', 'per_page=1', 'branch=main');
    expect(result.status).toBe(0);
    expect(ghCalls()).toEqual([
      `${PREFIX}actions/runs -f per_page=1 -f branch=main`
    ]);
  });

  it('passes --jq through last', () => {
    const result = run('actions/runs', 'per_page=1', '--jq', '.x');
    expect(result.status).toBe(0);
    expect(ghCalls()).toEqual([`${PREFIX}actions/runs -f per_page=1 --jq .x`]);
  });

  it('reads a compare path and a key with a digit', () => {
    const r = run('compare/main...codeware-sthlm:feature', 'sha1=a');
    expect(r.status).toBe(0);
    expect(ghCalls()).toEqual([
      `${PREFIX}compare/main...codeware-sthlm:feature -f sha1=a`
    ]);
  });

  it('keeps a value with = and spaces as one argument', () => {
    const result = run('actions/runs', 'q=a=b c', '--jq', '.a | .b');
    expect(result.status).toBe(0);
    expect(ghArgs()).toEqual([
      '[api][--method][GET][repos/codeware-sthlm/cdwr/actions/runs][-f][q=a=b c][--jq][.a | .b]'
    ]);
  });

  it.each([
    ['no arguments', []],
    ['a leading slash', ['/actions/runs']],
    ['a .. segment first', ['../x']],
    ['a .. segment inside', ['a/../b']],
    ['a ? in the path', ['actions/runs?per_page=1']],
    ['an uppercase key', ['actions/runs', 'Per=1']],
    ['an option for a key', ['actions/runs', '-X']],
    ['--method as a key', ['actions/runs', '--method']],
    ['-f as a key', ['actions/runs', '-f']],
    ['a word with no =', ['actions/runs', 'per_page']],
    ['--jq with no expression', ['actions/runs', '--jq']],
    ['--jq before another field', ['actions/runs', '--jq', '.x', 'a=1']],
    ['an option for the path', ['--help']],
    ['a lone dash for the path', ['-']],
    ['a leading dot in the path', ['.git/config']],
    ['--jq reading env', ['pulls/1', '--jq', 'env.GH_TOKEN']],
    ['--jq reading $ENV', ['pulls/1', '--jq', '$ENV.GH_TOKEN']],
    ['--jq importing a file', ['pulls/1', '--jq', 'import "x" as $d; $d']],
    ['--jq including a file', ['pulls/1', '--jq', 'include "x"; .']]
  ])('refuses %s before any gh call', (_, args) => {
    const result = run(...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/^(usage|gh-get\.sh): /);
    expect(ghCalls()).toEqual([]);
  });
});
