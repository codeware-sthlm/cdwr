import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL('../../../agent-queue/guard-config.sh', import.meta.url)
);

const ANON = 'sb_publishable_anon0123456789';
const SERVICE = 'sb_secret_service0123456789';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.payload.signature';

// Answers a read of guard_holds or guard_areas with the file <table>.json of FAKE_DIR, or fails
// like `curl -f` (22) when <table>-fail exists. Logs its argv and what it was given on stdin, where
// guard-config.sh puts the key.
const FAKE_CURL = `#!/bin/sh
d="$FAKE_DIR"
echo "$*" >> "$d/curl.argv"
cat >> "$d/curl.stdin"
for last; do :; done
case "$last" in
  */guard_holds\\?*) t=guard_holds ;;
  */guard_areas\\?*) t=guard_areas ;;
  *) exit 6 ;;
esac
echo "$last" >> "$d/curl.urls"
[ -e "$d/$t-fail" ] && exit 22
cat "$d/$t.json"
`;

const HOLDS = [
  {
    glob: 'apps/cms/src/collections/posts/**',
    reason: 'posts are live',
    actor: 'hakan',
    at: '2026-12-02T18:00:00Z'
  },
  {
    glob: 'libs/x/*.ts',
    reason: 'wait for me',
    actor: 'hakan',
    at: '2026-12-02T18:01:00Z'
  }
];
const AREAS = [
  { area: 'cms', level: 'hold', actor: 'hakan', at: '2026-12-02T18:02:00Z' },
  {
    area: 'desk',
    level: 'self-merge',
    actor: 'hakan',
    at: '2026-12-02T18:03:00Z'
  }
];

describe('guard-config.sh', () => {
  requireTools('zsh', 'jq');

  let dir: string;
  let bin: string;
  let fake: string;

  const put = (name: string, value: unknown) =>
    writeFileSync(join(fake, name), JSON.stringify(value));
  const read = (name: string) =>
    existsSync(join(fake, name)) ? readFileSync(join(fake, name), 'utf8') : '';

  const run = (
    args: string[] = [],
    env: Record<string, string> = {
      AGENT_SUPABASE_URL: 'https://db.test/',
      AGENT_SUPABASE_ANON_KEY: ANON
    }
  ) =>
    spawnSync('zsh', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env['PATH'] ?? ''}`,
        HOME: dir,
        FAKE_DIR: fake,
        ...env
      }
    });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'guard-config-sh-'));
    bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  });

  beforeEach(() => {
    fake = mkdtempSync(join(dir, 'fake-'));
    put('guard_holds.json', HOLDS);
    put('guard_areas.json', AREAS);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('prints { holds, areas } as the rows read', () => {
    const res = run();
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ holds: HOLDS, areas: AREAS });
  });

  it('reads both tables from the REST url', () => {
    run();
    const urls = read('curl.urls');
    expect(urls).toContain('https://db.test/rest/v1/guard_holds?select=');
    expect(urls).toContain('https://db.test/rest/v1/guard_areas?select=');
  });

  it('is valid with no rows at all', () => {
    put('guard_holds.json', []);
    put('guard_areas.json', []);
    const res = run();
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ holds: [], areas: [] });
    expect(run(['--hold-lines']).stdout).toBe('');
  });

  it('--hold-lines prints the desk holds and the globs of a held area', () => {
    const res = run(['--hold-lines']);
    expect(res.status).toBe(0);
    expect(res.stdout.trim().split('\n')).toEqual([
      'apps/cms/src/collections/posts/**  # desk: posts are live',
      'libs/x/*.ts  # desk: wait for me',
      'apps/cms/**  # desk: the cms area is held',
      'libs/app-cms/**  # desk: the cms area is held'
    ]);
  });

  it('falls back on the service key without the anon key', () => {
    const res = run([], {
      AGENT_SUPABASE_URL: 'https://db.test',
      AGENT_SUPABASE_SERVICE_KEY: SERVICE
    });
    expect(res.status).toBe(0);
    expect(read('curl.stdin')).toContain(`apikey: ${SERVICE}`);
  });

  it('sends the key on stdin, never in the arguments', () => {
    for (const key of [ANON, JWT]) {
      rmSync(join(fake, 'curl.argv'), { force: true });
      rmSync(join(fake, 'curl.stdin'), { force: true });
      const res = run([], {
        AGENT_SUPABASE_URL: 'https://db.test/',
        AGENT_SUPABASE_ANON_KEY: key
      });
      expect(res.status).toBe(0);
      expect(read('curl.argv')).not.toContain(key);
      expect(read('curl.argv')).toContain('-K -');
      expect(read('curl.stdin')).toContain(`apikey: ${key}`);
      expect(res.stdout).not.toContain(key);
      expect(res.stderr).not.toContain(key);
    }
    // A JWT key is a bearer token too
    expect(read('curl.stdin')).toContain(`Authorization: Bearer ${JWT}`);
  });

  describe('fails with nothing on stdout', () => {
    const fails = (res: ReturnType<typeof run>) => {
      expect(res.status).toBe(1);
      expect(res.stdout).toBe('');
    };

    it('when unconfigured', () => {
      fails(run([], {}));
      fails(run([], { AGENT_SUPABASE_URL: 'https://db.test/' }));
      fails(run([], { AGENT_SUPABASE_ANON_KEY: ANON }));
      fails(run(['--hold-lines'], {}));
      expect(read('curl.argv')).toBe('');
    });

    it('when a read fails', () => {
      writeFileSync(join(fake, 'guard_holds-fail'), '');
      fails(run());
      fails(run(['--hold-lines']));
      rmSync(join(fake, 'guard_holds-fail'));
      writeFileSync(join(fake, 'guard_areas-fail'), '');
      fails(run());
    });

    it('when a read is not an array', () => {
      put('guard_holds.json', { message: 'busy' });
      fails(run());
    });

    it('when an area is unknown', () => {
      put('guard_areas.json', [{ area: 'billing', level: 'hold' }]);
      const res = run();
      fails(res);
      expect(res.stderr).toContain('unknown area or level');
      fails(run(['--hold-lines']));
    });

    it('when a level is unknown', () => {
      put('guard_areas.json', [{ area: 'cms', level: 'maybe' }]);
      fails(run());
    });

    it('when a hold has a glob or reason that does not read', () => {
      put('guard_holds.json', [{ glob: '/etc/**', reason: 'x' }]);
      fails(run());
      put('guard_holds.json', [{ glob: 'a/**', reason: '  ' }]);
      fails(run());
    });
  });

  it('exits 2 on bad usage, before reading anything', () => {
    for (const args of [['--nope'], ['--hold-lines', 'x'], ['a', 'b']]) {
      const res = run(args);
      expect(res.status).toBe(2);
      expect(res.stdout).toBe('');
      expect(res.stderr).toContain('usage: guard-config.sh');
    }
    expect(read('curl.argv')).toBe('');
  });
});
