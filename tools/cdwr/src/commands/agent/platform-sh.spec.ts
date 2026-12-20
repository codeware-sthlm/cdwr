import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

// The platform step and the motion watch live in platform.sh, which run.sh sources in place; the
// helpers they call (note, record, notice, to_main, the queue lock…) stay in run.sh
const PLATFORM = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/platform.sh', import.meta.url)),
  'utf8'
);
const SCRIPT = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/run.sh', import.meta.url)),
  'utf8'
);

describe('run.sh platform step', () => {
  const fn = (name: string) =>
    `${PLATFORM}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  const CREDS = {
    FLY_API_TOKEN: 'fly-secret',
    PLATFORM_DATABASE_URL: 'postgres://db-secret',
    PLATFORM_INFISICAL_CLIENT_ID: 'inf-id',
    PLATFORM_INFISICAL_CLIENT_SECRET: 'inf-secret',
    PLATFORM_INFISICAL_PROJECT_ID: 'inf-project',
    PLATFORM_SENTRY_AUTH_TOKEN: 'sentry-secret',
    PLATFORM_SENTRY_ORG: 'sentry-org',
    PLATFORM_UMAMI_URL: 'https://umami.test',
    PLATFORM_UMAMI_API_KEY: 'umami-secret'
  };
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // A stub node standing in for the cdwr command: it logs its arguments and its environment
  const stubNode = (body: string) => {
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n${body}\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  };

  // One tick's record_platform, run with the given environment; the detached part is waited for
  const tick = async (
    env: Record<string, string>,
    wait = true,
    move = false,
    stubs: string[] = []
  ) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; LOGS="${root}"; REPO="${move ? `${root}/work` : root}"; check=false`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      `notice() { print -r -- "$*" >> "${root}/notices"; }`,
      'telemetry_on() { return 0; }',
      // plain shell variables, as telemetry_env leaves them after reading the .env file
      'typeset +x AGENT_SUPABASE_URL=https://supabase.test AGENT_SUPABASE_SERVICE_KEY=svc',
      'PLATFORM_VARS=(FLY_API_TOKEN PLATFORM_DATABASE_URL PLATFORM_INFISICAL_CLIENT_ID PLATFORM_INFISICAL_CLIENT_SECRET PLATFORM_INFISICAL_PROJECT_ID PLATFORM_SENTRY_AUTH_TOKEN PLATFORM_SENTRY_ORG PLATFORM_UMAMI_URL PLATFORM_UMAMI_API_KEY)',
      'DESK_VARS=(DESK_FLY_TOKEN DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID)',
      fn('unexported_env'),
      'platform_env() { unexported_env $PLATFORM_VARS; }',
      'platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }',
      fn('platform_warn'),
      fn('implement_live'),
      fn('implement_near'),
      fn('run_lock_live'),
      fn('take_run_lock'),
      fn('drop_run_lock'),
      fn('to_main'),
      fn('platform_move'),
      ...stubs,
      fn('record_platform'),
      'platform_env',
      'unexported_env $DESK_VARS',
      move ? 'record_platform move' : 'record_platform',
      // a sibling child process after the step, as a claude launch would be
      `env > "${root}/sibling.env"`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH']}`, ...env },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (
      let i = 0;
      wait && i < 100 && existsSync(join(root, 'platform.lock'));
      i++
    )
      await sleep(50);
    expect(read('err')).toBe('');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'platform-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs every tick, after the move to main and before the check-in', () => {
    expect(fn('record_platform')).toContain('record_platform()');
    const at = SCRIPT.indexOf('\nrecord_platform\n');
    const lock = SCRIPT.indexOf(
      'take_run_lock $$',
      SCRIPT.indexOf('\npaused=false\n')
    );
    const toMain = SCRIPT.indexOf('to_main platform\n', lock);
    expect(lock).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\npaused=false\n'));
    expect(at).toBeGreaterThan(lock);
    expect(at).toBeGreaterThan(toMain);
    expect(at).toBeLessThan(SCRIPT.indexOf('\nCHECKIN_ID=""'));
    // inside the unpaused block: the implementing session is checked and origin fetched first
    const live = SCRIPT.indexOf('implement_near', lock);
    const fetch = SCRIPT.indexOf('fetch -q origin', lock);
    expect(live).toBeGreaterThan(lock);
    expect(fetch).toBeGreaterThan(live);
    expect(toMain).toBeGreaterThan(fetch);
    // and the platform step moves too, in its own block
    const step = SCRIPT.indexOf('if $platform; then\n');
    expect(SCRIPT.slice(step, SCRIPT.indexOf('\nfi\n', step))).toContain(
      'record_platform move'
    );
  });

  it('runs alone with --platform: no desk commands, pause or queue lock', () => {
    expect(SCRIPT).toContain(
      'platform=false; [[ "${1:-}" == "--platform" ]] && platform=true'
    );
    expect(SCRIPT).toContain('\n$platform || apply_commands\n');
    const block =
      'if $platform; then\n  platform_due && record_platform move\n  motion_watch\n  exit 0\nfi\n';
    const at = SCRIPT.indexOf(block);
    // platform.sh is sourced in place, above the step and before the queue's other sources
    expect(at).toBeGreaterThan(
      SCRIPT.indexOf('\nsource "${0:A:h}/platform.sh"\n')
    );
    expect(at).toBeLessThan(SCRIPT.indexOf('\npaused=false\n'));
    // platform_move's own mkdir sits above; the tick's queue lock comes after the block
    expect(at).toBeLessThan(
      SCRIPT.indexOf('take_run_lock $$', SCRIPT.indexOf('\npaused=false\n'))
    );
    expect(at).toBeLessThan(SCRIPT.indexOf("trap 'st=$?; on_exit"));
  });

  it('is due unless a collection started under 5 minutes ago', () => {
    const due = (stamp?: string) => {
      if (stamp !== undefined)
        writeFileSync(join(root, 'platform-ran-at'), stamp);
      return spawnSync(
        'zsh',
        [
          '-c',
          [`HOME_DIR="${root}"`, fn('platform_due'), 'platform_due'].join('\n')
        ],
        { encoding: 'utf8' }
      ).status;
    };
    const ago = (s: number) => `${Math.floor(Date.now() / 1000) - s}\n`;
    expect(due()).toBe(0);
    expect(due(ago(60))).not.toBe(0);
    expect(due(ago(240))).not.toBe(0);
    expect(due(ago(400))).toBe(0);
    expect(due('garbage\n')).toBe(0);
  });

  it('stamps the start of each collection', async () => {
    stubNode('exit 0');
    const before = Math.floor(Date.now() / 1000);
    await tick(CREDS);
    const stamp = Number(read('platform-ran-at'));
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  it('leaves the stamp alone when another collection holds the lock', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'platform.lock'));
    await tick(CREDS, false);
    expect(read('platform-ran-at')).toBe('');
  });

  it('runs the command while the queue is paused', async () => {
    stubNode('exit 0');
    writeFileSync(join(root, 'paused'), '');
    await tick(CREDS);
    expect(read('node.calls')).toBe(
      'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
    );
    expect(read('records')).toBe('');
  });

  describe('with the move to main', () => {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
    const work = () => join(root, 'work');
    const originHead = () => git(join(root, 'origin'), 'rev-parse', 'HEAD');

    // A checkout one commit behind origin/main, fetched; node records what it sees when it runs
    const setup = (lockChanged = false) => {
      const origin = join(root, 'origin');
      mkdirSync(origin);
      git(origin, 'init', '-q', '-b', 'main');
      writeFileSync(join(origin, 'pnpm-lock.yaml'), 'a\n');
      git(origin, 'add', 'pnpm-lock.yaml');
      git(origin, 'commit', '-q', '-m', 'one');
      git(root, 'clone', '-q', origin, work());
      if (lockChanged) writeFileSync(join(origin, 'pnpm-lock.yaml'), 'b\n');
      git(origin, 'commit', '-q', '--allow-empty', '-am', 'two');
      // where to_main writes its marker
      mkdirSync(join(work(), 'node_modules'));
      writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n');
      chmodSync(join(bin, 'pnpm'), 0o755);
      stubNode(
        `git -C "${work()}" rev-parse HEAD > "${root}/node.head"\n` +
          `if [ -d "${root}/lock" ]; then echo held; else echo free; fi > "${root}/node.lock"`
      );
    };
    const collected = () => read('node.calls') !== '';

    it('moves the checkout before the command, without the queue lock held then or after', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      expect(before).not.toBe(originHead());
      await tick(CREDS, true, true);
      expect(read('node.head').trim()).toBe(originHead());
      expect(read('node.lock').trim()).toBe('free');
      expect(existsSync(join(root, 'lock'))).toBe(false);
      expect(read('node.calls')).toBe(
        'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
      );
    });

    it('leaves the checkout alone without move', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      await tick(CREDS);
      expect(collected()).toBe(true);
      expect(git(work(), 'rev-parse', 'HEAD')).toBe(before);
    });

    it('skips the move while a run holds the queue lock, and leaves the lock', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      mkdirSync(join(root, 'lock'));
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('a run holds the lock');
      expect(existsSync(join(root, 'lock'))).toBe(true);
    });

    it('skips the move while an implementing session runs', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      mkdirSync(join(root, 'implement.lock'));
      writeFileSync(join(root, 'implement.lock', 'pid'), `${process.pid}\n`);
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('an implementing session runs');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });

    it('skips the move after a launch that holds no implement.lock yet', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      writeFileSync(join(root, 'launch.json'), '{}\n');
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('an implementing session runs');
    });

    it('moves once a launch is a minute old', async () => {
      setup();
      writeFileSync(join(root, 'launch.json'), '{}\n');
      const old = new Date(Date.now() - 2 * 60 * 1000);
      utimesSync(join(root, 'launch.json'), old, old);
      await tick(CREDS, true, true);
      expect(read('node.head').trim()).toBe(originHead());
    });

    it('keeps platform.lock fresh while it moves, and stops after', () => {
      const move = fn('platform_move');
      const beat = move.indexOf('touch "$HOME_DIR/platform.lock"');
      expect(beat).toBeGreaterThan(move.indexOf('take_run_lock'));
      expect(move.indexOf('for i in {1..30}; do sleep 60;')).toBeGreaterThan(
        -1
      );
      // the trap stops it on a signal, and the move stops it before the lock goes
      expect(move).toContain("trap 'kill $beat 2>/dev/null; drop_run_lock");
      const stop = move.lastIndexOf('kill $beat 2>/dev/null\n');
      expect(stop).toBeGreaterThan(move.indexOf('to_main platform quiet'));
      expect(stop).toBeLessThan(move.lastIndexOf('drop_run_lock'));
    });

    it('checks for an implementing session under the queue lock', () => {
      const move = fn('platform_move');
      expect(move.indexOf('implement_near')).toBeGreaterThan(
        move.indexOf('take_run_lock')
      );
    });

    it('notes a dirty worktree, records nothing and still collects', async () => {
      setup(true);
      const before = git(work(), 'rev-parse', 'HEAD');
      writeFileSync(join(work(), 'pnpm-lock.yaml'), 'dirty\n');
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('worktree not clean');
      expect(read('records')).toBe('');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });

    it('notes a failed fetch and still collects', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      git(work(), 'remote', 'set-url', 'origin', join(root, 'missing'));
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('warn: fetch failed');
      expect(read('records')).toBe('');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });
  });

  it('skips silently without the credentials', async () => {
    stubNode('exit 0');
    const { FLY_API_TOKEN: _fly, ...noFly } = CREDS;
    const { PLATFORM_DATABASE_URL: _db, ...noDb } = CREDS;
    await tick(noFly);
    await tick(noDb);
    await tick({});
    await sleep(200);
    expect(read('node.calls')).toBe('');
    expect(read('notes')).toBe('');
    expect(existsSync(join(root, 'platform.lock'))).toBe(false);
  });

  it('passes the credentials to the command alone, never to other children', async () => {
    stubNode('exit 0');
    writeFileSync(
      join(root, 'env-file'),
      'PLATFORM_INFISICAL_PROJECT_ID="from-file"\n'
    );
    const { PLATFORM_INFISICAL_PROJECT_ID: _p, ...exported } = CREDS;
    await tick({
      ...exported,
      DESK_FLY_TOKEN: 'desk-secret',
      AGENT_QUEUE_ENV_FILE: join(root, 'env-file')
    });
    const node = read('node.env');
    // the desk's write credentials stay out of the platform read
    expect(node).not.toMatch(/DESK_|desk-secret/);
    for (const [key, value] of Object.entries(exported))
      expect(node).toContain(`${key}=${value}`);
    expect(node).toContain('PLATFORM_INFISICAL_PROJECT_ID=from-file');
    expect(node).toContain('AGENT_SUPABASE_URL=https://supabase.test');
    expect(node).toContain('AGENT_SUPABASE_SERVICE_KEY=svc');
    expect(node).toContain(`AGENT_QUEUE_HOME=${root}`);
    const sibling = read('sibling.env');
    expect(sibling).not.toMatch(
      /FLY_API_TOKEN|PLATFORM_|DESK_|fly-secret|db-secret|sentry-secret|umami-secret|desk-secret/
    );
  });

  describe('the deploy read token', () => {
    // github-app.sh stand-ins: app_token logs what it was asked for and exports the token
    const app = (minted: boolean) => [
      `app_env() { print -r -- "env $1" >> "${root}/app.calls"; ${minted ? 'return 0' : 'return 1'}; }`,
      `app_token() { print -r -- "token $1" >> "${root}/app.calls"; export GH_TOKEN=ghs_read GITHUB_TOKEN=ghs_read; }`
    ];

    it('mints a read-only token and gives it to the command alone', async () => {
      stubNode('exit 0');
      await tick(CREDS, true, false, app(true));
      expect(read('app.calls')).toBe(
        `env ${root}/tools/cdwr/.env\ntoken {"actions":"read","metadata":"read"}\n`
      );
      expect(read('node.env')).toContain('PLATFORM_GITHUB_TOKEN=ghs_read');
      // CI may set its own GITHUB_TOKEN; only the minted one must stay in the mint's subshell
      expect(read('node.env')).not.toMatch(
        /^(GH_TOKEN|GITHUB_TOKEN)=ghs_read$/m
      );
      expect(read('sibling.env')).not.toContain('ghs_read');
    });

    it('runs the command anonymously when the app is not there', async () => {
      stubNode('exit 0');
      await tick(CREDS, true, false, app(false));
      expect(read('app.calls')).toBe(`env ${root}/tools/cdwr/.env\n`);
      expect(read('notes')).toContain(
        'warn: platform: the deploy read goes anonymous'
      );
      expect(read('node.env')).toMatch(/^PLATFORM_GITHUB_TOKEN=$/m);
      expect(read('node.calls')).toBe(
        'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
      );
    });
  });

  it('warns about a failed run on the next tick, once an hour', async () => {
    stubNode('exit 3');
    await tick(CREDS);
    // The failure is only known to the next tick
    expect(read('records')).toBe('');
    await tick(CREDS);
    expect(read('records')).toBe(
      'warn  platform: cdwr agent platform-record failed (3)\n'
    );
    await tick(CREDS);
    await tick(CREDS);
    // Noted each time, a row for the first only
    expect(read('notes').match(/warn: platform rows:/g)).toHaveLength(3);
    expect(read('records').match(/platform:/g)).toHaveLength(1);
    // An urgent notice inside the same throttle
    expect(read('notices')).toBe(
      'urgent platform Platform: cdwr agent platform-record failed (3)\n'
    );
    // The queue is never stopped: the stub ran every tick
    expect(read('node.calls').split('\n').filter(Boolean)).toHaveLength(4);
  });

  it('stops a run at its deadline and warns', async () => {
    stubNode('exec sleep 30');
    await tick({ ...CREDS, AGENT_QUEUE_PLATFORM_DEADLINE: '1' });
    expect(read('platform-status')).toBe(
      'cdwr agent platform-record timed out after 1s\n'
    );
    await tick({ ...CREDS, AGENT_QUEUE_PLATFORM_DEADLINE: '1' });
    expect(read('records')).toContain(
      'platform: cdwr agent platform-record timed out'
    );
  });

  it('lets only one collect at a time, and clears a stale lock', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'platform.lock'));
    await tick(CREDS, false);
    await sleep(200);
    expect(read('node.calls')).toBe('');
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(join(root, 'platform.lock'), old, old);
    await tick(CREDS);
    expect(read('node.calls')).not.toBe('');
  });
});

describe('run.sh motion watch', () => {
  const fn = (name: string) =>
    `${PLATFORM}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  const CREDS = { FLY_API_TOKEN: 'fly-secret', PLATFORM_DATABASE_URL: 'db' };
  const OPEN = '[{"run_id":1}]';
  const READ = 'tools/cdwr/bin/cdwr.mjs agent platform-machines --yes --json\n';
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  // The Nth read of a table gets the Nth line of its answer file, the last line after that
  const answer = (table: string, ...lines: string[]) =>
    writeFileSync(join(root, `answer.${table}`), lines.join('\n') + '\n');
  const calls = () => read('node.calls').split('\n').filter(Boolean);

  // One tick's motion_watch; the detached loop is waited for through motion.lock
  const tick = async (
    env: Record<string, string> = {},
    { check = false, wait = true } = {}
  ) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; LOGS="${root}"; REPO="${root}"; ROOT="${root}"; check=${check}`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      'telemetry_on() { return 0; }',
      'telemetry_host() { print -r -- testhost; }',
      'typeset +x AGENT_SUPABASE_URL=https://supabase.test AGENT_SUPABASE_SERVICE_KEY=svc',
      'platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }',
      // FAIL as an answer line is a read that failed
      'supabase_select_checked() {',
      '  local n out',
      '  print -r -- "$1 $2" >> "$ROOT/selects"',
      '  n=$(grep -c "^$1 " "$ROOT/selects")',
      '  [[ -r "$ROOT/answer.$1" ]] || { print -r -- "[]"; return 0; }',
      `  out="$(awk -v n=$n 'NR==n{print;f=1} {l=$0} END{if(!f)print l}' "$ROOT/answer.$1")"`,
      '  [[ "$out" == FAIL ]] && return 1',
      '  print -r -- "$out"',
      '}',
      fn('motion_now'),
      fn('motion_read'),
      fn('motion_watch'),
      'motion_watch'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env['PATH']}`,
        AGENT_QUEUE_MOTION_INTERVAL: '0',
        ...CREDS,
        ...env
      },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (
      let i = 0;
      wait && i < 300 && existsSync(join(root, 'motion.lock'));
      i++
    )
      await sleep(50);
    expect(read('err')).toBe('');
  };
  const selects = (table: string) =>
    read('selects')
      .split('\n')
      .filter((l) => l.startsWith(`${table} `)).length;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'motion-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('reads every app while a deploy is open, then once more', async () => {
    answer('deploy_runs', OPEN, '[]');
    await tick();
    expect(calls()).toEqual([READ.trim(), READ.trim()]);
    // the tick's read is the loop's first
    expect(selects('deploy_runs')).toBe(2);
    // the platform's Fly token, named on its own, as FLY_ACCESS_TOKEN too
    expect(read('node.env')).toContain('FLY_API_TOKEN=fly-secret');
    expect(read('node.env')).toContain('FLY_ACCESS_TOKEN=fly-secret');
    expect(read('notes')).toContain('motion: started');
    expect(read('notes')).toContain('motion: ended');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('reads the app of a pending restart', async () => {
    answer('desk_commands', '[{"args":{"app":"cdwr-cms-acme"}}]', '[]');
    await tick();
    expect(calls()).toEqual([
      'tools/cdwr/bin/cdwr.mjs agent platform-machines --app cdwr-cms-acme --yes --json',
      'tools/cdwr/bin/cdwr.mjs agent platform-machines --app cdwr-cms-acme --yes --json'
    ]);
  });

  it('ignores an app name that is not a cdwr app', async () => {
    answer('desk_commands', '[{"args":{"app":"x; rm"}}]');
    await tick();
    expect(calls()).toEqual([]);
    expect(read('notes')).not.toContain('motion: started');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('waits after a recent merge without a read, and ends once it is old', async () => {
    answer('github_events', '[{"subject":"x"}]', '[]');
    await tick();
    expect(read('notes')).toContain('motion: started');
    expect(selects('github_events')).toBe(2);
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('skips the read while platform.lock is held', async () => {
    mkdirSync(join(root, 'platform.lock'));
    answer('deploy_runs', OPEN, '[]');
    await tick();
    expect(selects('deploy_runs')).toBe(2);
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('keeps reading through a failed read, and starts nothing on one', async () => {
    answer('deploy_runs', OPEN, 'FAIL', '[]');
    await tick();
    expect(calls()).toEqual([READ.trim(), READ.trim(), READ.trim()]);
    rmSync(join(root, 'node.calls'));
    rmSync(join(root, 'selects'));
    answer('deploy_runs', 'FAIL');
    await tick();
    expect(calls()).toEqual([]);
    expect(selects('desk_commands')).toBe(0);
  });

  it('starts a restart read after the ceiling, but no deploy read', async () => {
    writeFileSync(
      join(root, 'motion-ceiling-at'),
      `${Math.floor(Date.now() / 1000)}\n`
    );
    answer('deploy_runs', OPEN);
    await tick({}, { wait: false });
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
    answer('deploy_runs', '[]');
    answer('desk_commands', '[{"args":{"app":"cdwr-cms-acme"}}]', '[]');
    await tick();
    expect(calls()).toHaveLength(2);
  });

  it('starts nothing when nothing is in motion', async () => {
    await tick();
    expect(selects('deploy_runs')).toBe(1);
    expect(calls()).toEqual([]);
    expect(read('notes')).toBe('');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('stops at the ceiling, warns on the next tick and stays stopped', async () => {
    answer('deploy_runs', OPEN);
    await tick({
      AGENT_QUEUE_MOTION_CEILING: '2',
      AGENT_QUEUE_MOTION_INTERVAL: '1'
    });
    expect(calls().length).toBeGreaterThanOrEqual(2);
    expect(read('motion-status')).toContain('still in motion after 0 minutes');
    expect(read('notes')).toContain('warn: motion: still in motion');
    expect(existsSync(join(root, 'motion-ceiling-at'))).toBe(true);
    const before = calls().length;
    await tick({ AGENT_QUEUE_MOTION_CEILING: '60' }, { wait: false });
    expect(read('records')).toMatch(/^warn {2}motion: still in motion/);
    expect(existsSync(join(root, 'motion-status'))).toBe(false);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
    await sleep(200);
    expect(calls()).toHaveLength(before);
  }, 20000);

  it('runs every tick before the queue lock, and in the --platform step', () => {
    const at = SCRIPT.indexOf('\nmotion_watch\n\n# A pause is deliberate');
    expect(at).toBeGreaterThan(
      SCRIPT.indexOf('\nsource "${0:A:h}/platform.sh"\n')
    );
    expect(at).toBeLessThan(SCRIPT.indexOf('\npaused=false\n'));
    expect(SCRIPT).toContain('record_platform move\n  motion_watch\n  exit 0');
  });

  it('never starts under --check', async () => {
    answer('deploy_runs', OPEN);
    await tick({}, { check: true, wait: false });
    await sleep(200);
    expect(read('selects')).toBe('');
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });
});
