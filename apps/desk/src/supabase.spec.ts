import { describe, expect, it, vi } from 'vitest';

import {
  type ActivityRow,
  type BuildRow,
  type HostMetricRow,
  type QueueStateRow,
  type RunRow,
  type UsageRow,
  createSupabase,
  isPausedRow,
  localStamp,
  pickQueueState,
  readAllPages,
  silentHosts,
  toActivity,
  toGithubEvent,
  toIssueEvent,
  toMain,
  toRuns,
  toUsage
} from './supabase';

process.env.TZ = 'UTC';

const state = (over: Partial<QueueStateRow> = {}): QueueStateRow => ({
  host: 'mac',
  notify: null,
  at: '2026-10-28T10:00:00.000Z',
  last_run: '2026-10-28 09:50 · planned COD-1',
  attended: 'idle: waits',
  suggested: '2026-10-28 · nothing today',
  devlog: null,
  devlog_next: null,
  suggest_next: null,
  job: 'Job: every 10 min · install current',
  watch: null,
  view: {
    at: '2026-10-28T10:00:00.000Z',
    limit: { used: 1, max: 3 },
    table: { before: [], after: [] }
  },
  ...over
});

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 1,
  started_at: '2026-10-28T08:05:00.000Z',
  finished_at: null,
  outcome: 'planned',
  ticket: 'COD-1',
  detail: 'plan written',
  host: 'mac',
  attended: null,
  job: null,
  ...over
});

const use = (over: Partial<UsageRow> = {}): UsageRow => ({
  id: 1,
  day: '2026-10-27',
  ticket: 'COD-1',
  model: 'opus',
  role: 'implementing',
  input_tokens: 1000,
  output_tokens: 50,
  cache_read_tokens: 600,
  cache_write_tokens: 100,
  cost_usd: 1.234,
  host: 'mac',
  ...over
});

const act = (over: Partial<ActivityRow> = {}): ActivityRow => ({
  id: 1,
  event_id: 'e1',
  at: '2026-10-28T07:30:00.000Z',
  ticket: 'COD-1',
  actor: 'agent',
  change: 'Moved to Done',
  host: null,
  ...over
});

const build = (over: Partial<BuildRow> = {}): BuildRow => ({
  workflow: 'desk.yml',
  sha: 'a'.repeat(40),
  run_created_at: '2026-10-28T08:00:00.000Z',
  updated_at: '2026-10-28T08:10:00.000Z',
  ...over
});

describe('toMain', () => {
  it('maps the three workflows to their commits and ignores others', () => {
    expect(
      toMain([
        build({ workflow: 'agent-host-image.yml', sha: 'b'.repeat(40) }),
        build({ workflow: 'desk.yml', sha: 'c'.repeat(40) }),
        build({ workflow: 'desk-image.yml', sha: 'e'.repeat(40) }),
        build({ workflow: 'other.yml', sha: 'd'.repeat(40) })
      ])
    ).toEqual({
      image: 'b'.repeat(40),
      desk: 'c'.repeat(40),
      deskWeb: 'e'.repeat(40)
    });
  });

  it('is null for a workflow without a row', () => {
    expect(toMain([])).toEqual({ image: null, desk: null, deskWeb: null });
    expect(toMain([build({ workflow: 'desk.yml' })])).toEqual({
      image: null,
      desk: 'a'.repeat(40),
      deskWeb: null
    });
  });
});

describe('createSupabase read of builds', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

  const readWith = (builds: Response) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/rest/v1/builds')) return builds.clone();
        if (url.includes('/rest/v1/queue_state')) return reply([state()]);
        return reply([]);
      })
    );
    return createSupabase({ url: 'https://x.supabase.co', anonKey: 'anon' })
      .read()
      .finally(() => vi.unstubAllGlobals());
  };

  it('reads a missing table as no builds', async () => {
    const payload = await readWith(
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(payload.runs?.main).toEqual({
      image: null,
      desk: null,
      deskWeb: null
    });
  });

  it('reads a 42501 as a permission denial, not a rejected key', async () => {
    await expect(
      readWith(reply({ code: '42501', message: 'permission denied' }, 401))
    ).rejects.toMatchObject({ code: 'denied' });
  });

  it('fails on any other error', async () => {
    await expect(
      readWith(reply({ code: '22P02', message: 'invalid input' }, 400))
    ).rejects.toMatchObject({ code: 'bad_response' });
  });

  it.each([
    ['a rejected JWT', { code: 'PGRST301', message: 'JWT invalid' }, 401],
    ['a plain 401', { message: 'Invalid API key' }, 401],
    ['a plain 403', { message: 'Forbidden' }, 403]
  ])('reads %s as the key being rejected', async (_, body, status) => {
    await expect(readWith(reply(body, status))).rejects.toMatchObject({
      code: 'unauthorized'
    });
  });
});

describe('createSupabase readDeployRuns', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

  const readWith = (runs: Response) => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        return url.includes('/rest/v1/deploy_runs') ? runs.clone() : reply([]);
      })
    );
    const read = createSupabase({
      url: 'https://x.supabase.co',
      anonKey: 'anon'
    })
      .readDeployRuns()
      .finally(() => vi.unstubAllGlobals());
    return { read, urls };
  };

  it('asks for production pushes on main only, so preview runs never crowd one out', async () => {
    const { read, urls } = readWith(reply([]));
    expect(await read).toEqual([]);
    const url = urls.find((u) => u.includes('/rest/v1/deploy_runs')) ?? '';
    expect(url).toContain('branch=eq.main');
    expect(url).toContain('event=eq.push');
  });

  it('reads a missing table as null', async () => {
    const { read } = readWith(
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(await read).toBeNull();
  });
});

describe('createSupabase readDeployAppResults', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

  const readWith = (
    results: Response,
    runs: Response = reply([{ run_id: 7 }, { run_id: 7 }, { run_id: 8 }])
  ) => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        return url.includes('/rest/v1/deploy_app_results')
          ? results.clone()
          : url.includes('/rest/v1/deploy_runs')
            ? runs.clone()
            : reply([]);
      })
    );
    const read = createSupabase({
      url: 'https://x.supabase.co',
      anonKey: 'anon'
    })
      .readDeployAppResults()
      .finally(() => vi.unstubAllGlobals());
    return { read, urls };
  };

  it('reads every attempt of the listed runs, paged on a total order', async () => {
    const { read, urls } = readWith(reply([]));
    expect(await read).toEqual([]);
    const url = decodeURIComponent(
      urls.find((u) => u.includes('/rest/v1/deploy_app_results')) ?? ''
    );
    expect(url).toContain('run_id=in.(7,8)');
    expect(url).toContain('order=run_id.desc,run_attempt.desc,name.asc');
    expect(url).toContain('offset=0');
    expect(url).not.toContain('limit=800');
  });

  it('reads no rows when no run is listed', async () => {
    const { read, urls } = readWith(reply([]), reply([]));
    expect(await read).toEqual([]);
    expect(urls.some((u) => u.includes('/rest/v1/deploy_app_results'))).toBe(
      false
    );
  });

  it('reads a missing table as null', async () => {
    const { read } = readWith(
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(await read).toBeNull();
  });

  it('reads a missing deploy_runs table as null', async () => {
    const { read } = readWith(
      reply([]),
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(await read).toBeNull();
  });
});

describe('isPausedRow', () => {
  it.each([
    ['2026-10-28 09:50 · paused', null, true],
    ['2026-10-28 09:50 · paused · no launch: x', null, true],
    ['2026-10-28 09:50 · planned COD-1', 'Job: every 10 min · paused', true],
    [
      '2026-10-28 09:50 · planned COD-1',
      'Job: every 10 min · effort $1 of $40',
      false
    ],
    [null, null, false]
  ])('reads %s / %s as paused: %s', (last_run, job, expected) => {
    expect(isPausedRow({ last_run, job })).toBe(expected);
  });
});

describe('pickQueueState', () => {
  const now = new Date('2026-10-28T10:00:00.000Z');
  const at = (min: number) => new Date(now.getTime() - min * 6e4).toISOString();
  const nuc = (min: number, over: Partial<QueueStateRow> = {}) =>
    state({
      host: 'nuc',
      at: at(min),
      job: 'Job: live · fallback 60 min · image sha-9c7a20d',
      ...over
    });
  const mac = (min: number, over: Partial<QueueStateRow> = {}) =>
    state({ host: 'mbp', at: at(min), ...over });
  const paused = { job: 'Job: live · fallback 60 min · image · paused' };

  it('takes the container row over a newer launchd row, both unpaused', () => {
    const row = nuc(40);
    expect(pickQueueState([mac(10), row], now)).toBe(row);
  });
  it('takes a paused container row over a newer unpaused launchd row', () => {
    const row = nuc(40, paused);
    expect(pickQueueState([mac(10), row], now)).toBe(row);
  });
  it('takes the newest of several container rows', () => {
    const newer = nuc(10, { host: 'nuc2' });
    expect(pickQueueState([nuc(40), newer, mac(5)], now)).toBe(newer);
  });
  it('lets a fresh launchd row beat a container row older than the window', () => {
    const fresh = mac(10);
    expect(pickQueueState([nuc(300), fresh], now)).toBe(fresh);
  });
  it('lets a launchd row beat a container row whose host went silent', () => {
    const fresh = mac(10);
    const silent = (host: string) => host === 'nuc';
    expect(pickQueueState([nuc(5), fresh], now, silent)).toBe(fresh);
    expect(pickQueueState([nuc(5), fresh], now, () => false)).not.toBe(fresh);
  });
  it('takes the newest fresh row without a container host, kind unknown included', () => {
    const newer = mac(10, { host: 'old', job: null });
    expect(pickQueueState([mac(40), newer], now)).toBe(newer);
  });
  it('takes the newest of all when every row is stale', () => {
    const newer = mac(200);
    expect(pickQueueState([nuc(300), newer], now)).toBe(newer);
  });
  it('takes a single row and none from none', () => {
    const only = nuc(300, paused);
    expect(pickQueueState([only], now)).toBe(only);
    expect(pickQueueState([], now)).toBeUndefined();
  });
});

describe('silentHosts', () => {
  const now = new Date('2026-10-28T10:00:00.000Z');
  const sample = (host: string, min: number) => ({
    host,
    at: new Date(now.getTime() - min * 6e4).toISOString()
  });

  it('is silent past three of its observed intervals', () => {
    // Samples a minute apart: silent after 3 minutes
    const fast = [sample('nuc', 4), sample('nuc', 5), sample('nuc', 6)];
    expect(silentHosts(fast, now)('nuc')).toBe(true);
    const ok = [sample('nuc', 2), sample('nuc', 3), sample('nuc', 4)];
    expect(silentHosts(ok, now)('nuc')).toBe(false);
  });
  it('reads only the named host, and none without samples', () => {
    const rows = [sample('nuc', 1), sample('nuc', 2), sample('other', 60)];
    expect(silentHosts(rows, now)('nuc')).toBe(false);
    expect(silentHosts(rows, now)('mbp')).toBe(false);
    expect(silentHosts([], now)('nuc')).toBe(false);
  });
});

describe('createSupabase read of the scheduler host', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });
  const now = Date.parse('2026-10-28T10:00:00.000Z');
  const at = (min: number) => new Date(now - min * 6e4).toISOString();
  const rows = [
    state({ host: 'nuc', at: at(5), job: 'Job: every 10 min · image' }),
    state({ host: 'mbp', at: at(1) })
  ];

  const readWith = (metrics: () => Response) => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rest/v1/host_metrics')) return metrics();
      if (url.includes('/rest/v1/queue_state')) return reply(rows);
      return reply([]);
    });
    vi.stubGlobal('fetch', fetch);
    return createSupabase({ url: 'https://x.supabase.co', anonKey: 'anon' })
      .read()
      .then((p) => ({ host: p.runs?.host, fetch }))
      .finally(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      });
  };

  it('keeps the NUC while it samples, asking for its samples only', async () => {
    const { host, fetch } = await readWith(() =>
      reply([
        { host: 'nuc', at: at(1) },
        { host: 'nuc', at: at(2) }
      ])
    );
    expect(host).toBe('nuc');
    const asked = fetch.mock.calls
      .map(([u]) => String(u))
      .filter((u) => u.includes('host_metrics'));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('host=eq.nuc');
  });
  it('hands the view on once the NUC goes silent', async () => {
    const { host } = await readWith(() =>
      reply([
        { host: 'nuc', at: at(30) },
        { host: 'nuc', at: at(31) }
      ])
    );
    expect(host).toBe('mbp');
  });
  it('keeps the NUC when host_metrics fails', async () => {
    const { host } = await readWith(() =>
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(host).toBe('nuc');
  });
});

describe('toRuns', () => {
  it('carries main, all null without build rows', () => {
    expect(toRuns([state()], [])?.main).toEqual({
      image: null,
      desk: null,
      deskWeb: null
    });
    expect(
      toRuns([state()], [], [build({ workflow: 'agent-host-image.yml' })])?.main
    ).toEqual({ image: 'a'.repeat(40), desk: null, deskWeb: null });
  });

  it('returns null without a queue_state row', () => {
    expect(toRuns([], [run()])).toBeNull();
  });

  it('picks the newest queue_state across hosts', () => {
    const result = toRuns(
      [
        state({
          host: 'mac',
          at: '2026-10-28T10:00:00.000Z',
          job: 'Job: mac job'
        }),
        state({
          host: 'nuc',
          at: '2026-10-28T11:00:00.000Z',
          job: 'Job: nuc job'
        })
      ],
      []
    );
    expect(result?.job).toMatchObject({
      line: 'nuc job',
      minutes: null,
      live: false,
      install: 'unknown'
    });
  });

  it('passes the job line as run.sh stores it, labelled once, and labels the bare lines', () => {
    const result = toRuns(
      [
        state({
          job: 'Job: every 10 min · install current',
          attended: 'idle: nothing to do',
          suggested: '2026-10-28 · nothing today'
        })
      ],
      []
    );
    expect(result?.job).toEqual({
      line: 'every 10 min · install current',
      minutes: 10,
      live: false,
      host: 'launchd',
      rev: null,
      install: 'current',
      items: '',
      effort: null,
      chat: null,
      paused: false
    });
    expect(result?.attended).toEqual({
      verdict: 'idle',
      text: 'nothing to do'
    });
    expect(result?.suggested).toEqual({
      date: '2026-10-28',
      kind: 'nothing',
      text: 'nothing today'
    });
  });

  it.each([
    [
      '2026-10-28 09:50 · planned COD-1',
      { when: '2026-10-28 10:00', outcome: 'planned COD-1' }
    ],
    [
      '2026-10-28 23:15 · planned COD-2',
      { when: '2026-10-28 10:00', outcome: 'planned COD-2' }
    ],
    ['not a run', null],
    [null, null]
  ])('parses last_run %j', (last_run, expected) => {
    expect(toRuns([state({ last_run })], [])?.last).toEqual(expected);
  });

  it('runs the lines through the page parsers', () => {
    const result = toRuns([state()], []);
    expect(result?.attended).toEqual({ verdict: 'idle', text: 'waits' });
    expect(result?.suggested).toEqual({
      date: '2026-10-28',
      kind: 'nothing',
      text: 'nothing today'
    });
    expect(result?.qv).toEqual({
      at: '2026-10-28T10:00:00.000Z',
      limit: { used: 1, max: 3 },
      session: { state: 'none' },
      sessions: [],
      next: [],
      held: { tickets: [], free: [] },
      parked: [],
      blocked: [],
      renovate: [],
      audit: [],
      requests: [],
      notReady: [],
      tree: [],
      table: { before: [], label: [], after: [] }
    });
  });

  it('carries the suggest gate answer as suggest.next, null when it does not parse', () => {
    const next = {
      state: 'skipped',
      next: '2026-10-29',
      hour: 6,
      open: 20,
      cards: 0,
      lanes: [
        { lane: 'desk', open: 5, quota: 5 },
        { lane: 'admin', open: 5, quota: 5 },
        { lane: 'site', open: 5, quota: 5 },
        { lane: 'code', open: 5, quota: 5 }
      ],
      text: 'skipped, every lane full (open desk:5,admin:5,site:5,code:5)'
    };
    expect(toRuns([state({ suggest_next: next })], [])?.suggest).toEqual({
      next
    });
    expect(toRuns([state()], [])?.suggest).toEqual({ next: null });
    expect(
      toRuns([state({ suggest_next: { state: 'soon' } })], [])?.suggest
    ).toEqual({ next: null });
  });

  it('leaves a view without limit or table out', () => {
    expect(
      toRuns([state({ view: { limit: { used: 1, max: 3 } } })], [])?.qv
    ).toBeNull();
    expect(toRuns([state({ view: null })], [])?.qv).toBeNull();
  });

  it('leaves out idle runs and lists the rest newest first in local time', () => {
    const result = toRuns(
      [state()],
      [
        run({
          id: 1,
          started_at: '2026-10-28T08:05:00.000Z',
          outcome: 'planned'
        }),
        run({ id: 2, started_at: '2026-10-28T09:00:00.000Z', outcome: 'idle' }),
        run({
          id: 3,
          started_at: '2026-10-28T09:30:00.000Z',
          outcome: 'failed',
          ticket: null,
          detail: null
        })
      ]
    );
    expect(result?.rows).toEqual([
      {
        when: '2026-10-28 09:30',
        outcome: 'failed',
        ticket: '',
        detail: '',
        started: '2026-10-28T09:30:00.000Z',
        finished: null
      },
      {
        when: '2026-10-28 08:05',
        outcome: 'planned',
        ticket: 'COD-1',
        detail: 'plan written',
        started: '2026-10-28T08:05:00.000Z',
        finished: null
      }
    ]);
  });

  it('carries when each run finished, null while it is open', () => {
    const result = toRuns(
      [state()],
      [
        run({
          id: 1,
          started_at: '2026-10-28T08:05:00.000Z',
          finished_at: '2026-10-28T08:12:00.000Z'
        })
      ]
    );
    expect(result?.rows[0]).toMatchObject({
      started: '2026-10-28T08:05:00.000Z',
      finished: '2026-10-28T08:12:00.000Z'
    });
  });

  it('picks the container host over a newer launchd one, and reports the others', () => {
    const now = new Date('2026-10-28T10:30:00.000Z');
    const live = state({
      host: 'nuc',
      at: '2026-10-28T10:00:00.000Z',
      job: 'Job: every 10 min · image'
    });
    const paused = state({
      host: 'mbp',
      at: '2026-10-28T10:20:00.000Z',
      last_run: '2026-10-28 10:20 · paused'
    });
    const old = state({ host: 'old', at: '2026-10-28T08:00:00.000Z' });
    const result = toRuns([paused, live, old], [], [], now);
    expect(result?.host).toBe('nuc');
    expect(result?.others).toEqual([
      { host: 'mbp', at: '2026-10-28T10:20:00.000Z', paused: true }
    ]);
    expect(toRuns([live], [], [], now)).toMatchObject({
      host: 'nuc',
      others: []
    });
  });

  it('carries the watch of every publishing host that has one', () => {
    const now = new Date('2026-10-28T10:30:00.000Z');
    const watch = { 'COD-1': { pr: 5, state: 'open' } };
    const result = toRuns(
      [
        state({ host: 'nuc', at: '2026-10-28T10:00:00.000Z', watch }),
        state({ host: 'mbp', at: '2026-10-28T10:20:00.000Z' }),
        state({ host: 'old', at: '2026-10-28T08:00:00.000Z', watch })
      ],
      [],
      [],
      now
    );
    expect(result?.watches).toEqual([
      { host: 'nuc', at: '2026-10-28T10:00:00.000Z', watch }
    ]);
  });

  it('carries the deploy of every publishing host that has one', () => {
    const now = new Date('2026-10-28T10:30:00.000Z');
    const deploy = { tag: 'sha-b', phase: 'ok', at: '2026-10-28T09:00:00Z' };
    const result = toRuns(
      [
        state({ host: 'nuc', at: '2026-10-28T10:00:00.000Z', deploy }),
        state({ host: 'mbp', at: '2026-10-28T10:20:00.000Z' }),
        state({ host: 'old', at: '2026-10-28T08:00:00.000Z', deploy })
      ],
      [],
      [],
      now
    );
    expect(result?.deploys).toEqual([
      { host: 'nuc', at: '2026-10-28T10:00:00.000Z', deploy }
    ]);
  });

  it('carries the row time as `at`', () => {
    expect(toRuns([state()], [])?.at).toBe('2026-10-28T10:00:00.000Z');
  });

  it('flags a view that is present but does not parse', () => {
    const bad = toRuns([state({ view: { limit: { used: 1, max: 3 } } })], []);
    expect(bad?.qv).toBeNull();
    expect(bad?.viewInvalid).toBe(true);
    const absent = toRuns([state({ view: null })], []);
    expect(absent?.qv).toBeNull();
    expect(absent?.viewInvalid).toBe(false);
    expect(toRuns([state()], [])?.viewInvalid).toBe(false);
  });

  it('keeps the raw view and names the failing paths only when invalid', () => {
    const view = { limit: { used: 1, max: 3 } };
    const bad = toRuns([state({ view })], []);
    expect(bad?.view).toEqual(view);
    expect(bad?.viewIssues).toEqual([{ path: 'table', missing: true }]);
    const good = toRuns([state()], []);
    expect(good?.view).toEqual(state().view);
    expect(good?.viewIssues).toEqual([]);
    expect(toRuns([state({ view: null })], [])?.viewIssues).toEqual([]);
  });
});

describe('toUsage', () => {
  const now = new Date('2026-10-28T12:00:00.000Z');

  it('formats the update stamp and the fixed fields', () => {
    expect(toUsage([], now)).toEqual({
      updated: '2026-10-28 12:00',
      windowDays: 30,
      total: 0,
      pricesDate: '',
      unpriced: [],
      models: [],
      days: [],
      tickets: []
    });
  });

  it('takes the cache out of the fresh input, so the page does not count it twice', () => {
    const [model] = toUsage([use()], now).models;
    expect(model).toEqual({
      model: 'opus',
      input: 300,
      output: 50,
      cacheRead: 600,
      cacheWrite: 100,
      cost: 1.23
    });
    expect(model.input + model.cacheRead + model.cacheWrite).toBe(1000);
  });

  it('sums across hosts and rolls up by model, day and ticket', () => {
    const result = toUsage(
      [
        use({ host: 'mac', cost_usd: 1 }),
        use({ id: 2, host: 'nuc', cost_usd: 2 }),
        use({
          id: 3,
          day: '2026-10-28',
          ticket: null,
          model: 'sonnet',
          role: 'planning',
          input_tokens: 200,
          output_tokens: 10,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          cost_usd: 0.5
        })
      ],
      now
    );
    expect(result.total).toBe(3.5);
    expect(result.models).toEqual([
      {
        model: 'opus',
        input: 600,
        output: 100,
        cacheRead: 1200,
        cacheWrite: 200,
        cost: 3
      },
      {
        model: 'sonnet',
        input: 200,
        output: 10,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 0.5
      }
    ]);
    expect(result.days).toEqual([
      {
        day: '2026-10-27',
        planning: 0,
        orchestrating: 0,
        implementing: 3,
        chat: 0,
        total: 3
      },
      {
        day: '2026-10-28',
        planning: 0.5,
        orchestrating: 0,
        implementing: 0,
        chat: 0,
        total: 0.5
      }
    ]);
    expect(result.tickets).toEqual([
      {
        ticket: 'COD-1',
        planning: 0,
        orchestrating: 0,
        implementing: 3,
        chat: 0,
        total: 3,
        output: 100,
        cacheRead: 1200
      },
      {
        ticket: 'unattributed',
        planning: 0.5,
        orchestrating: 0,
        implementing: 0,
        chat: 0,
        total: 0.5,
        output: 10,
        cacheRead: 0
      }
    ]);
  });

  it('books a chat row under its own role, unattributed', () => {
    const result = toUsage(
      [use({ role: 'chat', ticket: null, cost_usd: 2 })],
      now
    );
    expect(result.days[0]).toMatchObject({ chat: 2, implementing: 0 });
    expect(result.tickets[0]).toMatchObject({
      ticket: 'unattributed',
      chat: 2,
      total: 2
    });
  });

  it('leaves out days before the 30 day window', () => {
    const result = toUsage([use({ day: '2026-09-01' }), use({ id: 2 })], now);
    expect(result.days.map((d) => d.day)).toEqual(['2026-10-27']);
  });
});

describe('toActivity', () => {
  it('returns null without a queue_state time', () => {
    expect(toActivity([act()], null)).toBeNull();
  });

  it('orders newest first and formats local times', () => {
    const result = toActivity(
      [
        act({ id: 1, at: '2026-10-28T07:30:00.000Z' }),
        act({
          id: 2,
          at: '2026-10-28T09:15:00.000Z',
          ticket: null,
          actor: 'scheduler',
          change: 'Launched'
        })
      ],
      '2026-10-28T10:00:00.000Z'
    );
    expect(result).toEqual({
      updated: '2026-10-28 10:00',
      header: '2026-10-28 10:00',
      dropped: '',
      rows: [
        {
          when: '2026-10-28 09:15',
          ticket: '',
          actor: 'scheduler',
          change: 'Launched'
        },
        {
          when: '2026-10-28 07:30',
          ticket: 'COD-1',
          actor: 'agent',
          change: 'Moved to Done'
        }
      ]
    });
  });
});

describe('readAllPages', () => {
  const rows = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

  it('pages until a short page', async () => {
    const sizes = [1000, 1000, 3];
    const ranges: [number, number][] = [];
    const all = await readAllPages(async (from, to) => {
      ranges.push([from, to]);
      return rows(sizes[ranges.length - 1]);
    });
    expect(all).toHaveLength(2003);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999]
    ]);
  });

  it('fails instead of returning partial data at the page limit', async () => {
    await expect(readAllPages(async () => rows(1000))).rejects.toMatchObject({
      code: 'bad_response'
    });
  });
});

describe('toIssueEvent', () => {
  it('keeps a row with an issue id', () => {
    expect(
      toIssueEvent({
        issue_id: 'u-1',
        identifier: 'COD-1',
        action: 'issue:update',
        updated_at: '2026-10-28T10:00:00.000Z'
      })
    ).toEqual({
      issue_id: 'u-1',
      identifier: 'COD-1',
      action: 'issue:update',
      updated_at: '2026-10-28T10:00:00.000Z'
    });
  });

  it('turns a missing identifier into null', () => {
    expect(toIssueEvent({ issue_id: 'u-1', identifier: null })).toMatchObject({
      issue_id: 'u-1',
      identifier: null
    });
  });

  it.each([null, undefined, 'x', {}, { issue_id: 1 }])('rejects %j', (row) => {
    expect(toIssueEvent(row)).toBeUndefined();
  });
});

describe('toGithubEvent', () => {
  it('keeps a row with a subject', () => {
    expect(
      toGithubEvent({
        subject: 'pr-7',
        pr: 7,
        action: 'opened',
        updated_at: '2026-10-28T10:00:00.000Z'
      })
    ).toEqual({
      subject: 'pr-7',
      pr: 7,
      action: 'opened',
      updated_at: '2026-10-28T10:00:00.000Z'
    });
  });

  it('turns a missing pr into null and a missing action into empty, and needs a time that parses', () => {
    const at = '2026-10-28T10:00:00.000Z';
    expect(toGithubEvent({ subject: 'main', pr: 'x', updated_at: at })).toEqual(
      {
        subject: 'main',
        pr: null,
        action: '',
        updated_at: at
      }
    );
    expect(
      toGithubEvent({ subject: 'main', pr: null, updated_at: at })
    ).toMatchObject({ pr: null });
    expect(toGithubEvent({ subject: 'main' })).toBeUndefined();
    expect(
      toGithubEvent({ subject: 'main', updated_at: 'soon' })
    ).toBeUndefined();
  });

  it.each([null, undefined, 'x', {}, { subject: 1 }])('rejects %j', (row) => {
    expect(toGithubEvent(row)).toBeUndefined();
  });
});

describe('createSupabase readHostMetrics', () => {
  const sample = (id: number): HostMetricRow => ({
    id,
    host: 'nuc',
    at: new Date(Date.now() - (1500 - id) * 60000).toISOString(),
    cores: 4,
    load1: 0,
    load5: 0,
    load15: 0,
    mem_total: 1,
    mem_available: 1,
    swap_total: 0,
    swap_free: 0,
    disk_total: 1,
    disk_free: 1,
    cgroup_mem_current: null,
    cgroup_mem_max: null,
    exposed: null,
    boot_at: null,
    boot_reason: null
  });

  it('reads a window past one page across pages', async () => {
    const all = Array.from({ length: 1440 }, (_, i) => sample(i + 1));
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        urls.push(url.search);
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit'));
        // The newest-sample query is the only one ordered descending
        const body = url.searchParams.get('order')?.includes('desc')
          ? [all[all.length - 1]]
          : all.slice(offset, offset + limit);
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      })
    );
    const rows = await createSupabase({
      url: 'https://x.supabase.co',
      anonKey: 'anon'
    })
      .readHostMetrics()
      .finally(() => vi.unstubAllGlobals());
    expect(rows).toHaveLength(1440);
    expect(rows.map((r) => r.id)).toEqual(all.map((r) => r.id));
    expect(
      urls.filter(
        (u) => new URLSearchParams(u).get('order') === 'at.asc,id.asc'
      )
    ).toHaveLength(2);
  });
});

describe('createSupabase readDeskCommands', () => {
  const command = (id: number, kind: string, at: string) => ({
    id,
    at,
    host: 'nuc',
    kind,
    args: {},
    actor: 'desk',
    status: 'applied',
    applied_at: at,
    note: null
  });

  it('reads every filed chat draft past the 24 h window, paged, one row per id', async () => {
    const recent = command(3, 'chat-file', new Date().toISOString());
    const old = command(1, 'chat-file', '2026-01-02T03:04:00.000Z');
    const queries: URLSearchParams[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const { searchParams } = new URL(String(input));
        queries.push(searchParams);
        const body =
          searchParams.get('kind') === 'in.(chat-file,chat-edit)'
            ? [recent, old]
            : searchParams.get('kind') === 'eq.abandon'
              ? []
              : [recent];
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      })
    );
    const rows = await createSupabase({
      url: 'https://x.supabase.co',
      anonKey: 'anon'
    })
      .readDeskCommands()
      .finally(() => vi.unstubAllGlobals());
    expect(rows.map((r) => r.id)).toEqual([1, 3]);
    const filed = queries.find(
      (q) => q.get('kind') === 'in.(chat-file,chat-edit)'
    );
    expect(filed?.get('status')).toBe('eq.applied');
    expect(filed?.get('offset')).toBe('0');
    expect(filed?.get('limit')).toBe('1000');
    expect(filed?.has('at')).toBe(false);
  });
});

describe('localStamp', () => {
  it('pads the parts', () => {
    expect(localStamp('2026-01-02T03:04:00.000Z')).toBe('2026-01-02 03:04');
  });
});

describe('createSupabase readFlow', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

  const readWith = (
    answer: (url: string) => Response
  ): Promise<
    Awaited<ReturnType<ReturnType<typeof createSupabase>['readFlow']>>
  > => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => answer(String(input)))
    );
    return createSupabase({ url: 'https://x.supabase.co', anonKey: 'anon' })
      .readFlow()
      .finally(() => vi.unstubAllGlobals());
  };

  const segment = {
    ticket: 'COD-1',
    phase: 'working',
    started_at: '2026-12-09T08:00:00Z',
    ended_at: null,
    actor: 'agent'
  };

  it('reads the stays, the waits and the sessions', async () => {
    const urls: string[] = [];
    const flow = await readWith((url) => {
      urls.push(url);
      return reply(url.includes('flow_segments') ? [segment] : []);
    });
    expect(flow.segments).toEqual([segment]);
    expect(flow.waits).toEqual([]);
    expect(flow.sessions).toEqual([]);
    // What started or ended inside the window, and what is open and still on, not an old Done
    const asked = decodeURIComponent(
      urls.find((u) => u.includes('flow_segments')) ?? ''
    );
    expect(asked).toContain('started_at.gte.');
    expect(asked).toContain('ended_at.gte.');
    expect(asked).toContain(
      'and(ended_at.is.null,phase.not.in.(done,closed,left))'
    );
  });

  it('reads views that are not applied yet as no rows', async () => {
    const flow = await readWith((url) =>
      url.includes('/rest/v1/sessions')
        ? reply([])
        : reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(flow).toEqual({ segments: [], waits: [], sessions: [] });
  });

  it('reads a 42501 as a permission denial, not a rejected key', async () => {
    await expect(
      readWith(() => reply({ code: '42501', message: 'denied' }, 401))
    ).rejects.toMatchObject({ code: 'denied' });
  });

  it('fails on any other error', async () => {
    await expect(
      readWith(() => reply({ code: '22P02', message: 'invalid input' }, 400))
    ).rejects.toMatchObject({ code: 'bad_response' });
  });
});

describe('createSupabase readRefinement', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

  const readWith = (answer: (url: string) => Response) => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return answer(String(input));
      })
    );
    const read = createSupabase({
      url: 'https://x.supabase.co',
      anonKey: 'anon'
    })
      .readRefinement()
      .finally(() => vi.unstubAllGlobals());
    return { read, urls };
  };

  const run = {
    id: 3,
    host: 'nuc',
    at: '2026-12-21T06:00:00+00:00',
    proposals: [{ id: 'a:COD-1:00000000' }, { kind: 'no id' }],
    read: ['COD-1'],
    tickets: 1,
    cost: null,
    model: null
  };

  it('reads the newest run, the index by score and the accepts of that run’s proposals', async () => {
    const index = [{ ticket: 'COD-1', score: 80 }];
    const accepts = [
      { finding_id: 'a:COD-1:00000000', at: 'x', actor: 'desk' }
    ];
    const { read, urls } = readWith((url) =>
      reply(
        url.includes('/rest/v1/refinements')
          ? [run]
          : url.includes('/rest/v1/ticket_index')
            ? index
            : accepts
      )
    );
    expect(await read).toEqual({ latest: run, index, accepts });
    const asked = (table: string) =>
      decodeURIComponent(urls.find((u) => u.includes(table)) ?? '');
    expect(asked('/rest/v1/refinements')).toContain('order=at.desc');
    expect(asked('/rest/v1/refinements')).toContain('limit=1');
    expect(asked('/rest/v1/ticket_index')).toContain('order=score.desc');
    expect(asked('/rest/v1/refinement_accepts')).toContain(
      'finding_id=in.(a:COD-1:00000000)'
    );
    expect(asked('/rest/v1/refinement_accepts')).not.toContain('limit=');
    // The anon role may not read the draft or his correction
    const columns = asked('/rest/v1/refinement_accepts');
    expect(columns).toContain('select=finding_id,at,actor,');
    expect(columns).not.toContain('select=*');
    expect(columns).not.toMatch(/select=[^&]*(draft,|correction)/);
  });

  it('reads no accepts when the newest run has no proposals', async () => {
    const { read, urls } = readWith((url) =>
      reply(
        url.includes('/rest/v1/refinements') ? [{ ...run, proposals: [] }] : []
      )
    );
    expect((await read).accepts).toEqual([]);
    expect(urls.some((u) => u.includes('refinement_accepts'))).toBe(false);
  });

  it('reads tables that are not applied yet as nothing', async () => {
    const { read } = readWith(() =>
      reply({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    );
    expect(await read).toEqual({ latest: null, index: [], accepts: [] });
  });

  it('reads a 42501 as a permission denial, not a rejected key', async () => {
    const { read } = readWith(() =>
      reply({ code: '42501', message: 'denied' }, 401)
    );
    await expect(read).rejects.toMatchObject({ code: 'denied' });
  });

  it('fails on any other error', async () => {
    const { read } = readWith(() =>
      reply({ code: '22P02', message: 'invalid input' }, 400)
    );
    await expect(read).rejects.toMatchObject({ code: 'bad_response' });
  });
});
