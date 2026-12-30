import { execFile } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { requireTools } from '../../testing/require-tools';

const TELEMETRY_SH = fileURLToPath(
  new URL('../../../agent-queue/telemetry.sh', import.meta.url)
);
const NOTIFY_SH = fileURLToPath(
  new URL('../../../agent-queue/notify.sh', import.meta.url)
);
const execAsync = promisify(execFile);

const KEY = 'sb_secret_0123456789abcdef';

interface Hit {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describe('telemetry.sh', () => {
  requireTools('zsh');

  let server: Server;
  let origin: string;
  let hits: Hit[];
  let status: number;
  // What the fake server answers with
  let reply: string;
  // Refuses a request by its body, ahead of `status`
  let refuse: ((body: string) => boolean) | null;
  // Answers a request ahead of `reply`; undefined falls through to it
  let respond: ((method: string, url: string) => string | undefined) | null;

  // Runs a snippet with telemetry.sh sourced; the fake server shares this process, so async
  const zsh = async (
    env: Record<string, string>,
    snippet: string,
    prelude = ''
  ) => {
    const { stdout, stderr } = await execAsync(
      'zsh',
      ['-c', `${prelude}\nsource "${TELEMETRY_SH}"\n${snippet}\necho "rc=$?"`],
      { env: { PATH: process.env['PATH'] ?? '', ...env } }
    );
    return { stdout: stdout.trim(), stderr: stderr.trim() };
  };

  const configured = () => ({
    AGENT_SUPABASE_URL: `${origin}/`,
    AGENT_SUPABASE_SERVICE_KEY: KEY
  });

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        hits.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: raw
        });
        res.writeHead(refuse?.(raw) ? 400 : status);
        res.end(respond?.(req.method ?? '', req.url ?? '') ?? reply);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    // Unset when requireTools failed the suite first
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    hits = [];
    status = 201;
    reply = '{}';
    refuse = null;
    respond = null;
  });

  it.each([
    [{}],
    [{ AGENT_SUPABASE_URL: 'http://127.0.0.1:1' }],
    [{ AGENT_SUPABASE_SERVICE_KEY: KEY }]
  ])('does nothing and succeeds when %j is not enough', async (env) => {
    const out = await zsh(
      env,
      `supabase_insert runs '{"a":1}'\nsupabase_upsert usage day '{"a":1}'`
    );
    expect(out.stdout).toBe('rc=0');
    expect(out.stderr).toBe('');
    expect(hits).toEqual([]);
  });

  it('posts a row with the key headers and minimal return', async () => {
    const out = await zsh(
      configured(),
      `supabase_insert runs '{"outcome":"idle"}'`
    );
    expect(out.stdout).toBe('rc=0');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      method: 'POST',
      url: '/rest/v1/runs',
      body: '{"outcome":"idle"}'
    });
    expect(hits[0]?.headers['apikey']).toBe(KEY);
    expect(hits[0]?.headers['authorization']).toBeUndefined();
    expect(hits[0]?.headers['content-type']).toBe('application/json');
    expect(hits[0]?.headers['prefer']).toBe('return=minimal');
  });

  it('sends a legacy JWT key as a Bearer token too', async () => {
    const jwt = 'eyJhbGciOi.payload.sig';
    await zsh(
      { ...configured(), AGENT_SUPABASE_SERVICE_KEY: jwt },
      `supabase_insert runs '{"outcome":"idle"}'`
    );
    expect(hits[0]?.headers['apikey']).toBe(jwt);
    expect(hits[0]?.headers['authorization']).toBe(`Bearer ${jwt}`);
  });

  it.each([
    [undefined, 'merge-duplicates'],
    ['merge', 'merge-duplicates'],
    ['ignore', 'ignore-duplicates']
  ])('upserts with %s resolution', async (mode, resolution) => {
    await zsh(
      configured(),
      `supabase_upsert usage 'day,ticket' '[{"a":1}]' ${mode ?? ''}`
    );
    expect(hits[0]?.url).toBe('/rest/v1/usage?on_conflict=day,ticket');
    expect(hits[0]?.headers['prefer']).toBe(
      `resolution=${resolution},return=minimal`
    );
    expect(hits[0]?.body).toBe('[{"a":1}]');
  });

  it('warns on stderr, returns 0 and never prints the key when the call fails', async () => {
    status = 401;
    const out = await zsh(configured(), `supabase_insert runs '{}'`);
    expect(out.stdout).toBe('rc=0');
    expect(out.stderr).toContain('warn: supabase runs failed');
    expect(out.stderr).not.toContain(KEY);
    expect(out.stdout).not.toContain(KEY);
  });

  it('supabase_insert_checked fails on a failed call and succeeds on a good one', async () => {
    status = 500;
    const bad = await zsh(configured(), `supabase_insert_checked runs '{}'`);
    expect(bad.stdout).toBe('rc=1');
    expect(bad.stderr).toContain('warn: supabase runs failed');
    expect(bad.stderr).not.toContain(KEY);
    status = 201;
    const good = await zsh(configured(), `supabase_insert_checked runs '{}'`);
    expect(good.stdout).toBe('rc=0');
    expect(hits.at(-1)?.body).toBe('{}');
  });

  it('supabase_insert_checked succeeds when unconfigured', async () => {
    const out = await zsh({}, `supabase_insert_checked runs '{}'`);
    expect(out.stdout).toBe('rc=0');
    expect(hits).toEqual([]);
  });

  it('warns through note when the caller defines it', async () => {
    status = 500;
    const out = await zsh(
      configured(),
      `supabase_insert runs '{}'`,
      'note() { print -r -- "NOTE $*"; }'
    );
    expect(out.stdout).toContain('NOTE warn: supabase runs failed');
    expect(out.stdout).toContain('rc=0');
    expect(out.stdout).not.toContain(KEY);
  });

  it('returns 0 and warns when nothing listens', async () => {
    const out = await zsh(
      { ...configured(), AGENT_SUPABASE_URL: 'http://127.0.0.1:1' },
      `supabase_insert runs '{}'`
    );
    expect(out.stdout).toBe('rc=0');
    expect(out.stderr).toContain('warn: supabase runs failed');
    expect(out.stderr).not.toContain(KEY);
  });

  describe('supabase_select and supabase_patch', () => {
    beforeEach(() => (reply = '[{"id":1},{"id":2}]'));
    const answering = zsh;

    it('selects the rows a query matches', async () => {
      status = 200;
      const out = await answering(
        configured(),
        `supabase_select runs 'select=id&limit=2'`
      );
      expect(out.stdout).toBe('[{"id":1},{"id":2}]\nrc=0');
      expect(hits[0]).toMatchObject({
        method: 'GET',
        url: '/rest/v1/runs?select=id&limit=2'
      });
      expect(hits[0]?.headers['apikey']).toBe(KEY);
      expect(hits[0]?.headers['authorization']).toBeUndefined();
    });

    it('selects [] and warns when the call fails, without the key', async () => {
      status = 401;
      const out = await answering(configured(), `supabase_select runs 'a=b'`);
      expect(out.stdout).toBe('[]\nrc=0');
      expect(out.stderr).toContain('warn: supabase runs?a=b failed');
      expect(out.stderr).not.toContain(KEY);
    });

    it('warns through note when the caller defines it', async () => {
      status = 500;
      const out = await answering(
        configured(),
        `supabase_select runs 'a=b'`,
        'note() { print -r -- "NOTE $*"; }'
      );
      expect(out.stdout).toContain('NOTE warn: supabase runs?a=b failed');
      expect(out.stdout).not.toContain(KEY);
    });

    it('selects [] when the body is not an array', async () => {
      status = 200;
      reply = '{"message":"nope"}';
      const out = await answering(configured(), `supabase_select runs 'a=b'`);
      expect(out.stdout).toBe('[]\nrc=0');
    });

    describe('supabase_select_checked', () => {
      it('prints the array a good read returns', async () => {
        status = 200;
        const out = await answering(
          configured(),
          `supabase_select_checked runs 'select=id&limit=2'`
        );
        expect(out.stdout).toBe('[{"id":1},{"id":2}]\nrc=0');
        expect(hits[0]).toMatchObject({
          method: 'GET',
          url: '/rest/v1/runs?select=id&limit=2'
        });
      });

      it('prints an empty array for no rows, which is not a failure', async () => {
        status = 200;
        reply = '[]';
        const out = await answering(
          configured(),
          `supabase_select_checked runs 'a=b'`
        );
        expect(out.stdout).toBe('[]\nrc=0');
      });

      it('prints nothing and returns 1 when the call fails, without the key', async () => {
        status = 500;
        const out = await answering(
          configured(),
          `supabase_select_checked runs 'a=b'`
        );
        expect(out.stdout).toBe('rc=1');
        expect(out.stderr).toContain('warn: supabase runs?a=b failed');
        expect(out.stderr).not.toContain(KEY);
      });

      it('prints nothing and returns 1 when nothing listens', async () => {
        const out = await answering(
          { ...configured(), AGENT_SUPABASE_URL: 'http://127.0.0.1:1' },
          `supabase_select_checked runs 'a=b'`
        );
        expect(out.stdout).toBe('rc=1');
      });

      it('prints nothing and returns 1 when the body is not an array', async () => {
        status = 200;
        reply = '{"message":"nope"}';
        const out = await answering(
          configured(),
          `supabase_select_checked runs 'a=b'`
        );
        expect(out.stdout).toBe('rc=1');
      });

      it.each([
        [{}],
        [{ AGENT_SUPABASE_URL: 'http://127.0.0.1:1' }],
        [{ AGENT_SUPABASE_SERVICE_KEY: KEY }]
      ])('returns 1 without calling when %j is not enough', async (env) => {
        const out = await zsh(env, `supabase_select_checked runs 'a=b'`);
        expect(out.stdout).toBe('rc=1');
        expect(hits).toEqual([]);
      });
    });

    it.each([
      [{}],
      [{ AGENT_SUPABASE_URL: 'http://127.0.0.1:1' }],
      [{ AGENT_SUPABASE_SERVICE_KEY: KEY }]
    ])('prints [] without calling when %j is not enough', async (env) => {
      const out = await zsh(
        env,
        `supabase_select runs 'a=b'\nsupabase_patch runs 'a=b' '{"x":1}'`
      );
      expect(out.stdout).toBe('[]\n[]\nrc=0');
      expect(out.stderr).toBe('');
      expect(hits).toEqual([]);
    });

    it('patches with the body and Prefer header and prints the returned rows', async () => {
      status = 200;
      reply = '[{"id":1,"x":1}]';
      const out = await answering(
        configured(),
        `supabase_patch queue_state 'host=eq.nuc' '{"x":1}'`
      );
      expect(out.stdout).toBe('[{"id":1,"x":1}]\nrc=0');
      expect(hits[0]).toMatchObject({
        method: 'PATCH',
        url: '/rest/v1/queue_state?host=eq.nuc',
        body: '{"x":1}'
      });
      expect(hits[0]?.headers['prefer']).toBe('return=representation');
      expect(hits[0]?.headers['content-type']).toBe('application/json');
      expect(hits[0]?.headers['apikey']).toBe(KEY);
    });

    it('patches [] and warns without the key when the call fails', async () => {
      status = 400;
      const out = await answering(
        configured(),
        `supabase_patch runs 'a=b' '{}'`
      );
      expect(out.stdout).toBe('[]\nrc=0');
      expect(out.stderr).toContain('warn: supabase runs?a=b failed');
      expect(out.stderr).not.toContain(KEY);
    });

    it('keeps the key out of curl arguments', async () => {
      status = 200;
      const dir = mkdtempSync(join(tmpdir(), 'fake-curl-'));
      try {
        const argv = join(dir, 'argv');
        writeFileSync(
          join(dir, 'curl'),
          `#!/bin/sh\nprintf '%s\\n' "$@" > "${argv}"\ncat >/dev/null\necho '[]'\n`,
          { mode: 0o755 }
        );
        const out = await zsh(
          {
            ...configured(),
            PATH: `${dir}:${process.env['PATH'] ?? ''}`
          },
          `supabase_select runs 'a=b' >/dev/null\nsupabase_patch runs 'a=b' '{}' >/dev/null`
        );
        expect(out.stdout).toBe('rc=0');
        const args = readFileSync(argv, 'utf8');
        expect(args).toContain('PATCH');
        expect(args).toContain('-K');
        expect(args).not.toContain(KEY);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('telemetry_run', () => {
    it('posts one runs row with the job as jsonb', async () => {
      const out = await zsh(
        configured(),
        `telemetry_run 2026-10-27T10:00:00Z 'planned' COD-9 'log x' true plan 600 5 'install current'`
      );
      expect(out.stdout).toBe('rc=0');
      expect(hits).toHaveLength(1);
      expect(hits[0]?.url).toBe('/rest/v1/runs');
      const body = JSON.parse(hits[0]?.body ?? '') as Record<string, unknown>;
      expect(body).toMatchObject({
        started_at: '2026-10-27T10:00:00Z',
        outcome: 'planned',
        ticket: 'COD-9',
        detail: 'log x',
        attended: true,
        job: {
          kind: 'plan',
          interval: 600,
          limit: 5,
          version: 'install current'
        }
      });
      expect(typeof body['host']).toBe('string');
      expect(body['finished_at']).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+Z$/);
    });

    it('turns empty fields into null and survives quotes in the detail', async () => {
      await zsh(
        configured(),
        `telemetry_run 2026-10-27T10:00:00Z idle '' 'say "hi" \\ there' '' suggest '' '' ''`
      );
      expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
        ticket: null,
        detail: 'say "hi" \\ there',
        attended: null,
        job: { kind: 'suggest', interval: null, limit: null, version: null }
      });
    });

    it('sends nothing without the env vars', async () => {
      const out = await zsh(
        {},
        `telemetry_run 2026-10-27T10:00:00Z idle '' '' '' plan '' '' ''`
      );
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
    });
  });

  describe('telemetry_env_search', () => {
    it('unexports the service key before searching, even when nothing is read', async () => {
      const out = await zsh(
        {
          AGENT_SUPABASE_URL: 'https://x.supabase.co',
          AGENT_SUPABASE_SERVICE_KEY: 'k'
        },
        `telemetry_env_search /nonexistent; print -r -- "\${(t)AGENT_SUPABASE_SERVICE_KEY}"`
      );
      expect(out.stdout).toBe('scalar\nrc=0');
    });

    it('reads the service key from the vault file and leaves it unexported', async () => {
      const file = join(tmpdir(), 'telemetry-vault.env');
      writeFileSync(file, 'AGENT_SUPABASE_SERVICE_KEY=vault-key\n');
      const out = await zsh(
        {
          AGENT_SUPABASE_URL: 'https://x.supabase.co',
          AGENT_QUEUE_VAULT_FILE: file
        },
        `telemetry_env_search /nonexistent; print -r -- "$AGENT_SUPABASE_SERVICE_KEY \${(t)AGENT_SUPABASE_SERVICE_KEY}"; env | grep -c vault-key || true`
      );
      rmSync(file, { force: true });
      expect(out.stdout).toBe('vault-key scalar\n0\nrc=0');
    });
  });

  describe('telemetry_queue_state', () => {
    it('upserts the host row on host, with the view as jsonb', async () => {
      const view = JSON.stringify({ next: 'COD-9', limit: { max: 5 } });
      const out = await zsh(
        configured(),
        `telemetry_queue_state '2026-10-28 10:00 · idle' 'Attended: yes' 'Suggested: nothing' 'Job: every 10 min' '${view}'`
      );
      expect(out.stdout).toBe('rc=0');
      expect(hits).toHaveLength(1);
      expect(hits[0]?.url).toBe('/rest/v1/queue_state?on_conflict=host');
      expect(hits[0]?.headers['prefer']).toContain(
        'resolution=merge-duplicates'
      );
      const body = JSON.parse(hits[0]?.body ?? '') as Record<string, unknown>;
      expect(body).toMatchObject({
        last_run: '2026-10-28 10:00 · idle',
        attended: 'Attended: yes',
        suggested: 'Suggested: nothing',
        job: 'Job: every 10 min',
        view: { next: 'COD-9', limit: { max: 5 } }
      });
      expect(typeof body['host']).toBe('string');
      expect(body['at']).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+Z$/);
    });

    // A single argument holds at most 128 KB; the view is bigger than that on a busy queue
    it('posts a view of 300 KB intact', async () => {
      const view = JSON.stringify({ pad: 'x'.repeat(300_000) });
      writeFileSync(join(tmpdir(), 'big-view.json'), view);
      const out = await zsh(
        configured(),
        `telemetry_queue_state 'x' '' '' '' "$(cat '${join(tmpdir(), 'big-view.json')}')"`
      );
      expect(out.stdout).toBe('rc=0');
      expect(hits).toHaveLength(1);
      const body = JSON.parse(hits[0]?.body ?? '') as {
        view: { pad: string };
      };
      expect(body.view.pad).toHaveLength(300_000);
    });

    it('turns empty fields and an invalid view into null', async () => {
      await zsh(configured(), `telemetry_queue_state 'x' '' '' '' ''`);
      await zsh(
        configured(),
        `telemetry_queue_state 'x' '' '' '' 'not json {'`
      );
      expect(hits).toHaveLength(2);
      for (const hit of hits) {
        expect(JSON.parse(hit.body)).toMatchObject({
          last_run: 'x',
          attended: null,
          suggested: null,
          job: null,
          view: null
        });
      }
    });

    describe('the watch', () => {
      const watch = '{"COD-1":{"pr":12,"state":"open","unresolved":1}}';

      it('patches it onto the host row after the upsert', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '${watch}'`
        );
        expect(hits).toHaveLength(2);
        expect(hits[0]?.method).toBe('POST');
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[1]?.method).toBe('PATCH');
        expect(hits[1]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[1]?.body ?? '')).toEqual({
          watch: JSON.parse(watch)
        });
      });

      it('sends the upsert only when it is absent', async () => {
        await zsh(configured(), `telemetry_queue_state 'x' '' '' '' ''`);
        expect(hits).toHaveLength(1);
      });

      // A host whose watch.json is gone must not keep serving its last one
      it('clears the column when it is empty', async () => {
        await zsh(configured(), `telemetry_queue_state 'x' '' '' '' '' ''`);
        expect(hits).toHaveLength(2);
        expect(JSON.parse(hits[1]?.body ?? '')).toEqual({ watch: null });
      });

      it('patches null for an invalid one', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' 'not json {'`
        );
        expect(hits).toHaveLength(2);
        expect(JSON.parse(hits[1]?.body ?? '')).toEqual({ watch: null });
      });
    });

    describe('the renovate state', () => {
      const renovate = '{"754":{"pr":754,"state":"failing","ticket":null}}';

      it('patches it in a patch of its own, after the watch', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '${renovate}'`
        );
        expect(hits).toHaveLength(3);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[1]?.method).toBe('PATCH');
        expect(JSON.parse(hits[1]?.body ?? '')).toEqual({ watch: {} });
        expect(hits[2]?.method).toBe('PATCH');
        expect(hits[2]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[2]?.body ?? '')).toEqual({
          renovate: JSON.parse(renovate)
        });
      });

      it('patches null when it is empty or invalid', async () => {
        await zsh(configured(), `telemetry_queue_state 'x' '' '' '' '' '' ''`);
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '' 'not json {'`
        );
        expect(hits).toHaveLength(6);
        expect(JSON.parse(hits[2]?.body ?? '')).toEqual({ renovate: null });
        expect(JSON.parse(hits[5]?.body ?? '')).toEqual({ renovate: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(configured(), `telemetry_queue_state 'x' '' '' '' '' '{}'`);
        expect(hits).toHaveLength(2);
        expect(hits.every((h) => !h.body.includes('renovate'))).toBe(true);
      });
    });

    describe('the devlog line', () => {
      const devlog = '2026-11-13 · nothing this week';

      it('patches it in a patch of its own, after the renovate state', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '${devlog}'`
        );
        expect(hits).toHaveLength(4);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[3]?.method).toBe('PATCH');
        expect(hits[3]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[3]?.body ?? '')).toEqual({ devlog });
      });

      it('patches null when it is empty', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' ''`
        );
        expect(hits).toHaveLength(4);
        expect(JSON.parse(hits[3]?.body ?? '')).toEqual({ devlog: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}'`
        );
        expect(hits).toHaveLength(3);
        expect(hits.every((h) => !h.body.includes('devlog'))).toBe(true);
      });
    });

    describe('the review line', () => {
      const review = '2026-11-14 · nothing to review';

      it('patches it in a patch of its own, after the devlog line', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '${review}'`
        );
        expect(hits).toHaveLength(5);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[4]?.method).toBe('PATCH');
        expect(hits[4]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[4]?.body ?? '')).toEqual({ review });
      });

      it('patches null when it is empty', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' ''`
        );
        expect(hits).toHaveLength(5);
        expect(JSON.parse(hits[4]?.body ?? '')).toEqual({ review: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' ''`
        );
        expect(hits).toHaveLength(4);
        expect(hits.every((h) => !h.body.includes('review'))).toBe(true);
      });
    });

    describe('the deploy state', () => {
      const deploy = '{"tag":"sha-b","phase":"checking","by":"self"}';

      it('patches it in a patch of its own, after the review line', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '${deploy}'`
        );
        expect(hits).toHaveLength(6);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[5]?.method).toBe('PATCH');
        expect(hits[5]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[5]?.body ?? '')).toEqual({
          deploy: JSON.parse(deploy)
        });
      });

      it('patches null when it is empty or not JSON', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' ''`
        );
        expect(hits).toHaveLength(6);
        expect(JSON.parse(hits[5]?.body ?? '')).toEqual({ deploy: null });
        hits.length = 0;
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' 'nope'`
        );
        expect(JSON.parse(hits[5]?.body ?? '')).toEqual({ deploy: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' ''`
        );
        expect(hits).toHaveLength(5);
        expect(hits.every((h) => !h.body.includes('deploy'))).toBe(true);
      });
    });

    describe('the notify dial', () => {
      const notify = '{"level":"action","muteUntil":null}';

      it('patches it in a patch of its own, after the deploy state', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '${notify}'`
        );
        expect(hits).toHaveLength(7);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[6]?.method).toBe('PATCH');
        expect(hits[6]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[6]?.body ?? '')).toEqual({
          notify: JSON.parse(notify)
        });
      });

      it('patches null when it is empty or not JSON', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' 'nope'`
        );
        expect(JSON.parse(hits[6]?.body ?? '')).toEqual({ notify: null });
        hits.length = 0;
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' ''`
        );
        expect(JSON.parse(hits[6]?.body ?? '')).toEqual({ notify: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}'`
        );
        expect(hits).toHaveLength(6);
        expect(hits.every((h) => !h.body.includes('notify'))).toBe(true);
      });
    });

    describe('the devlog next run', () => {
      const next =
        '{"state":"done","next":"2026-11-27","hour":9,"text":"done, next in 5 day(s)"}';

      it('patches it in a patch of its own, after the notify dial', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}' '${next}'`
        );
        expect(hits).toHaveLength(8);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[7]?.method).toBe('PATCH');
        expect(hits[7]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[7]?.body ?? '')).toEqual({
          devlog_next: JSON.parse(next)
        });
      });

      it('patches null when it is empty or not JSON', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}' ''`
        );
        expect(JSON.parse(hits[7]?.body ?? '')).toEqual({ devlog_next: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}'`
        );
        expect(hits).toHaveLength(7);
        expect(hits.every((h) => !h.body.includes('devlog_next'))).toBe(true);
      });
    });

    describe('the suggestion next reel', () => {
      const next =
        '{"state":"skipped","next":"2026-11-28","hour":6,"open":20,"cards":0,"lanes":[{"lane":"desk","open":5,"quota":5},{"lane":"admin","open":5,"quota":5},{"lane":"site","open":5,"quota":5},{"lane":"code","open":5,"quota":5}],"text":"skipped, every lane full (open desk:5,admin:5,site:5,code:5)"}';

      it('patches it in a patch of its own, after the devlog next run', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}' '{}' '${next}'`
        );
        expect(hits).toHaveLength(9);
        const host = (JSON.parse(hits[0]?.body ?? '') as { host: string }).host;
        expect(hits[8]?.method).toBe('PATCH');
        expect(hits[8]?.url).toBe(
          `/rest/v1/queue_state?host=eq.${encodeURIComponent(host)}`
        );
        expect(JSON.parse(hits[8]?.body ?? '')).toEqual({
          suggest_next: JSON.parse(next)
        });
      });

      it('patches null when it is empty or not JSON', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}' '{}' ''`
        );
        expect(JSON.parse(hits[8]?.body ?? '')).toEqual({ suggest_next: null });
      });

      it('sends no patch for it when absent', async () => {
        await zsh(
          configured(),
          `telemetry_queue_state 'x' '' '' '' '' '{}' '{}' '' '' '{}' '{}' '{}'`
        );
        expect(hits).toHaveLength(8);
        expect(hits.every((h) => !h.body.includes('suggest_next'))).toBe(true);
      });
    });

    it('sends nothing without the env vars', async () => {
      const out = await zsh({}, `telemetry_queue_state x '' '' '' ''`);
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
    });
  });

  describe('notices_drain', () => {
    let dir: string;
    let queueHome: string;
    let spool: string;
    let slack: string;

    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000)
        .toISOString()
        .replace(/\.\d+Z$/, 'Z');

    // mtime orders the drain, the name does not
    const spoolFile = (name: string, content: unknown, mtime = Date.now()) => {
      const file = join(spool, name);
      writeFileSync(
        file,
        typeof content === 'string' ? content : JSON.stringify(content)
      );
      utimesSync(file, mtime / 1000, mtime / 1000);
    };
    const notice = (text: string, extra: Record<string, unknown> = {}) => ({
      text,
      level: 'action',
      source: 'run',
      ticket: 'COD-1',
      at: minutesAgo(1),
      ...extra
    });

    const drain = (
      env: Record<string, string> = {},
      curl = `cat >> "${slack}"; echo >> "${slack}"`
    ) =>
      zsh(
        {
          HOME: dir,
          AGENT_QUEUE_HOME: queueHome,
          AGENT_QUEUE_CURL_CMD: curl,
          ...env
        },
        `notices_drain "${queueHome}"`
      );
    const keyed = () => ({
      ...configured(),
      SLACK_WEBHOOK_URL: 'https://hooks.example/x'
    });
    const unkeyed = () => ({ SLACK_WEBHOOK_URL: 'https://hooks.example/x' });

    const slackPosts = () =>
      existsSync(slack)
        ? readFileSync(slack, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => (JSON.parse(l) as { text: string }).text)
        : [];
    const remaining = () => readdirSync(spool).sort();
    const rows = () =>
      hits.map((h) => JSON.parse(h.body) as Record<string, unknown>);

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'notices-drain-'));
      queueHome = join(dir, 'queue');
      spool = join(queueHome, 'notify-spool');
      slack = join(dir, 'slack.log');
      mkdirSync(spool, { recursive: true });
      copyFileSync(NOTIFY_SH, join(queueHome, 'notify.sh'));
      chmodSync(join(queueHome, 'notify.sh'), 0o755);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    describe('with the key', () => {
      it('upserts each file into notices, ignoring duplicates, and removes it', async () => {
        spoolFile('1700000000-11.json', notice('first'), Date.now() - 2000);
        spoolFile(
          '1700000001-12.json',
          notice('second', { level: 'info', source: 'review', ticket: null }),
          Date.now() - 1000
        );
        const out = await drain(keyed());
        expect(out.stdout).toBe('rc=0');
        expect(hits).toHaveLength(2);
        for (const hit of hits) {
          expect(hit.method).toBe('POST');
          expect(hit.url).toBe('/rest/v1/notices?on_conflict=id');
          expect(hit.headers['prefer']).toBe(
            'resolution=ignore-duplicates,return=minimal'
          );
        }
        const [first, second] = rows();
        const host = first?.['host'] as string;
        expect(host).toMatch(/\S/);
        expect(first).toEqual({
          id: `${host}:1700000000-11`,
          at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]+Z$/),
          host,
          level: 'action',
          source: 'run',
          ticket: 'COD-1',
          push: null,
          text: 'first'
        });
        expect(second).toEqual({
          id: `${host}:1700000001-12`,
          at: expect.any(String),
          host,
          level: 'info',
          source: 'review',
          ticket: null,
          push: null,
          text: 'second'
        });
        expect(remaining()).toEqual([]);
        expect(slackPosts()).toEqual([]);
        expect(existsSync(join(queueHome, 'notices-drain.lock'))).toBe(false);
      });

      it('carries one of the six push kinds into the row and reads any other as null', async () => {
        spoolFile(
          '1-1.json',
          notice('a', { push: 'approval' }),
          Date.now() - 6000
        );
        spoolFile(
          '1-2.json',
          notice('b', { push: 'deploy' }),
          Date.now() - 5000
        );
        spoolFile(
          '1-3.json',
          notice('c', { push: 'run_failed' }),
          Date.now() - 4000
        );
        spoolFile(
          '1-4.json',
          notice('d', { push: 'waiting' }),
          Date.now() - 3000
        );
        spoolFile(
          '1-5.json',
          notice('e', { push: 'email' }),
          Date.now() - 2000
        );
        spoolFile('1-6.json', notice('f', { push: 7 }), Date.now() - 1000);
        await drain(keyed());
        expect(rows().map((r) => r['push'])).toEqual([
          'approval',
          'deploy',
          'run_failed',
          'waiting',
          null,
          null
        ]);
      });

      it('reads an at that is no ISO time as now, and a source or ticket that is no string as null', async () => {
        spoolFile(
          '1-1.json',
          notice('odd', { at: 'soon', source: 7, ticket: { id: 'COD-1' } })
        );
        await drain(keyed());
        const [row] = rows();
        expect(row?.['at']).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+Z$/);
        expect(row?.['source']).toBeNull();
        expect(row?.['ticket']).toBeNull();
        expect(row?.['text']).toBe('odd');
        expect(remaining()).toEqual([]);
      });

      it('writes notices-drained-at when no insert failed', async () => {
        spoolFile('1-1.json', notice('a'));
        const before = Math.floor(Date.now() / 1000);
        await drain(keyed());
        const stamp = Number(
          readFileSync(join(queueHome, 'notices-drained-at'), 'utf8').trim()
        );
        expect(stamp).toBeGreaterThanOrEqual(before);
        expect(stamp).toBeLessThanOrEqual(before + 60);
      });

      it('writes notices-drained-at for an empty spool', async () => {
        await drain(keyed());
        expect(existsSync(join(queueHome, 'notices-drained-at'))).toBe(true);
      });

      it('keeps a file whose insert failed and does not write notices-drained-at', async () => {
        status = 500;
        spoolFile('1-1.json', notice('a'));
        const out = await drain(keyed());
        expect(out.stdout).toContain('rc=0');
        expect(remaining()).toEqual(['1-1.json']);
        expect(existsSync(join(queueHome, 'notices-drained-at'))).toBe(false);
        expect(slackPosts()).toEqual([]);
      });

      it('drops only the file that failed from the removals', async () => {
        refuse = (b) => b.includes('"text":"bad"');
        spoolFile('1-1.json', notice('good'), Date.now() - 2000);
        spoolFile('2-2.json', notice('bad'), Date.now() - 1000);
        await drain(keyed());
        expect(remaining()).toEqual(['2-2.json']);
        expect(existsSync(join(queueHome, 'notices-drained-at'))).toBe(false);
      });

      it('posts an urgent file over 10 minutes old straight to Slack when its insert failed', async () => {
        status = 500;
        spoolFile(
          '1-1.json',
          notice('down', { level: 'urgent', at: minutesAgo(11) })
        );
        await drain(keyed());
        expect(slackPosts()).toEqual([':rotating_light: down']);
        expect(remaining()).toEqual([]);
      });

      it('keeps a younger urgent file whose insert failed', async () => {
        status = 500;
        spoolFile(
          '1-1.json',
          notice('down', { level: 'urgent', at: minutesAgo(5) })
        );
        await drain(keyed());
        expect(slackPosts()).toEqual([]);
        expect(remaining()).toEqual(['1-1.json']);
      });

      it('keeps an old urgent file when the Slack post fails too', async () => {
        status = 500;
        spoolFile(
          '1-1.json',
          notice('down', { level: 'urgent', at: minutesAgo(11) })
        );
        await drain(keyed(), 'cat >/dev/null; false');
        expect(remaining()).toEqual(['1-1.json']);
      });

      it('does not post an old action file whose insert failed', async () => {
        status = 500;
        spoolFile('1-1.json', notice('late', { at: minutesAgo(60) }));
        await drain(keyed());
        expect(slackPosts()).toEqual([]);
        expect(remaining()).toEqual(['1-1.json']);
      });

      it('removes a file that is unreadable or has no text, without inserting', async () => {
        spoolFile('1-1.json', 'not json {');
        spoolFile('2-2.json', { level: 'info' });
        spoolFile('3-3.json', { text: '' });
        const out = await drain(keyed());
        expect(out.stdout).toBe('rc=0');
        expect(hits).toEqual([]);
        expect(remaining()).toEqual([]);
      });

      it('takes the oldest file first', async () => {
        const now = Date.now();
        spoolFile('a.json', notice('newest'), now);
        spoolFile('b.json', notice('oldest'), now - 3000);
        spoolFile('c.json', notice('middle'), now - 2000);
        await drain(keyed());
        expect(rows().map((r) => r['text'])).toEqual([
          'oldest',
          'middle',
          'newest'
        ]);
      });

      it('reads an unknown level as action', async () => {
        spoolFile('1-1.json', notice('a', { level: 'loud' }));
        await drain(keyed());
        expect(rows()[0]?.['level']).toBe('action');
      });

      it('does nothing without a notify.sh in the queue home', async () => {
        rmSync(join(queueHome, 'notify.sh'));
        spoolFile('1-1.json', notice('a'));
        const out = await drain(keyed());
        expect(out.stdout).toBe('rc=0');
        expect(hits).toEqual([]);
        expect(remaining()).toEqual(['1-1.json']);
      });
    });

    describe('without the key', () => {
      const dial = (level: string) =>
        writeFileSync(join(queueHome, 'notify-level'), level);

      it('inserts nothing, posts what the dial lets through and removes it', async () => {
        dial('action');
        spoolFile('1-1.json', notice('act'), Date.now() - 2000);
        spoolFile(
          '2-2.json',
          notice('urg', { level: 'urgent' }),
          Date.now() - 1000
        );
        await drain(unkeyed());
        expect(hits).toEqual([]);
        expect(slackPosts()).toEqual(['act', ':rotating_light: urg']);
        expect(remaining()).toEqual([]);
        expect(existsSync(join(queueHome, 'notices-drained-at'))).toBe(false);
      });

      it('removes a file the dial holds without posting it', async () => {
        dial('urgent');
        spoolFile('1-1.json', notice('act'));
        spoolFile('2-2.json', notice('info', { level: 'info' }));
        await drain(unkeyed());
        expect(slackPosts()).toEqual([]);
        expect(remaining()).toEqual([]);
      });

      it('keeps a file whose post failed', async () => {
        dial('all');
        spoolFile('1-1.json', notice('act'));
        await drain(unkeyed(), 'cat >/dev/null; false');
        expect(remaining()).toEqual(['1-1.json']);
      });

      it('removes a file the dial lets through when there is no webhook', async () => {
        dial('all');
        spoolFile('1-1.json', notice('act'));
        await drain({});
        expect(slackPosts()).toEqual([]);
        expect(remaining()).toEqual([]);
      });
    });

    describe('the lock', () => {
      it('makes a second drain a no-op while the directory is there', async () => {
        mkdirSync(join(queueHome, 'notices-drain.lock'));
        spoolFile('1-1.json', notice('a'));
        const out = await drain(keyed());
        expect(out.stdout).toBe('rc=0');
        expect(hits).toEqual([]);
        expect(remaining()).toEqual(['1-1.json']);
        expect(existsSync(join(queueHome, 'notices-drain.lock'))).toBe(true);
        expect(existsSync(join(queueHome, 'notices-drained-at'))).toBe(false);
      });
    });
  });

  describe('notices_fallback', () => {
    let dir: string;
    let queueHome: string;
    let slack: string;

    const row = (id: string, text: string) => ({ id, text });
    // The select answers with the rows, a claim with the row it changed
    const serve = (
      rows: { id: string; text: string }[],
      claim: (url: string) => string = () => '[{"id":"x"}]'
    ) => {
      respond = (method, url) =>
        method === 'GET'
          ? JSON.stringify(rows)
          : url.includes('state=eq.pending')
            ? claim(url)
            : '[]';
    };
    const fallback = (
      env: Record<string, string> = {},
      curl = `cat >> "${slack}"; echo >> "${slack}"`
    ) =>
      zsh(
        {
          HOME: dir,
          AGENT_QUEUE_HOME: queueHome,
          AGENT_QUEUE_CURL_CMD: curl,
          SLACK_WEBHOOK_URL: 'https://hooks.example/x',
          ...configured(),
          ...env
        },
        `notices_fallback "${queueHome}"`
      );
    const slackPosts = () =>
      existsSync(slack)
        ? readFileSync(slack, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => (JSON.parse(l) as { text: string }).text)
        : [];
    const patches = () => hits.filter((h) => h.method === 'PATCH');
    // The reset of the claim at patches()[claim]: only the row that claim made
    const resetUrl = (claim: number) => {
      const at = (
        JSON.parse(patches()[claim]?.body ?? '{}') as { forwarded_at: string }
      ).forwarded_at;
      // Microseconds, so a relay mark in whole seconds never matches the reset
      expect(at).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
      return `/rest/v1/notices?id=eq.${patches()[claim]?.url?.match(/id=eq\.([^&]+)/)?.[1]}&state=eq.forwarded&forwarded_at=eq.${at}`;
    };

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'notices-fallback-'));
      queueHome = join(dir, 'queue');
      slack = join(dir, 'slack.log');
      mkdirSync(queueHome, { recursive: true });
      copyFileSync(NOTIFY_SH, join(queueHome, 'notify.sh'));
      chmodSync(join(queueHome, 'notify.sh'), 0o755);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('claims an old pending urgent row and posts it', async () => {
      serve([row('mac:1-1', 'deploy failed')]);
      const out = await fallback();
      expect(out.stdout).toBe('rc=0');
      expect(patches()).toHaveLength(1);
      expect(patches()[0]?.url).toBe(
        '/rest/v1/notices?id=eq.mac%3A1-1&state=eq.pending'
      );
      expect(JSON.parse(patches()[0]?.body ?? '{}')).toMatchObject({
        state: 'forwarded',
        forwarded_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]+\.\d{6}Z$/)
      });
      expect(slackPosts()).toEqual([expect.stringContaining('deploy failed')]);
    });

    it('asks only for this host, urgent, pending rows older than the threshold', async () => {
      serve([]);
      const before = Date.now();
      const named = await zsh({}, 'telemetry_host');
      const host = named.stdout.split('\n')[0] ?? '';
      expect(host).not.toBe('');
      await fallback({ AGENT_QUEUE_NOTICE_FALLBACK_SECONDS: '120' });
      expect(hits).toHaveLength(1);
      const url = new URL(hits[0]?.url ?? '', origin);
      expect(url.pathname).toBe('/rest/v1/notices');
      const q = url.searchParams;
      expect(q.get('host')).toBe(`eq.${host}`);
      expect(q.get('level')).toBe('eq.urgent');
      expect(q.get('state')).toBe('eq.pending');
      expect(q.get('order')).toBe('received_at.asc');
      expect(q.get('limit')).toBe('20');
      expect(q.get('select')).toBe('id,text');
      const cutoff = Date.parse(
        (q.get('received_at') ?? '').replace(/^lt\./, '')
      );
      expect(Math.abs(cutoff - (before - 120_000))).toBeLessThan(15_000);
      expect(slackPosts()).toEqual([]);
    });

    it('posts nothing when the claim is lost', async () => {
      serve([row('mac:1-1', 'a')], () => '[]');
      const out = await fallback();
      expect(out.stdout).toBe('rc=0');
      expect(patches()).toHaveLength(1);
      expect(slackPosts()).toEqual([]);
    });

    it('sets a row back to pending when the post fails, and goes on', async () => {
      serve([row('mac:1-1', 'a'), row('mac:1-2', 'b')]);
      const out = await fallback({}, 'false');
      expect(out.stdout).toBe('rc=0');
      expect(patches().map((h) => h.url)).toEqual([
        '/rest/v1/notices?id=eq.mac%3A1-1&state=eq.pending',
        resetUrl(0),
        '/rest/v1/notices?id=eq.mac%3A1-2&state=eq.pending',
        resetUrl(2)
      ]);
      expect(JSON.parse(patches()[1]?.body ?? '{}')).toEqual({
        state: 'pending',
        forwarded_at: null
      });
    });

    it('sets the row back and stops when the post finds no webhook', async () => {
      writeFileSync(
        join(queueHome, 'notify.sh'),
        '#!/bin/zsh\n[[ "$1" == --webhook ]] && exit 0\nexit 3\n'
      );
      serve([row('mac:1-1', 'a'), row('mac:1-2', 'b')]);
      const out = await fallback();
      expect(out.stdout).toBe('rc=0');
      expect(patches().map((h) => h.url)).toEqual([
        '/rest/v1/notices?id=eq.mac%3A1-1&state=eq.pending',
        resetUrl(0)
      ]);
      expect(JSON.parse(patches()[1]?.body ?? '{}')).toEqual({
        state: 'pending',
        forwarded_at: null
      });
    });

    it('asks for nothing without a webhook', async () => {
      serve([row('mac:1-1', 'a')]);
      const out = await fallback({ SLACK_WEBHOOK_URL: '' });
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
    });

    it('does nothing with telemetry off', async () => {
      serve([row('mac:1-1', 'a')]);
      const out = await fallback({
        AGENT_SUPABASE_URL: '',
        AGENT_SUPABASE_SERVICE_KEY: ''
      });
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
      expect(slackPosts()).toEqual([]);
    });
  });

  describe('telemetry_session', () => {
    it('upserts the heartbeat on id', async () => {
      await zsh(configured(), `telemetry_session abc attended`);
      expect(hits[0]?.url).toBe('/rest/v1/sessions?on_conflict=id');
      expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
        id: 'abc',
        kind: 'attended'
      });
    });

    it('sends the state and detail', async () => {
      await zsh(configured(), `telemetry_session abc attended ended other`);
      expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
        state: 'ended',
        detail: 'other'
      });
    });

    it('sends null state and detail when omitted', async () => {
      await zsh(configured(), `telemetry_session abc attended`);
      const body = JSON.parse(hits[0]?.body ?? '');
      expect(body.state).toBeNull();
      expect(body.detail).toBeNull();
    });

    it('leaves ticket and started_at out when not passed', async () => {
      await zsh(
        configured(),
        `telemetry_session abc attended working '' strict`
      );
      const body = JSON.parse(hits[0]?.body ?? '');
      expect(body).not.toHaveProperty('ticket');
      expect(body).not.toHaveProperty('started_at');
    });

    it('sends the ticket and started_at when passed', async () => {
      await zsh(
        configured(),
        `telemetry_session abc implement working '' '' COD-12 2026-12-07T10:00:00Z`
      );
      expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
        ticket: 'COD-12',
        started_at: '2026-12-07T10:00:00Z'
      });
    });

    it('sends a null ticket when passed empty', async () => {
      await zsh(
        configured(),
        `telemetry_session abc implement working '' '' '' 2026-12-07T10:00:00Z`
      );
      const body = JSON.parse(hits[0]?.body ?? '');
      expect(body.ticket).toBeNull();
      expect(body.started_at).toBe('2026-12-07T10:00:00Z');
    });

    it('fails a failed send only when strict', async () => {
      status = 500;
      const lax = await zsh(configured(), `telemetry_session abc implement`);
      expect(lax.stdout).toBe('rc=0');
      const strict = await zsh(
        configured(),
        `telemetry_session abc implement working '' strict`
      );
      expect(strict.stdout).toBe('rc=1');
      status = 201;
      const good = await zsh(
        configured(),
        `telemetry_session abc implement working '' strict`
      );
      expect(good.stdout).toBe('rc=0');
    });
  });

  describe('telemetry_host_metrics', () => {
    let root: string;

    const fixture = (cgroupMax: string | null) => {
      mkdirSync(join(root, 'proc'), { recursive: true });
      mkdirSync(join(root, 'sys/fs/cgroup'), { recursive: true });
      writeFileSync(join(root, 'proc/loadavg'), '0.52 1.25 2.50 1/300 4242\n');
      writeFileSync(
        join(root, 'proc/cpuinfo'),
        'processor\t: 0\nmodel name\t: x\n\nprocessor\t: 1\nmodel name\t: x\n\nprocessor\t: 2\nmodel name\t: x\n'
      );
      writeFileSync(
        join(root, 'proc/meminfo'),
        'MemTotal:        8000000 kB\nMemFree:          100000 kB\nMemAvailable:    3000000 kB\nSwapTotal:       2000000 kB\nSwapFree:        1500000 kB\n'
      );
      writeFileSync(join(root, 'sys/fs/cgroup/memory.current'), '123456\n');
      if (cgroupMax !== null) {
        writeFileSync(join(root, 'sys/fs/cgroup/memory.max'), `${cgroupMax}\n`);
      }
    };

    const env = (os = 'Linux') => ({
      ...configured(),
      HOST_METRICS_OS: os,
      HOST_METRICS_PROC: join(root, 'proc'),
      HOST_METRICS_SYS: join(root, 'sys'),
      HOST_METRICS_DISK: root
    });

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'host-metrics-'));
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('inserts one row, then prunes this host past 7 days', async () => {
      fixture('4294967296');
      const out = await zsh(env(), 'telemetry_host_metrics');
      expect(out.stdout).toBe('rc=0');
      expect(hits).toHaveLength(2);
      expect(hits[0]).toMatchObject({
        method: 'POST',
        url: '/rest/v1/host_metrics'
      });
      const body = JSON.parse(hits[0]?.body ?? '') as Record<string, unknown>;
      expect(body).toMatchObject({
        load1: 0.52,
        load5: 1.25,
        load15: 2.5,
        mem_total: 8000000 * 1024,
        mem_available: 3000000 * 1024,
        swap_total: 2000000 * 1024,
        swap_free: 1500000 * 1024,
        cgroup_mem_current: 123456,
        cgroup_mem_max: 4294967296
      });
      expect(typeof body['host']).toBe('string');
      expect(body['cores']).toBe(3);
      expect(body['disk_free']).toBeGreaterThan(0);
      expect(body['disk_total']).toBeGreaterThanOrEqual(
        Number(body['disk_free'])
      );

      expect(hits[1]?.method).toBe('DELETE');
      const url = new URL(hits[1]?.url ?? '', origin);
      expect(url.pathname).toBe('/rest/v1/host_metrics');
      expect(url.searchParams.get('host')).toBe(`eq.${String(body['host'])}`);
      const cutoff = Date.parse(
        (url.searchParams.get('at') ?? '').replace('lt.', '')
      );
      expect(Date.now() - cutoff).toBeGreaterThan(7 * 86400_000 - 60_000);
      expect(Date.now() - cutoff).toBeLessThan(7 * 86400_000 + 60_000);
      expect(hits[1]?.headers['apikey']).toBe(KEY);
    });

    it('sends exposed as given, and leaves it out without the argument', async () => {
      fixture('max');
      await zsh(
        env(),
        `telemetry_host_metrics '["GH_TOKEN","claude as agent (pid 7)"]'`
      );
      await zsh(env(), `telemetry_host_metrics '[]'`);
      await zsh(env(), 'telemetry_host_metrics');
      const bodies = hits
        .filter((h) => h.method === 'POST')
        .map((h) => JSON.parse(h.body ?? '') as Record<string, unknown>);
      expect(bodies).toHaveLength(3);
      expect(bodies[0]?.['exposed']).toEqual([
        'GH_TOKEN',
        'claude as agent (pid 7)'
      ]);
      expect(bodies[1]?.['exposed']).toEqual([]);
      expect(bodies[2]).not.toHaveProperty('exposed');
    });

    it('sends the boot report when nuc-boot.json parses, and leaves it out otherwise', async () => {
      fixture('max');
      const home = join(root, 'home');
      mkdirSync(home);
      const bootEnv = { ...env(), AGENT_QUEUE_HOME: home };
      await zsh(bootEnv, 'telemetry_host_metrics');
      writeFileSync(join(home, 'nuc-boot.json'), 'not json');
      await zsh(bootEnv, 'telemetry_host_metrics');
      writeFileSync(
        join(home, 'nuc-boot.json'),
        JSON.stringify({
          bootId: 'b2',
          bootAt: '2026-12-10T01:02:03Z',
          reason: 'watchdog'
        })
      );
      await zsh(bootEnv, 'telemetry_host_metrics');
      const bodies = hits
        .filter((h) => h.method === 'POST')
        .map((h) => JSON.parse(h.body ?? '') as Record<string, unknown>);
      expect(bodies).toHaveLength(3);
      for (const body of bodies.slice(0, 2)) {
        expect(body).not.toHaveProperty('boot_at');
        expect(body).not.toHaveProperty('boot_reason');
      }
      expect(bodies[2]).toMatchObject({
        boot_at: '2026-12-10T01:02:03Z',
        boot_reason: 'watchdog'
      });
    });

    it('retries once without exposed when the strict post fails', async () => {
      fixture('max');
      refuse = (body) => body.includes('"exposed"');
      const out = await zsh(env(), `telemetry_host_metrics '["GH_TOKEN"]'`);
      expect(out.stdout).toBe('rc=0');
      const posts = hits.filter((h) => h.method === 'POST');
      expect(posts).toHaveLength(2);
      expect(JSON.parse(posts[0]?.body ?? '')).toHaveProperty('exposed');
      expect(JSON.parse(posts[1]?.body ?? '')).not.toHaveProperty('exposed');
      expect(JSON.parse(posts[1]?.body ?? '')).toHaveProperty('load1');
    });

    it('retries without the boot keys when a refused post carried them', async () => {
      fixture('max');
      const home = join(root, 'home');
      mkdirSync(home);
      writeFileSync(
        join(home, 'nuc-boot.json'),
        JSON.stringify({
          bootId: 'b2',
          bootAt: '2026-12-10T01:02:03Z',
          reason: 'watchdog'
        })
      );
      refuse = (body) => body.includes('"boot_at"');
      const out = await zsh(
        { ...env(), AGENT_QUEUE_HOME: home },
        `telemetry_host_metrics`
      );
      expect(out.stdout).toBe('rc=0');
      const posts = hits.filter((h) => h.method === 'POST');
      expect(posts).toHaveLength(2);
      expect(JSON.parse(posts[0]?.body ?? '')).toHaveProperty('boot_at');
      const retry = JSON.parse(posts[1]?.body ?? '') as Record<string, unknown>;
      for (const key of ['boot_at', 'boot_reason', 'exposed']) {
        expect(retry).not.toHaveProperty(key);
      }
      expect(retry).toHaveProperty('load1');
    });

    it('sends one post when the exposed post succeeds', async () => {
      fixture('max');
      await zsh(env(), `telemetry_host_metrics '[]'`);
      expect(hits.filter((h) => h.method === 'POST')).toHaveLength(1);
    });

    it('does not retry without exposed: one post, as before', async () => {
      fixture('max');
      status = 400;
      await zsh(env(), 'telemetry_host_metrics');
      expect(hits.filter((h) => h.method === 'POST')).toHaveLength(1);
    });

    it.each([['max'], [null]])(
      'sends a null cgroup limit when memory.max is %j',
      async (max) => {
        fixture(max);
        await zsh(env(), 'telemetry_host_metrics');
        expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
          cgroup_mem_current: 123456,
          cgroup_mem_max: null
        });
      }
    );

    it('falls back to nproc when cpuinfo is missing', async () => {
      fixture('max');
      rmSync(join(root, 'proc/cpuinfo'));
      await zsh(env(), 'telemetry_host_metrics');
      expect(
        Number((JSON.parse(hits[0]?.body ?? '') as { cores: number }).cores)
      ).toBeGreaterThan(0);
    });

    it('writes nothing on Darwin', async () => {
      fixture('max');
      const out = await zsh(env('Darwin'), 'telemetry_host_metrics');
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
    });

    it('writes nothing without the env vars or the proc files', async () => {
      fixture('max');
      await zsh({ ...env(), AGENT_SUPABASE_URL: '' }, 'telemetry_host_metrics');
      rmSync(join(root, 'proc'), { recursive: true });
      const out = await zsh(env(), 'telemetry_host_metrics');
      expect(out.stdout).toBe('rc=0');
      expect(hits).toEqual([]);
    });
  });

  describe('telemetry_env and children', () => {
    const file = join(tmpdir(), `telemetry-env-child-${process.pid}`);
    afterEach(() => rmSync(file, { force: true }));

    it('keeps the key out of a child environment, read from a file or already exported', async () => {
      writeFileSync(
        file,
        'AGENT_SUPABASE_URL=https://x.supabase.co\nAGENT_SUPABASE_SERVICE_KEY=filekey\n'
      );
      const fromFile = await zsh(
        {},
        `telemetry_env "${file}"\nenv | grep -c AGENT_SUPABASE_SERVICE_KEY`
      );
      expect(fromFile.stdout.split('\n')[0]).toBe('0');
      const exported = await zsh(
        {
          AGENT_SUPABASE_URL: 'https://u',
          AGENT_SUPABASE_SERVICE_KEY: 'envkey'
        },
        `telemetry_env "${file}"\nenv | grep -c AGENT_SUPABASE_SERVICE_KEY\nprint -r -- "$AGENT_SUPABASE_SERVICE_KEY"`
      );
      expect(exported.stdout.split('\n').slice(0, 2)).toEqual(['0', 'envkey']);
      // The shell itself still sends with it
      status = 201;
      await zsh(
        { AGENT_SUPABASE_URL: origin, AGENT_SUPABASE_SERVICE_KEY: KEY },
        `telemetry_env "${file}"\nsupabase_insert runs '{}'`
      );
      expect(hits[0]?.headers['apikey']).toBe(KEY);
    });
  });

  describe('telemetry_env', () => {
    const file = join(tmpdir(), `telemetry-env-${process.pid}`);
    afterEach(() => rmSync(file, { force: true }));

    it('reads the two variables as text and lets the environment win', async () => {
      writeFileSync(
        file,
        `OTHER=1\nAGENT_SUPABASE_URL="https://x.supabase.co"\nAGENT_SUPABASE_SERVICE_KEY='k$(touch ${file}.pwned)'\n`
      );
      const out = await zsh(
        {},
        `telemetry_env "${file}"\nprint -r -- "$AGENT_SUPABASE_URL|$AGENT_SUPABASE_SERVICE_KEY|\${OTHER:-}"`
      );
      expect(out.stdout.split('\n')[0]).toBe(
        'https://x.supabase.co|k$(touch ' + file + '.pwned)|'
      );
      const kept = await zsh(
        { AGENT_SUPABASE_URL: 'https://set', AGENT_SUPABASE_SERVICE_KEY: 'kk' },
        `telemetry_env "${file}"\nprint -r -- "$AGENT_SUPABASE_URL"`
      );
      expect(kept.stdout.split('\n')[0]).toBe('https://set');
    });
  });
});
