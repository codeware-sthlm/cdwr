import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

import { emptyHealth, failed, ok, stockholmDay } from './platform.logic';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const collect = vi.hoisted(() => ({
  probeApps: vi.fn(),
  productionApps: (names: string[]) =>
    names.filter((name) => name.startsWith('cdwr-')),
  readPlatformHealth: vi.fn(),
  writePlatformHealth: vi.fn(),
  readDatabase: vi.fn(),
  readShowcase: vi.fn(),
  readMail: vi.fn(),
  readFly: vi.fn(),
  readFlyNames: vi.fn(),
  readSwitches: vi.fn(),
  readSentry: vi.fn(),
  readLastingIssues: vi.fn(),
  writeSentryLasting: vi.fn(),
  readVisitors: vi.fn(),
  readDeploy: vi.fn(),
  readDeployResults: vi.fn(),
  readReleases: vi.fn(),
  readBackup: vi.fn(),
  readSweep: vi.fn(),
  readDbPeak: vi.fn(),
  writeDbPeak: vi.fn(),
  readPlatformAlerts: vi.fn(),
  writePlatformAlerts: vi.fn(),
  sendNotice: vi.fn()
}));

vi.mock('./platform.collect', () => ({
  DATABASE_URL_ENV: 'PLATFORM_DATABASE_URL',
  ...collect
}));

const KEY = 'sb_secret_abc';
const URL = 'https://x.supabase.co';
const DB_URL = 'postgres://user:pw@db.internal:5432/cms';
const env = {
  AGENT_SUPABASE_URL: URL,
  AGENT_SUPABASE_SERVICE_KEY: KEY,
  PLATFORM_DATABASE_URL: DB_URL
};

const database = ok({
  tenants: [
    {
      slug: 'acme',
      name: 'Acme',
      deployment: 'acme',
      status: 'active',
      statsWebsiteId: null,
      domains: []
    }
  ],
  db: {
    sizeBytes: 1,
    sessions: 1,
    poolerSessions: 1,
    seesAllSessions: true,
    connections: 30,
    maxConnections: 60,
    reservedConnections: 3,
    sessionsOpened: 1040,
    byApplication: { Supavisor: 1, postgres: 29 }
  }
});

const lastPeak = {
  day: '2000-01-01',
  connections: 55,
  at: '2000-01-01T10:00:00.000Z',
  counted: true,
  sessionsOpened: 900
};

const withHome = { ...env, AGENT_QUEUE_HOME: '/queue' };
const DOWN_KEY = '_shared:down:cdwr-cms';
const CRITICAL_SINCE = '2026-01-01T02:40:00.000Z';
const DOWN_TEXT = `Platform: cdwr-cms is down · Machine m fails its check servicecheck-00-http-3000 since ${CRITICAL_SINCE}`;

// What Fly reports of an app: a started machine whose check is critical
const downApp = (...names: string[]) =>
  ok(
    (names.length > 0 ? names : ['cdwr-cms']).map((name) => ({
      name,
      machines: ok([
        {
          id: 'm',
          state: 'started',
          region: 'arn',
          checks: [{ name: 'servicecheck-00-http-3000', status: 'critical' }]
        }
      ]),
      certs: ok([])
    }))
  );

// A state in which today's nightly round already went out and no request failed
const doneToday = () => ({
  ...emptyHealth(),
  day: stockholmDay(Date.now())
});

const failedProbe = {
  ok: false,
  status: 502,
  ms: 30,
  at: '2026-12-01T03:45:00.000Z'
};

const deployed = ok({
  runId: 7,
  sha: 'd'.repeat(40),
  conclusion: 'success',
  url: 'https://github.com/codeware-sthlm/cdwr/actions/runs/7',
  at: '2026-11-15T09:00:00Z'
});

const lasting = { at: '2026-12-13T10:00:00.000Z', issues: {} };

describe('agent platform-record', () => {
  let ui: ReturnType<typeof fakeUi>;
  const fetchMock = vi.fn<typeof fetch>();
  // The read of the stored rows answers `stored`; every write goes to `write`
  let stored: unknown[] = [];
  // The runs deploy_app_results holds, which another read of its own answers
  let storedResults: unknown[] = [];
  const answer = (write: (init?: RequestInit) => Response) =>
    fetchMock.mockImplementation(async (url, init) =>
      init?.method === 'GET'
        ? Response.json(
            String(url).includes('/deploy_app_results') ? storedResults : stored
          )
        : write(init)
    );
  // The calls that write, in order; the read of the stored rows is not one
  const sent = () => fetchMock.mock.calls.filter((c) => c[1]?.method !== 'GET');

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    stored = [];
    storedResults = [];
    answer(() => new Response(null, { status: 201 }));
    collect.readDatabase.mockReset().mockResolvedValue(database);
    collect.readShowcase.mockReset().mockResolvedValue(ok([]));
    collect.readMail
      .mockReset()
      .mockResolvedValue(ok({ apps: [], senders: [] }));
    collect.readFly.mockReset().mockResolvedValue(ok([]));
    collect.readFlyNames.mockReset().mockResolvedValue(ok([]));
    collect.readSwitches.mockReset().mockResolvedValue(ok([]));
    collect.readSentry
      .mockReset()
      .mockResolvedValue(
        ok({ org: 'cdwr', day: {}, week: {}, open: {}, tops: {}, fresh: {} })
      );
    collect.readLastingIssues.mockReset().mockResolvedValue(ok(lasting));
    collect.writeSentryLasting.mockReset();
    collect.readVisitors.mockReset().mockResolvedValue({});
    collect.readDeploy.mockReset().mockResolvedValue(deployed);
    collect.readDeployResults.mockReset().mockResolvedValue(ok([]));
    collect.readReleases
      .mockReset()
      .mockResolvedValue({ fetchError: null, projects: {} });
    collect.readBackup.mockReset().mockReturnValue(null);
    collect.readSweep.mockReset().mockReturnValue(null);
    collect.readDbPeak.mockReset().mockReturnValue(lastPeak);
    collect.writeDbPeak.mockReset();
    collect.probeApps.mockReset().mockResolvedValue({});
    collect.readPlatformHealth.mockReset().mockReturnValue(doneToday());
    collect.writePlatformHealth.mockReset();
    collect.readPlatformAlerts.mockReset().mockReturnValue({});
    collect.writePlatformAlerts.mockReset();
    collect.sendNotice.mockReset().mockResolvedValue(true);
    ui = fakeUi([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function record(argv: string[], vars: Record<string, string>) {
    const command = (await import('./platform-record')).default;
    const exit = await runCommand({
      name: 'agent platform-record',
      command,
      argv,
      root: '/ws/codeware',
      env: vars,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: () => undefined
    });
    return { exit };
  }

  it('does nothing, saying which variables are missing, when they are not set', async () => {
    const { exit } = await record(['--yes'], {
      AGENT_SUPABASE_URL: URL,
      AGENT_SUPABASE_SERVICE_KEY: KEY
    });
    expect(exit).toBe(EXIT.ok);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(collect.readDatabase).not.toHaveBeenCalled();
    expect(JSON.stringify(ui.printed)).toContain('PLATFORM_DATABASE_URL');
    expect(JSON.stringify(ui.printed)).not.toContain(KEY);
  });

  it('does nothing with no environment at all', async () => {
    const { exit } = await record(['--yes'], {});
    expect(exit).toBe(EXIT.ok);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('dry run reads, shows the rows and sends nothing', async () => {
    const { exit } = await record(['--dry-run'], env);
    expect(exit).toBe(EXIT.ok);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(ui.printed)).toContain('acme');
    expect(collect.writeDbPeak).not.toHaveBeenCalled();
  });

  it('reads the Fly names once and hands them to the app read', async () => {
    const names = ok(['cdwr-cms']);
    collect.readFlyNames.mockResolvedValue(names);
    await record(['--dry-run'], env);
    expect(collect.readFlyNames).toHaveBeenCalledTimes(1);
    expect(collect.readFly).toHaveBeenCalledWith(names);
  });

  describe('the nightly request', () => {
    const cms = (machines = [{ id: 'm', state: 'started', region: 'arn' }]) =>
      ok([{ name: 'cdwr-cms', machines: ok(machines), certs: ok([]) }]);

    const sharedApps = () => {
      const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
        key: string;
        apps: {
          app: string;
          health: {
            ok: boolean;
            status: number | null;
            probe: { ok: boolean; status: number | null } | null;
          };
        }[];
      }[];
      return rows.find((r) => r.key === '_shared')?.apps ?? [];
    };

    beforeEach(() => {
      collect.readFlyNames.mockResolvedValue(ok(['cdwr-cms']));
      collect.readFly.mockResolvedValue(cms());
    });

    it('sends no request when none is due', async () => {
      await record(['--yes', '--json'], withHome);
      expect(collect.probeApps).toHaveBeenCalledWith('/ws/codeware', []);
    });

    it('sends no request without a queue home, where no state is kept', async () => {
      collect.readPlatformHealth.mockReturnValue(null);
      await record(['--yes', '--json'], env);
      expect(collect.probeApps).toHaveBeenCalledWith('/ws/codeware', []);
      expect(collect.writePlatformHealth).not.toHaveBeenCalled();
    });

    it('asks the app whose last request failed, and records it down when it fails again', async () => {
      collect.readPlatformHealth.mockReturnValue({
        ...doneToday(),
        probes: { 'cdwr-cms': failedProbe }
      });
      collect.probeApps.mockResolvedValue({
        'cdwr-cms': { ...failedProbe, at: '2026-12-01T04:00:00.000Z' }
      });
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).toBe(EXIT.ok);
      expect(collect.probeApps).toHaveBeenCalledWith('/ws/codeware', [
        'cdwr-cms'
      ]);
      expect(sharedApps()[0]?.health).toMatchObject({
        ok: false,
        status: 502,
        probe: { ok: false, status: 502 }
      });
    });

    it('sends the down notice for an app whose request failed, on its second tick', async () => {
      collect.readPlatformHealth.mockReturnValue({
        ...doneToday(),
        probes: { 'cdwr-cms': failedProbe }
      });
      collect.probeApps.mockResolvedValue({
        'cdwr-cms': { ...failedProbe, at: '2026-12-01T04:00:00.000Z' }
      });
      collect.readPlatformAlerts.mockReturnValue({
        [DOWN_KEY]: { at: '2026-01-01', sent: false }
      });
      await record(['--yes', '--json'], withHome);
      expect(collect.sendNotice).toHaveBeenCalledTimes(1);
      expect(collect.sendNotice).toHaveBeenCalledWith(
        withHome,
        expect.stringContaining('Platform: cdwr-cms is down')
      );
    });

    it('keeps the state once the rows are sent', async () => {
      collect.probeApps.mockResolvedValue({});
      await record(['--yes', '--json'], withHome);
      expect(collect.writePlatformHealth).toHaveBeenCalledTimes(1);
      expect(collect.writePlatformHealth).toHaveBeenCalledWith(
        withHome,
        expect.objectContaining({ day: doneToday().day })
      );
    });

    it('keeps no state on a dry run', async () => {
      await record(['--dry-run'], withHome);
      expect(collect.writePlatformHealth).not.toHaveBeenCalled();
    });

    it('keeps the state when the upsert fails, so an outage does not repeat the round', async () => {
      answer(() => new Response('no', { status: 500 }));
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).not.toBe(EXIT.ok);
      expect(collect.writePlatformHealth).toHaveBeenCalledTimes(1);
    });

    it('keeps no state when the apps were not read', async () => {
      collect.readFly.mockResolvedValue(failed('fly offline'));
      await record(['--yes', '--json'], withHome);
      expect(collect.writePlatformHealth).not.toHaveBeenCalled();
    });
  });

  describe('lasting Sentry issues', () => {
    it('writes a successful read to the queue home', async () => {
      await record(['--yes', '--json'], withHome);
      expect(collect.writeSentryLasting).toHaveBeenCalledWith(
        withHome,
        lasting
      );
    });

    it('writes nothing on a dry run', async () => {
      await record(['--dry-run'], withHome);
      expect(collect.writeSentryLasting).not.toHaveBeenCalled();
    });

    it('writes nothing when the read failed', async () => {
      collect.readLastingIssues.mockResolvedValue(
        failed('Sentry answered 500')
      );
      await record(['--yes', '--json'], withHome);
      expect(collect.writeSentryLasting).not.toHaveBeenCalled();
      expect(ui.printed.warn).toContain(
        'sentry-lasting.json not written: Sentry answered 500'
      );
    });

    it('does not warn when Sentry is not configured', async () => {
      collect.readLastingIssues.mockResolvedValue(failed('not configured'));
      await record(['--yes', '--json'], withHome);
      expect(collect.writeSentryLasting).not.toHaveBeenCalled();
      expect(
        ui.printed.warn.some((w) => w.includes('sentry-lasting.json'))
      ).toBe(false);
    });

    it('makes no read without a queue home', async () => {
      await record(['--yes', '--json'], env);
      expect(collect.readLastingIssues).not.toHaveBeenCalled();
      expect(collect.writeSentryLasting).not.toHaveBeenCalled();
    });
  });

  describe('deploy_app_results', () => {
    const RESULTS = `${URL}/rest/v1/deploy_app_results`;
    const row = {
      run_id: 7,
      run_attempt: 1,
      name: 'cms (acme)',
      app: 'cdwr-cms-acme',
      tenant: 'acme',
      project: 'cms',
      outcome: 'deployed',
      failure_class: null,
      error_line: null,
      still_serving: null,
      checked_at: '2026-12-26T10:00:00.000Z'
    };
    const resultsWrites = () =>
      sent().filter((c) => String(c[0]).startsWith(RESULTS));

    it('asks the reading about the runs already stored', async () => {
      storedResults = [{ run_id: 7, run_attempt: 1 }];
      await record(['--yes', '--json'], env);
      const get = fetchMock.mock.calls.find(
        (c) => c[1]?.method === 'GET' && String(c[0]).startsWith(RESULTS)
      );
      expect(String(get?.[0])).toContain('select=run_id,run_attempt');
      const isStored = collect.readDeployResults.mock.calls[0]?.[2] as (
        runId: number,
        attempt: number
      ) => boolean;
      expect(isStored(7, 1)).toBe(true);
      expect(isStored(7, 2)).toBe(false);
      expect(isStored(8, 1)).toBe(false);
    });

    it('reads no deploy results on a dry run, which reads nothing from Supabase', async () => {
      collect.readDeployResults.mockResolvedValue(ok([row]));
      await record(['--dry-run'], env);
      expect(collect.readDeployResults).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('upserts the rows after the tenant rows, merging on the primary key', async () => {
      collect.readDeployResults.mockResolvedValue(ok([row]));
      const { exit } = await record(['--yes', '--json'], env);
      expect(exit).toBe(EXIT.ok);
      expect(sent().map((c) => c[1]?.method)).toEqual([
        'POST',
        'DELETE',
        'POST'
      ]);
      expect(String(sent()[2]?.[0])).toBe(
        `${RESULTS}?on_conflict=run_id,run_attempt,name`
      );
      const [url, init] = resultsWrites()[0] ?? [];
      expect(String(url)).toBe(
        `${RESULTS}?on_conflict=run_id,run_attempt,name`
      );
      expect(init?.headers).toMatchObject({
        Prefer: 'resolution=merge-duplicates,return=minimal'
      });
      expect(JSON.parse(String(init?.body))).toEqual([row]);
    });

    it('sends nothing for it when there are no rows', async () => {
      await record(['--yes', '--json'], env);
      expect(resultsWrites()).toEqual([]);
    });

    it('warns and goes on when the table is not there, the notices still sent', async () => {
      collect.readDeployResults.mockResolvedValue(ok([row]));
      answer((init) =>
        init?.method === 'POST' &&
        init.body &&
        String(init.body).includes('"run_id"')
          ? Response.json({ code: 'PGRST205' }, { status: 404 })
          : new Response(null, { status: 201 })
      );
      const { exit } = await record(['--yes', '--json'], env);
      expect(exit).toBe(EXIT.ok);
      expect(
        ui.printed.warn.some(
          (w) =>
            w.includes('deploy_app_results not written') && w.includes('404')
        )
      ).toBe(true);
      expect(sent().map((c) => c[1]?.method)).toEqual([
        'POST',
        'DELETE',
        'POST'
      ]);
    });

    it('warns and goes on when the write cannot be made at all', async () => {
      collect.readDeployResults.mockResolvedValue(ok([row]));
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method === 'GET') return Response.json([]);
        if (String(url).startsWith(RESULTS)) throw new Error('socket hang up');
        return new Response(null, { status: 201 });
      });
      const { exit } = await record(['--yes', '--json'], env);
      expect(exit).toBe(EXIT.ok);
      expect(
        ui.printed.warn.some((w) =>
          w.includes('deploy_app_results not written')
        )
      ).toBe(true);
    });

    it('reads no deploy results when the table cannot be read', async () => {
      fetchMock.mockImplementation(async (url, init) =>
        init?.method === 'GET' && String(url).startsWith(RESULTS)
          ? Response.json({ code: 'PGRST205' }, { status: 404 })
          : init?.method === 'GET'
            ? Response.json([])
            : new Response(null, { status: 201 })
      );
      const { exit } = await record(['--yes', '--json'], env);
      expect(exit).toBe(EXIT.ok);
      expect(collect.readDeployResults).not.toHaveBeenCalled();
      expect(
        ui.printed.warn.some((w) => w.includes('deploy results skipped'))
      ).toBe(true);
    });

    it('warns when the reading fails and sends the rest', async () => {
      collect.readDeployResults.mockResolvedValue(failed('no GitHub token'));
      const { exit } = await record(['--yes', '--json'], env);
      expect(exit).toBe(EXIT.ok);
      expect(
        ui.printed.warn.some((w) => w.includes('deploy results not read'))
      ).toBe(true);
      expect(resultsWrites()).toEqual([]);
    });
  });

  it('records the connections against the usable limit, and keeps the peak once sent', async () => {
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      db: Record<string, unknown>;
    }[];
    const shared = rows.find((r) => r.key === '_shared');
    // The last peak is from another day, so this tick's sample starts the new one
    expect(shared?.db).toMatchObject({
      connections: 30,
      limit: 57,
      peak: { connections: 30 },
      opened: 140,
      byApplication: { Supavisor: 1, postgres: 29 }
    });
    expect(collect.writeDbPeak).toHaveBeenCalledWith(
      env,
      expect.objectContaining({ connections: 30, sessionsOpened: 1040 })
    );
  });

  const upserted = () =>
    JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      changed_at?: {
        status: string;
        value: string;
        problems: Record<string, string>;
      };
    }[];

  it('writes changed_at on every row', async () => {
    await record(['--yes', '--json'], env);
    const rows = upserted();
    expect(rows.map((r) => r.key).sort()).toEqual(['_shared', 'acme']);
    for (const r of rows) {
      expect(Date.parse(r.changed_at?.status ?? '')).not.toBeNaN();
    }
    const read = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes('/tenant_state?')
    );
    expect(read?.[1]?.method).toBe('GET');
    expect(String(read?.[0])).toContain('tenant_state?select=key,changed_at');
  });

  it('carries a time forward from the stored row', async () => {
    stored = [
      {
        key: 'acme',
        changed_at: {
          status: '2026-01-01T00:00:00.000Z',
          value: 'off',
          problems: {}
        }
      }
    ];
    await record(['--yes', '--json'], env);
    // No switch on in this fixture, so acme is `off` as the stored row says
    expect(upserted().find((r) => r.key === 'acme')?.changed_at?.status).toBe(
      '2026-01-01T00:00:00.000Z'
    );
  });

  it('keeps the times of a row whose source failed', async () => {
    stored = [
      {
        key: 'acme',
        changed_at: {
          status: '2026-01-01T00:00:00.000Z',
          value: 'down',
          problems: { 'acme:down:cdwr-cms-acme': '2026-01-01T00:00:00.000Z' }
        }
      }
    ];
    collect.readFly.mockResolvedValue(failed('fly offline'));
    await record(['--yes', '--json'], env);
    expect(upserted().find((r) => r.key === 'acme')?.changed_at).toEqual({
      status: '2026-01-01T00:00:00.000Z',
      value: 'down',
      problems: { 'acme:down:cdwr-cms-acme': '2026-01-01T00:00:00.000Z' }
    });
  });

  it('warns and stamps the run when the stored rows cannot be read, never failing the run', async () => {
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === 'GET'
        ? new Response('no', { status: 500 })
        : new Response(null, { status: 201 })
    );
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(
      ui.printed.warn.filter((w) => w.includes('changed_at not carried'))
    ).toHaveLength(1);
    expect(upserted().every((r) => r.changed_at !== undefined)).toBe(true);
  });

  it('retries once without changed_at when the column is missing, and warns', async () => {
    let first = true;
    answer(() => {
      if (!first) return new Response(null, { status: 201 });
      first = false;
      return Response.json(
        {
          code: 'PGRST204',
          message: "Could not find the 'changed_at' column of 'tenant_state'"
        },
        { status: 400 }
      );
    });
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual(['POST', 'POST', 'DELETE']);
    const [, retry] = sent()[1] ?? [];
    expect(String(retry?.body)).not.toContain('changed_at');
    expect(String(sent()[0]?.[1]?.body)).toContain('changed_at');
    expect(
      ui.printed.warn.some((w) => w.includes('no changed_at column'))
    ).toBe(true);
  });

  it('retries without showcase when the column is missing, and warns', async () => {
    let first = true;
    answer(() => {
      if (!first) return new Response(null, { status: 201 });
      first = false;
      return Response.json(
        {
          code: 'PGRST204',
          message: "Could not find the 'showcase' column of 'tenant_state'"
        },
        { status: 400 }
      );
    });
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual(['POST', 'POST', 'DELETE']);
    expect(String(sent()[0]?.[1]?.body)).toContain('"showcase"');
    const retry = String(sent()[1]?.[1]?.body);
    expect(retry).not.toContain('"showcase"');
    expect(retry).toContain('changed_at');
    expect(ui.printed.warn.some((w) => w.includes('no showcase column'))).toBe(
      true
    );
  });

  it('still sends the other fields when both columns are missing', async () => {
    answer((init) => {
      const body = String(init?.body);
      if (body.includes('"showcase"'))
        return Response.json(
          { message: "no 'showcase' column" },
          { status: 400 }
        );
      if (body.includes('changed_at'))
        return Response.json(
          { message: "no 'changed_at' column" },
          { status: 400 }
        );
      return new Response(null, { status: 201 });
    });
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual([
      'POST',
      'POST',
      'POST',
      'DELETE'
    ]);
    const last = String(sent()[2]?.[1]?.body);
    expect(last).not.toContain('showcase');
    expect(last).not.toContain('changed_at');
    expect(last).toContain('"key":"acme"');
    expect(
      ui.printed.warn.filter((w) => w.includes('sent without it'))
    ).toHaveLength(2);
  });

  it('writes the showcase read of a showcase tenant on its row', async () => {
    collect.readShowcase.mockResolvedValue(
      ok([{ slug: 'acme', resetAt: '2026-11-15T01:30:00.000Z', outcome: 'ok' }])
    );
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      showcase: unknown;
    }[];
    expect(rows.find((x) => x.key === 'acme')?.showcase).toEqual({
      resetAt: '2026-11-15T01:30:00.000Z',
      outcome: 'ok'
    });
    expect(rows.find((x) => x.key === '_shared')?.showcase).toEqual({});
  });

  it('sends the showcase column when the showcase read worked', async () => {
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as object[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveProperty('showcase');
  });

  it('sends no showcase column when the showcase read failed, so the rows keep what they hold', async () => {
    collect.readShowcase.mockResolvedValue(failed('permission denied'));
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as object[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).not.toHaveProperty('showcase');
      expect(row).toHaveProperty('changed_at');
    }
  });

  it('sends the mail column when the mail read worked', async () => {
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as object[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveProperty('mail');
  });

  it('sends no mail column when the mail read failed, so the rows keep what they hold', async () => {
    collect.readMail.mockResolvedValue(failed('permission denied'));
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as object[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).not.toHaveProperty('mail');
      expect(row).toHaveProperty('showcase');
    }
  });

  it('retries without mail when the column is missing, and warns', async () => {
    answer((init) =>
      String(init?.body).includes('"mail"')
        ? Response.json(
            {
              code: 'PGRST204',
              message: "Could not find the 'mail' column of 'tenant_state'"
            },
            { status: 400 }
          )
        : new Response(null, { status: 201 })
    );
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual(['POST', 'POST', 'DELETE']);
    const retry = String(sent()[1]?.[1]?.body);
    expect(retry).not.toContain('"mail"');
    expect(retry).toContain('"showcase"');
    expect(ui.printed.warn.some((w) => w.includes('no mail column'))).toBe(
      true
    );
  });

  it('fails when the retry is refused too', async () => {
    answer(() =>
      Response.json({ message: "no 'changed_at' column" }, { status: 400 })
    );
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.failed);
    expect(sent()).toHaveLength(2);
  });

  it('does not take an unquoted name in a refusal for a missing column', async () => {
    answer(() =>
      Response.json({ message: 'invalid email in mail' }, { status: 400 })
    );
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.failed);
    expect(sent()).toHaveLength(1);
  });

  it('does not retry for another refusal', async () => {
    answer(() => new Response('no', { status: 400 }));
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.failed);
    expect(sent()).toHaveLength(1);
  });

  it('records a failed tenants read on the shared row only', async () => {
    collect.readDatabase.mockResolvedValue(failed('psql failed'));
    stored = [
      {
        key: 'acme',
        changed_at: { status: '2026-01-01T00:00:00.000Z', problems: {} }
      }
    ];
    await record(['--yes', '--json'], env);
    expect(upserted().map((r) => r.key)).toEqual(['_shared']);
  });

  it('reads nothing on a dry run', async () => {
    await record(['--dry-run'], env);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the last peak when the database was not read', async () => {
    collect.readDatabase.mockResolvedValue(failed('psql failed'));
    await record(['--yes', '--json'], env);
    expect(collect.writeDbPeak).not.toHaveBeenCalled();
  });

  it('records no count or peak while the role sees only its own sessions, and says so', async () => {
    const read = database.ok ? database.value : null;
    if (!read) throw new Error('fixture');
    collect.readDatabase.mockResolvedValue(
      ok({ ...read, db: { ...read.db, seesAllSessions: false } })
    );
    await record(['--yes', '--json'], env);
    // The sessions opened are still counted, the peak is not
    expect(collect.writeDbPeak).toHaveBeenCalledWith(
      env,
      expect.objectContaining({ connections: null, sessionsOpened: 1040 })
    );
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      db: Record<string, unknown>;
      errors: Record<string, string>;
    }[];
    const shared = rows.find((r) => r.key === '_shared');
    expect(shared?.db).toMatchObject({
      sessions: 1,
      connections: null,
      peak: null,
      opened: 140,
      byApplication: {}
    });
    expect(shared?.errors['db']).toContain('pg_read_all_stats');
  });

  it('upserts the tenant rows and the shared row, then deletes the vanished', async () => {
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual(['POST', 'DELETE']);
    const [url, init] = sent()[0] ?? [];
    expect(url).toBe(`${URL}/rest/v1/tenant_state?on_conflict=key`);
    expect(init?.headers).toMatchObject({
      apikey: KEY,
      Prefer: 'resolution=merge-duplicates,return=minimal'
    });
    expect(init?.headers).not.toHaveProperty('Authorization');
    const rows = JSON.parse(String(init?.body)) as { key: string }[];
    expect(rows.map((r) => r.key)).toEqual(['acme', '_shared']);
    const [delUrl] = sent()[1] ?? [];
    expect(decodeURIComponent(String(delUrl))).toBe(
      `${URL}/rest/v1/tenant_state?key=not.in.("acme","_shared")`
    );
    expect(JSON.stringify([ui.printed, init?.body])).not.toContain(DB_URL);
  });

  it('records a failed tenants read and deletes nothing', async () => {
    collect.readDatabase.mockResolvedValue(failed('psql failed'));
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(sent().map((c) => c[1]?.method)).toEqual(['POST']);
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      errors: Record<string, string>;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: '_shared',
      errors: { tenants: 'psql failed', db: 'psql failed' }
    });
  });

  it('asks for the releases of the commits the machines run, and records the signals', async () => {
    const stale = 'a'.repeat(40);
    collect.readFly.mockResolvedValue(
      ok([
        {
          name: 'cdwr-cms',
          machines: ok([
            {
              id: 'm',
              state: 'started',
              region: 'arn',
              config: { env: { GIT_SHA: stale } }
            }
          ]),
          certs: ok([])
        }
      ])
    );
    collect.readReleases.mockResolvedValue({
      fetchError: null,
      projects: {
        cms: ok({
          latest: 'cms-1.1.0',
          machines: { [stale]: ok({ version: 'cms-1.0.0', current: false }) }
        })
      }
    });
    collect.readSentry.mockResolvedValue(failed('not configured'));
    const { exit } = await record(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(collect.readReleases).toHaveBeenCalledWith('/ws/codeware', {
      cms: [stale]
    });
    const rows = JSON.parse(String(sent()[0]?.[1]?.body)) as {
      key: string;
      apps: { behind: boolean | null }[];
      deploy: { sha?: string };
      errors: Record<string, string>;
    }[];
    const shared = rows.find((r) => r.key === '_shared');
    expect(shared?.apps[0]?.behind).toBe(true);
    expect(shared?.deploy.sha).toBe('d'.repeat(40));
    expect(rows.every((r) => r.errors['sentry'] === 'not configured')).toBe(
      true
    );
  });

  it('asks for no commits when fly was not read', async () => {
    collect.readFly.mockResolvedValue(failed('fly down'));
    await record(['--yes', '--json'], env);
    expect(collect.readReleases).toHaveBeenCalledWith('/ws/codeware', {});
  });

  describe('urgent notices', () => {
    beforeEach(() => {
      collect.readFly.mockResolvedValue(downApp());
      // The machine was critical on the tick before too, so it reads down
      collect.readPlatformHealth.mockReturnValue({
        ...doneToday(),
        critical: {
          'cdwr-cms': { m: CRITICAL_SINCE },
          'cdwr-cms-two': { m: CRITICAL_SINCE }
        }
      });
    });

    const pendingDown = { [DOWN_KEY]: { at: '2026-01-01', sent: false } };
    const toldDown = { [DOWN_KEY]: { at: '2026-01-01', sent: true } };

    it('reads a machine critical for the first time as up, remembering it', async () => {
      collect.readPlatformHealth.mockReturnValue(doneToday());
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).toBe(EXIT.ok);
      expect(collect.writePlatformAlerts).not.toHaveBeenCalledWith(
        withHome,
        expect.objectContaining({ [DOWN_KEY]: expect.anything() })
      );
      expect(collect.writePlatformHealth).toHaveBeenCalledWith(
        withHome,
        expect.objectContaining({
          critical: { 'cdwr-cms': { m: expect.any(String) } }
        })
      );
    });

    it('waits a tick before a down notice, remembering the key as unsent', async () => {
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).toBe(EXIT.ok);
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).toHaveBeenCalledWith(withHome, {
        [DOWN_KEY]: { at: expect.any(String), sent: false }
      });
    });

    it('sends one urgent notice on the second tick, then remembers the key as sent', async () => {
      collect.readPlatformAlerts.mockReturnValue(pendingDown);
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).toBe(EXIT.ok);
      expect(collect.sendNotice).toHaveBeenCalledTimes(1);
      expect(collect.sendNotice).toHaveBeenCalledWith(withHome, DOWN_TEXT);
      expect(collect.writePlatformAlerts).toHaveBeenLastCalledWith(withHome, {
        [DOWN_KEY]: { at: '2026-01-01', sent: true }
      });
    });

    it('sends nothing for a key already told', async () => {
      collect.readPlatformAlerts.mockReturnValue(toldDown);
      await record(['--yes', '--json'], withHome);
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).toHaveBeenCalledWith(
        withHome,
        toldDown
      );
    });

    it('seeds the first run without sending', async () => {
      collect.readPlatformAlerts.mockReturnValue(null);
      await record(['--yes', '--json'], withHome);
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).toHaveBeenCalledWith(withHome, {
        [DOWN_KEY]: { at: expect.any(String), sent: true }
      });
    });

    it('keeps the key unsent when the notice did not go, so the next tick tries again', async () => {
      collect.readPlatformAlerts.mockReturnValue(pendingDown);
      collect.sendNotice.mockResolvedValue(false);
      await record(['--yes', '--json'], withHome);
      expect(collect.writePlatformAlerts).toHaveBeenLastCalledWith(
        withHome,
        pendingDown
      );
    });

    it('writes the state after each notice that went out, so a dying loop keeps them', async () => {
      collect.readFly.mockResolvedValue(downApp('cdwr-cms', 'cdwr-cms-two'));
      collect.readPlatformAlerts.mockReturnValue({
        [DOWN_KEY]: { at: '2026-01-01', sent: false },
        '_shared:down:cdwr-cms-two': { at: '2026-01-01', sent: false }
      });
      collect.sendNotice
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error('boom'));
      await record(['--yes', '--json'], withHome);
      expect(collect.writePlatformAlerts).toHaveBeenCalledWith(withHome, {
        [DOWN_KEY]: { at: '2026-01-01', sent: true },
        '_shared:down:cdwr-cms-two': { at: '2026-01-01', sent: false }
      });
    });

    it('still sends the notices when the prune fails, then fails the command', async () => {
      collect.readPlatformAlerts.mockReturnValue(pendingDown);
      answer((init) =>
        init?.method === 'DELETE'
          ? new Response('no', { status: 500 })
          : new Response(null, { status: 201 })
      );
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(collect.sendNotice).toHaveBeenCalledTimes(1);
      expect(collect.writePlatformAlerts).toHaveBeenLastCalledWith(
        withHome,
        toldDown
      );
      expect(exit).toBe(EXIT.failed);
    });

    it('sends and writes nothing when the upsert fails', async () => {
      answer(() => new Response('no', { status: 500 }));
      const { exit } = await record(['--yes', '--json'], withHome);
      expect(exit).not.toBe(EXIT.ok);
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).not.toHaveBeenCalled();
    });

    it('lists the notice as a step on a dry run, sending and writing nothing', async () => {
      collect.readPlatformAlerts.mockReturnValue(pendingDown);
      const { exit } = await record(['--dry-run'], withHome);
      expect(exit).toBe(EXIT.ok);
      expect(JSON.stringify(ui.printed)).toContain(DOWN_TEXT);
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).not.toHaveBeenCalled();
    });

    it('raises no notice without a queue home', async () => {
      await record(['--yes', '--json'], env);
      expect(collect.readPlatformAlerts).not.toHaveBeenCalled();
      expect(collect.sendNotice).not.toHaveBeenCalled();
      expect(collect.writePlatformAlerts).not.toHaveBeenCalled();
    });
  });

  it('fails, without printing the key, when Supabase refuses', async () => {
    answer(() => new Response('nope', { status: 401 }));
    const { exit } = await record(['--yes'], env);
    expect(exit).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).not.toContain(KEY);
    expect(sent()).toHaveLength(1);
    expect(collect.writeDbPeak).not.toHaveBeenCalled();
  });
});
