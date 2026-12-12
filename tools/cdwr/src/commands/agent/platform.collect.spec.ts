import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  notifyEnv,
  probeApps,
  readDeploy,
  readFly,
  readPlatformHealth,
  readSentry,
  readSweep,
  sendNotice,
  writePlatformHealth
} from './platform.collect';
import { SHARED_KEY, emptyHealth, failed, ok } from './platform.logic';

const flyMock = vi.hoisted(() => ({
  status: vi.fn(),
  certs: { list: vi.fn() }
}));

vi.mock('../../services/fly', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/fly')>()),
  fly: () => flyMock
}));

const env = { PLATFORM_SENTRY_AUTH_TOKEN: 'tok', PLATFORM_SENTRY_ORG: 'cdwr' };

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body)));

describe('readSentry', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds up events without a tenant tag on the shared key and queries their top issue by !has:tenant', async () => {
    const queries: string[] = [];
    const fresh: Array<Record<string, string | null>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const params = new URL(url).searchParams;
        if (url.includes('/events/')) {
          return json({
            data:
              params.get('query') === 'is:unresolved'
                ? [
                    { tenant: '', 'count()': 5 },
                    { tenant: 'acme', 'count()': 1 },
                    { tenant: 'beta', 'count()': 0 }
                  ]
                : [
                    { tenant: '', 'count()': 20 },
                    { tenant: null, 'count()': 7 },
                    { tenant: 'acme', 'count()': 3 },
                    { tenant: 'beta', 'count()': 4 }
                  ]
          });
        }
        if (params.get('sort') === 'new') {
          fresh.push({
            query: params.get('query'),
            sort: params.get('sort'),
            limit: params.get('limit')
          });
          return json([
            {
              shortId: 'CDWR-2',
              level: 'warning',
              title: 'New',
              firstSeen: '2026-11-22T09:30:00Z'
            }
          ]);
        }
        queries.push(params.get('query') ?? '');
        return json([
          { shortId: 'CDWR-1', level: 'error', count: '5', title: 'Boom' }
        ]);
      })
    );

    const read = await readSentry(env);
    if (!read.ok) throw new Error('expected an ok read');
    expect(read.value.day).toEqual({ [SHARED_KEY]: 27, acme: 3, beta: 4 });
    expect(read.value.week).toEqual({
      [SHARED_KEY]: 27,
      acme: 3,
      beta: 4
    });
    expect(read.value.open).toEqual({ [SHARED_KEY]: 5, acme: 1, beta: 0 });
    // Tops follow the open counts: beta has events but none open
    expect(queries.sort()).toEqual([
      'is:unresolved !has:tenant',
      'is:unresolved tenant:acme'
    ]);
    expect(Object.keys(read.value.tops).sort()).toEqual([SHARED_KEY, 'acme']);
    // The new issues follow the same rows, first seen first, 25 at most, error or fatal on production
    const base =
      'is:unresolved firstSeen:-24h environment:production level:[error,fatal]';
    expect(fresh.map((f) => f['query']).sort()).toEqual([
      `${base} !has:tenant`,
      `${base} tenant:acme`
    ]);
    expect(fresh.every((f) => f['sort'] === 'new' && f['limit'] === '25')).toBe(
      true
    );
    expect(Object.keys(read.value.fresh).sort()).toEqual([SHARED_KEY, 'acme']);
    expect(read.value.fresh['acme']).toEqual({
      ok: true,
      value: [
        {
          shortId: 'CDWR-2',
          level: 'warning',
          title: 'New',
          firstSeen: '2026-11-22T09:30:00Z'
        }
      ]
    });
  });

  it('reads the open count of the last 24 hours with is:unresolved', async () => {
    const reads: Array<Record<string, string | null>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const params = new URL(url).searchParams;
        if (url.includes('/events/')) {
          reads.push({
            field: params.getAll('field').join(','),
            dataset: params.get('dataset'),
            statsPeriod: params.get('statsPeriod'),
            query: params.get('query')
          });
          return json({ data: [] });
        }
        return json([]);
      })
    );

    await readSentry(env);
    expect(reads).toHaveLength(3);
    expect(reads).toContainEqual({
      field: 'tenant,count()',
      dataset: 'errors',
      statsPeriod: '24h',
      query: 'is:unresolved'
    });
    expect(reads.filter((r) => r['query'] === null)).toHaveLength(2);
  });

  it('reads a failed new-issues query as a failed reading of that tenant only', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const params = new URL(url).searchParams;
        if (url.includes('/events/')) {
          return json({
            data:
              params.get('query') === 'is:unresolved'
                ? [{ tenant: 'acme', 'count()': 1 }]
                : []
          });
        }
        if (params.get('sort') === 'new') {
          return Promise.resolve(new Response('no', { status: 500 }));
        }
        return json([]);
      })
    );
    const read = await readSentry(env);
    if (!read.ok) throw new Error('expected an ok read');
    expect(read.value.fresh['acme']).toMatchObject({
      ok: false,
      reason: 'Sentry answered 500'
    });
    expect(read.value.tops['acme']?.ok).toBe(true);
  });
});

describe('readSweep', () => {
  const home = () => mkdtempSync(join(tmpdir(), 'sweep-'));
  const finding = {
    key: 'orphan-app:cdwr-cms-pr-12',
    rule: 'orphan-app',
    subject: 'cdwr-cms-pr-12',
    message: 'Preview app cdwr-cms-pr-12 outlived its pull request',
    fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
  };

  it('is null without a queue home or a sweep.json', () => {
    expect(readSweep({})).toBeNull();
    expect(readSweep({ AGENT_QUEUE_HOME: home() })).toBeNull();
  });

  it('reads the findings and unchecked rules of the file the sweep writes', () => {
    const dir = home();
    writeFileSync(
      join(dir, 'sweep.json'),
      JSON.stringify({
        at: '2026-11-15T03:10:00.000Z',
        findings: [finding],
        unchecked: [
          { rule: 'orphan-database', reason: 'no pg-preview access' }
        ],
        new: [finding.key],
        known: [finding.key],
        apps: { 'cdwr-cms-pr-12': 'deployed' }
      })
    );
    expect(readSweep({ AGENT_QUEUE_HOME: dir })).toEqual({
      ok: true,
      value: {
        at: '2026-11-15T03:10:00.000Z',
        findings: [finding],
        unchecked: [{ rule: 'orphan-database', reason: 'no pg-preview access' }]
      }
    });
  });

  it('fails a file that does not parse or has another shape, never quoting it', () => {
    const dir = home();
    writeFileSync(join(dir, 'sweep.json'), '{"at": "secret');
    expect(readSweep({ AGENT_QUEUE_HOME: dir })).toEqual({
      ok: false,
      reason: 'sweep.json could not be read'
    });
    writeFileSync(join(dir, 'sweep.json'), JSON.stringify({ at: 1 }));
    expect(readSweep({ AGENT_QUEUE_HOME: dir })).toEqual({
      ok: false,
      reason: 'sweep.json has an unexpected shape'
    });
  });
});

describe('sendNotice', () => {
  it('runs notify.sh with only what it reads, none of the collector credentials', async () => {
    const home = mkdtempSync(join(tmpdir(), 'notify-'));
    const script = join(home, 'notify.sh');
    writeFileSync(
      script,
      `#!/bin/sh\nenv > "${home}/seen.env"\necho "$@" > "${home}/seen.args"\n`
    );
    chmodSync(script, 0o755);
    const sent = await sendNotice(
      {
        PATH: process.env['PATH'],
        HOME: '/home/x',
        AGENT_QUEUE_HOME: home,
        SLACK_WEBHOOK_URL: 'https://hooks.example/x',
        FLY_API_TOKEN: 'fly-secret',
        PLATFORM_DATABASE_URL: 'postgres://u:pw@db/cms',
        PLATFORM_SENTRY_AUTH_TOKEN: 'sentry-secret',
        AGENT_SUPABASE_SERVICE_KEY: 'sb-secret'
      },
      'Platform: x'
    );
    expect(sent).toBe(true);
    const seen = readFileSync(join(home, 'seen.env'), 'utf8');
    expect(seen).toContain(`AGENT_QUEUE_HOME=${home}`);
    expect(seen).toContain('SLACK_WEBHOOK_URL=');
    expect(seen).not.toMatch(/FLY_API_TOKEN|PLATFORM_|sb-secret|fly-secret/);
    // Strict through the environment, so a notify.sh older than --strict still parses the line
    expect(seen).toContain('AGENT_QUEUE_NOTIFY_STRICT=1');
    expect(readFileSync(join(home, 'seen.args'), 'utf8').trim()).toBe(
      '--level urgent --source platform Platform: x'
    );
  });

  it('picks only the variables notify.sh reads', () => {
    expect(
      notifyEnv({ PATH: '/bin', FLY_API_TOKEN: 't', AGENT_QUEUE_HOME: '/q' })
    ).toEqual({ PATH: '/bin', AGENT_QUEUE_HOME: '/q' });
  });
});

describe('readFly', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    flyMock.status.mockReset().mockResolvedValue({
      machines: [
        {
          id: 'm1',
          state: 'started',
          region: 'arn',
          checks: [{ name: 'servicecheck-00-http-3000', status: 'passing' }]
        }
      ]
    });
    flyMock.certs.list
      .mockReset()
      .mockResolvedValue([
        { hostname: 'acme.example', clientStatus: 'Ready', extra: 'dropped' }
      ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the machines and certificates of the production apps and sends no request to any app', async () => {
    const read = await readFly(
      ok(['cdwr-cms', 'cdwr-cms-pr-12', 'other-app', 'cdwr-headless-acme'])
    );
    if (!read.ok) throw new Error('expected an ok read');
    expect(read.value.map((a) => a.name)).toEqual([
      'cdwr-cms',
      'cdwr-headless-acme'
    ]);
    expect(read.value[0]).toEqual({
      name: 'cdwr-cms',
      machines: {
        ok: true,
        value: [
          {
            id: 'm1',
            state: 'started',
            region: 'arn',
            checks: [{ name: 'servicecheck-00-http-3000', status: 'passing' }]
          }
        ]
      },
      certs: {
        ok: true,
        value: [{ hostname: 'acme.example', clientStatus: 'Ready' }]
      }
    });
    expect(read.value[0]).not.toHaveProperty('health');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails when the names were not read, and a missing app reads as a failed machine reading', async () => {
    expect(await readFly(failed('fly down'))).toEqual({
      ok: false,
      reason: 'fly down'
    });
    flyMock.status.mockResolvedValue(null);
    const read = await readFly(ok(['cdwr-cms']));
    if (!read.ok) throw new Error('expected an ok read');
    expect(read.value[0]?.machines).toEqual({
      ok: false,
      reason: 'cdwr-cms was not found'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('probeApps', () => {
  const fetchMock = vi.fn();
  const root = () => mkdtempSync(join(tmpdir(), 'probe-'));

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('makes no request for no apps', async () => {
    expect(await probeApps(root(), [])).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends one GET to each app on its fly.dev host and stamps the time', async () => {
    const dir = root();
    mkdirSync(join(dir, 'apps', 'cms'), { recursive: true });
    writeFileSync(
      join(dir, 'apps', 'cms', 'fly.toml'),
      [
        'app = "cdwr-cms"',
        '[http_service]',
        '[[http_service.checks]]',
        'method = "GET"',
        'path = "/healthz"'
      ].join('\n')
    );
    const before = Date.now();
    const probes = await probeApps(dir, ['cdwr-cms-acme', 'cdwr-umami']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map((c) => String(c[0])).sort();
    expect(urls).toEqual([
      'https://cdwr-cms-acme.fly.dev/healthz',
      'https://cdwr-umami.fly.dev/api/health'
    ]);
    expect(Object.keys(probes).sort()).toEqual(['cdwr-cms-acme', 'cdwr-umami']);
    for (const probe of Object.values(probes)) {
      expect(probe).toMatchObject({ ok: true, status: 200 });
      expect(Date.parse(probe.at)).toBeGreaterThanOrEqual(before);
    }
  });

  it('records a failed request as a result, with its error', async () => {
    fetchMock.mockRejectedValue(new Error('connect refused'));
    const probes = await probeApps(root(), ['cdwr-cms']);
    expect(probes['cdwr-cms']).toMatchObject({
      ok: false,
      status: null,
      error: 'connect refused'
    });
  });
});

describe('the platform health file', () => {
  const home = () => mkdtempSync(join(tmpdir(), 'health-'));
  const state = {
    day: '2026-12-01',
    probes: {
      'cdwr-cms': {
        ok: false,
        status: 502,
        ms: 30,
        at: '2026-12-01T02:45:00.000Z'
      }
    },
    replacing: { 'cdwr-cms': { m1: '2026-12-01T02:45:00.000Z' } }
  };

  it('is null without a queue home', () => {
    expect(readPlatformHealth({})).toBeNull();
  });

  it('starts afresh for a missing or malformed file', () => {
    const dir = home();
    expect(readPlatformHealth({ AGENT_QUEUE_HOME: dir })).toEqual(
      emptyHealth()
    );
    writeFileSync(join(dir, 'platform-health.json'), '{"day": "secret');
    expect(readPlatformHealth({ AGENT_QUEUE_HOME: dir })).toEqual(
      emptyHealth()
    );
    writeFileSync(
      join(dir, 'platform-health.json'),
      JSON.stringify({ day: 1 })
    );
    expect(readPlatformHealth({ AGENT_QUEUE_HOME: dir })).toEqual(
      emptyHealth()
    );
  });

  it('reads back what it wrote, leaving no partial file', () => {
    const dir = home();
    writePlatformHealth({ AGENT_QUEUE_HOME: dir }, state);
    expect(readPlatformHealth({ AGENT_QUEUE_HOME: dir })).toEqual(state);
    expect(() =>
      readFileSync(join(dir, 'platform-health.json.partial'))
    ).toThrow();
  });

  it('writes nothing without a queue home', () => {
    expect(() => writePlatformHealth({}, state)).not.toThrow();
  });
});

describe('readDeploy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stub = () => {
    const auth: Array<string | null> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        auth.push(new Headers(init.headers).get('Authorization'));
        return url.includes('/jobs')
          ? json({ jobs: [{ name: 'deploy', conclusion: 'success' }] })
          : json({
              workflow_runs: [
                {
                  id: 7,
                  head_sha: 'a'.repeat(40),
                  html_url: 'https://github.test/run/7',
                  updated_at: '2026-11-24T10:00:00Z'
                }
              ]
            });
      })
    );
    return auth;
  };

  it('signs both reads with the token run.sh minted', async () => {
    const auth = stub();
    const read = await readDeploy({ PLATFORM_GITHUB_TOKEN: 'ghs_read' });
    expect(read.ok).toBe(true);
    expect(auth).toEqual(['Bearer ghs_read', 'Bearer ghs_read']);
  });

  it.each([{}, { PLATFORM_GITHUB_TOKEN: '' }])(
    'reads anonymously without a token (%o)',
    async (env) => {
      const auth = stub();
      const read = await readDeploy(env);
      expect(read.ok).toBe(true);
      expect(auth).toEqual([null, null]);
    }
  );
});
