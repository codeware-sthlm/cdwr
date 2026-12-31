import { SHARED_KEY } from '@codeware/shared/util/platform-problems';
import { describe, expect, it } from 'vitest';

import type { DeployRunRow } from '../../supabase';
import type { Json } from '../../supabase.types';
import {
  NOW as TENANTS_NOW,
  backupState,
  domain,
  flag,
  flyApp,
  freshIssue,
  minutesAgo,
  payload,
  sentry,
  shared,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { model } from '../model';
import type { QueueGap } from '../types';

import {
  NOW,
  activity,
  deployRun,
  filled,
  gap,
  githubEvent,
  planSample,
  runs,
  sentryIssue,
  view
} from './fixtures';
import type { Loop } from './loops';
import {
  activityRows,
  agentWidget,
  databaseWidget,
  deploysWidget,
  inMotion,
  needsRows,
  needsRowsOf,
  sentryWidget,
  sitesWidget
} from './overview';
import { waitRows } from './waiting';

const tenants = (...rows: Parameters<typeof payload>[0]) =>
  tenantsView(payload(rows), TENANTS_NOW);

const labels = (w: { facts: { label: string }[] }) =>
  w.facts.map((f) => f.label);

const restartCommands = (state: 'pending' | 'applied') =>
  new Map([
    [
      'restart cdwr-cms-acme',
      state === 'pending'
        ? { state, since: TENANTS_NOW.getTime() - 40_000 }
        : { state, at: null }
    ]
  ]);

describe('inMotion', () => {
  const pr = (ago: number) =>
    githubEvent('pr/1026', 'pull_request:merged', ago, TENANTS_NOW);
  const main = (ago: number) =>
    githubEvent('ref/main', 'check_suite:success', ago, TENANTS_NOW);
  const run = (ago: number, over: Partial<DeployRunRow> = {}) =>
    deployRun(ago, over, TENANTS_NOW);
  const none = { platformCommands: new Map() };

  it('is empty without events or commands', () => {
    expect(inMotion(none, null, null, TENANTS_NOW)).toEqual([]);
    expect(inMotion(none, [], [], TENANTS_NOW)).toEqual([]);
  });

  // The guess: the table has never been read
  it.each([
    ['a PR merged just now, main not checked since', [pr(2)], 1],
    ['a PR merged before main last checked', [pr(10), main(2)], 0],
    ['a PR merged after main last checked', [main(10), pr(2)], 1],
    ['a PR merged 31 minutes ago', [pr(31)], 0],
    [
      'a PR closed unmerged',
      [githubEvent('pr/7', 'pull_request:closed', 1, TENANTS_NOW)],
      0
    ],
    [
      'main checks that have not completed',
      [githubEvent('ref/main', 'push', 1, TENANTS_NOW)],
      0
    ]
  ])(
    'guesses a deploy for %s while deploy runs are unread',
    (_, events, count) => {
      expect(inMotion(none, events, null, TENANTS_NOW)).toHaveLength(count);
    }
  );

  describe('deploy runs', () => {
    it.each(['requested', 'in_progress'] as const)(
      "counts a %s run of main's push, with the commit",
      (status) => {
        expect(inMotion(none, null, [run(3, { status })], TENANTS_NOW)).toEqual(
          [
            {
              kind: 'deploy',
              label: 'Deploying 0123456',
              since: TENANTS_NOW.getTime() - 3 * 6e4,
              runId: 9001,
              sha: '0123456'
            }
          ]
        );
      }
    );

    it('counts from the start of a run that was queued long', () => {
      const started = TENANTS_NOW.getTime() - 40 * 6e4;
      expect(
        inMotion(
          none,
          null,
          [
            run(3, {
              status: 'requested',
              started_at: new Date(started).toISOString()
            })
          ],
          TENANTS_NOW
        )[0]?.since
      ).toBe(started);
    });

    it('labels a run without a commit by main', () => {
      expect(
        inMotion(none, null, [run(3, { sha: null })], TENANTS_NOW)[0]?.label
      ).toBe('Deploying main');
    });

    it.each([
      ['a dispatch run on main', run(3, { event: 'workflow_dispatch' })],
      ['a run without an event', run(3, { event: null })],
      ['a preview branch', run(3, { branch: 'cod-1-x' })],
      ['a run without a branch', run(3, { branch: null })],
      [
        'a completed run',
        run(3, { status: 'completed', conclusion: 'success' })
      ],
      ['a run last updated 3 hours ago', run(180)],
      ['a run last updated 2 hours and a minute ago', run(121)]
    ])('has no motion for %s', (_name, row) => {
      expect(inMotion(none, null, [row], TENANTS_NOW)).toEqual([]);
    });

    it('names the newest of two open runs once', () => {
      const [first, ...rest] = inMotion(
        none,
        null,
        [
          run(9, { run_id: 1, sha: 'a'.repeat(40) }),
          run(2, { run_id: 2, sha: 'b'.repeat(40) })
        ],
        TENANTS_NOW
      );
      expect(rest).toEqual([]);
      expect(first?.label).toBe('Deploying bbbbbbb');
    });

    it('carries the id of the run it chose, not a queued PR-branch or a stale one', () => {
      const motions = inMotion(
        none,
        null,
        [
          run(1, { run_id: 31, status: 'requested', branch: 'cod-1-x' }),
          run(180, { run_id: 32 }),
          run(5, { run_id: 33, status: 'requested' })
        ],
        TENANTS_NOW
      );
      expect(motions.map((x) => x.runId)).toEqual([33]);
    });

    it('drops the merged-PR guess once the table has been read, even empty', () => {
      expect(inMotion(none, [pr(2)], [], TENANTS_NOW)).toEqual([]);
      expect(
        inMotion(
          none,
          [pr(2)],
          [run(5, { status: 'completed', conclusion: 'success' })],
          TENANTS_NOW
        )
      ).toEqual([]);
    });

    it('lists an open deploy among the commands, newest first', () => {
      const m = { platformCommands: restartCommands('pending') };
      expect(
        inMotion(m, null, [run(5)], TENANTS_NOW).map((x) => x.kind)
      ).toEqual(['restart', 'deploy']);
    });
  });

  it('names the newest merged PR once', () => {
    const [deploy, ...rest] = inMotion(
      none,
      [
        githubEvent('pr/1', 'pull_request:merged', 9, TENANTS_NOW),
        githubEvent('pr/2', 'pull_request:merged', 3, TENANTS_NOW)
      ],
      null,
      TENANTS_NOW
    );
    expect(rest).toEqual([]);
    expect(deploy).toMatchObject({
      kind: 'deploy',
      pr: 2,
      label: 'Deploying PR #2'
    });
  });

  it('counts a pending restart or rollback, once per app, and not one that has been applied', () => {
    const m = {
      platformCommands: new Map([
        ['restart cdwr-cms-acme', { state: 'pending' as const, since: 5 }],
        [
          'rollback cdwr-headless-acme',
          { state: 'pending' as const, since: 9 }
        ],
        ['restart cdwr-cms-zed', { state: 'applied' as const, at: null }],
        [
          'gate acme',
          { state: 'pending' as const, since: 1, action: 'open' as const }
        ]
      ])
    };
    expect(inMotion(m, null, null, TENANTS_NOW)).toEqual([
      {
        kind: 'revert',
        label: 'Reverting cdwr-headless-acme',
        since: 9,
        app: 'cdwr-headless-acme'
      },
      {
        kind: 'restart',
        label: 'Restarting cdwr-cms-acme',
        since: 5,
        app: 'cdwr-cms-acme'
      }
    ]);
    expect(
      inMotion(
        { platformCommands: restartCommands('applied') },
        null,
        null,
        TENANTS_NOW
      )
    ).toEqual([]);
  });

  it('lists the newest first, a deploy among the commands', () => {
    const m = { platformCommands: restartCommands('pending') };
    const kinds = inMotion(m, [pr(5)], null, TENANTS_NOW).map((x) => x.kind);
    expect(kinds).toEqual(['restart', 'deploy']);
  });
});

describe('sitesWidget', () => {
  const up = tenant('acme');
  const downTenant = tenant('zed', {
    apps: [
      flyApp('cdwr-cms-zed', 'cms', {
        health: { ok: false, status: 503, ms: 90 }
      }),
      flyApp('cdwr-headless-zed', 'headless')
    ]
  });
  const behindTenant = tenant('bee', {
    apps: [
      flyApp('cdwr-cms-bee', 'cms', { behind: true, latest: 'cms-1.65.4' })
    ]
  });
  const gatedTenant = tenant('gee', {
    apps: [flyApp('cdwr-cms-gee', 'cms', { gated: true })]
  });
  const motion = [
    {
      kind: 'deploy' as const,
      label: 'Deploying PR #1026',
      since: TENANTS_NOW.getTime() - 100_000,
      pr: 1026
    }
  ];
  const LABELS = [
    'up',
    'down',
    'degraded',
    'behind main',
    'gated',
    'certificates',
    'in motion'
  ];

  it.each([
    ['all up', tenants(up, gatedTenant), [], 'ok', 'All 2 up', null],
    [
      'in motion',
      tenants(up),
      motion,
      'motion',
      'Deploying PR #1026',
      'PR #1026 merged · 1 m 40 s'
    ],
    [
      'behind main',
      tenants(up, behindTenant),
      [],
      'warn',
      'bee behind main',
      'open'
    ],
    ['down', tenants(up, downTenant), [], 'bad', 'zed is down', 'restart'],
    [
      'down while in motion',
      tenants(downTenant),
      motion,
      'bad',
      'zed is down',
      'restart'
    ]
  ] as const)('is %s', (_, v, motions, tone, headline, action) => {
    const w = sitesWidget(v, motions, TENANTS_NOW);
    expect(w.tone).toBe(tone);
    expect(w.headline).toBe(headline);
    expect(labels(w)).toEqual(LABELS);
    if (action === 'open' || action === 'restart')
      expect(w.action?.kind).toBe(action);
    else expect(w.action).toBeNull();
    if (action !== null && action !== 'open' && action !== 'restart')
      expect(w.detail).toBe(action);
  });

  it('counts each slot', () => {
    const w = sitesWidget(
      tenants(up, downTenant, behindTenant, gatedTenant),
      [],
      TENANTS_NOW
    );
    expect(Object.fromEntries(w.facts.map((f) => [f.label, f.value]))).toEqual({
      up: '3',
      down: '1',
      degraded: '1',
      'behind main': '1',
      gated: '1',
      certificates: 'ok',
      'in motion': '0'
    });
  });

  it('counts the domains whose certificate is not ready, leaving off tenants out of up', () => {
    const pending = tenant('pee', {
      domains: [domain('a.example.com', { certificate: 'Awaiting' })]
    });
    const off = tenant('off', { switches: [] });
    const w = sitesWidget(tenants(pending, off), [], TENANTS_NOW);
    expect(w.facts.find((f) => f.label === 'certificates')).toMatchObject({
      value: '1',
      tone: 'warn'
    });
    expect(w.facts.find((f) => f.label === 'up')?.value).toBe('1');
  });

  describe('since', () => {
    const STATUS = '2026-11-01T09:00:00.000Z';
    const PROBLEM = '2026-11-01T09:30:00.000Z';
    const changedAt = (problems: Record<string, string>) => ({
      status: STATUS,
      problems
    });

    it('reads when the down problem began', () => {
      const w = sitesWidget(
        tenants(
          tenant('zed', {
            ...downTenant,
            changed_at: changedAt({ 'zed:down:cdwr-cms-zed': PROBLEM })
          })
        ),
        [],
        TENANTS_NOW
      );
      expect(w.since).toBe(Date.parse(PROBLEM));
    });

    it('falls back on the status time when the problem has none', () => {
      const w = sitesWidget(
        tenants(tenant('zed', { ...downTenant, changed_at: changedAt({}) })),
        [],
        TENANTS_NOW
      );
      expect(w.since).toBe(Date.parse(STATUS));
    });

    it('reads when a behind tenant changed status', () => {
      const w = sitesWidget(
        tenants(tenant('bee', { ...behindTenant, changed_at: changedAt({}) })),
        [],
        TENANTS_NOW
      );
      expect(w.since).toBe(Date.parse(STATUS));
    });

    it.each([
      ['a row from before the column', undefined],
      ['an empty column', {}],
      ['a column of another shape', 'x']
    ])('is null for %s', (_name, value) => {
      const w = sitesWidget(
        tenants(tenant('zed', { ...downTenant, changed_at: value })),
        [],
        TENANTS_NOW
      );
      expect(w.since).toBeNull();
    });

    it('is null when all is up', () => {
      expect(sitesWidget(tenants(up), [], TENANTS_NOW).since).toBeNull();
    });
  });

  it('restarts the failing app of the tenant that is down', () => {
    const w = sitesWidget(tenants(downTenant), [], TENANTS_NOW);
    expect(w.action).toEqual({
      kind: 'restart',
      label: 'Restart',
      tenant: 'zed',
      app: 'cdwr-cms-zed'
    });
    expect(w.detail).toBe('Health check answered 503');
  });

  it('reverts a headless app that is down, which has no restart', () => {
    const w = sitesWidget(
      tenants(
        tenant('hed', {
          switches: [flag('hed', 'on', 'headless')],
          apps: [
            flyApp('cdwr-headless-hed', 'headless', {
              health: { ok: false, status: 502, ms: 90 }
            })
          ]
        })
      ),
      [],
      TENANTS_NOW
    );
    expect(w.action).toEqual({
      kind: 'revert',
      label: 'Revert',
      tenant: 'hed',
      app: 'cdwr-headless-hed'
    });
  });

  it('targets the app of the tenant the headline names when two tenants are down', () => {
    const other = tenant('yak', {
      apps: [
        flyApp('cdwr-cms-yak', 'cms', {
          health: { ok: false, status: 500, ms: 90 }
        })
      ]
    });
    const w = sitesWidget(tenants(other, downTenant), [], TENANTS_NOW);
    expect(w.headline).toBe('yak is down');
    expect(w.detail).toBe('Health check answered 500');
    expect(w.action).toEqual({
      kind: 'restart',
      label: 'Restart',
      tenant: 'yak',
      app: 'cdwr-cms-yak'
    });
    expect(w.facts.find((f) => f.label === 'down')?.value).toBe('2');
  });

  it('is bad when only a shared app is down, and opens Sites rather than restart it', () => {
    const builder = shared({
      apps: [
        flyApp('cdwr-builder', 'builder', {
          health: { ok: false, status: 503, ms: 90 }
        })
      ]
    });
    const w = sitesWidget(tenants(up, builder), [], TENANTS_NOW);
    expect(w.tone).toBe('bad');
    expect(w.headline).toBe('cdwr-builder is down');
    expect(w.detail).toBe('Health check answered 503');
    expect(w.action).toEqual({ kind: 'open', label: 'Open', page: 'sites' });
    expect(w.facts.find((f) => f.label === 'down')).toMatchObject({
      value: '1',
      tone: 'bad'
    });
    expect(w.facts.find((f) => f.label === 'up')?.value).toBe('1');
  });

  it('names several shared apps down together', () => {
    const w = sitesWidget(
      tenants(
        shared({
          apps: [
            flyApp('cdwr-builder', 'builder', {
              health: { ok: false, status: 503, ms: 90 }
            }),
            flyApp('cdwr-cms', 'cms', {
              health: { ok: false, status: 503, ms: 90 }
            })
          ]
        })
      ),
      [],
      TENANTS_NOW
    );
    expect(w.headline).toBe('Shared apps down');
  });

  it('puts a tenant down before a shared app down', () => {
    const builder = shared({
      apps: [
        flyApp('cdwr-builder', 'builder', {
          health: { ok: false, status: 503, ms: 90 }
        })
      ]
    });
    const w = sitesWidget(tenants(downTenant, builder), [], TENANTS_NOW);
    expect(w.headline).toBe('zed is down');
    expect(w.action).toMatchObject({ kind: 'restart', tenant: 'zed' });
    expect(w.facts.find((f) => f.label === 'down')?.value).toBe('2');
  });

  it('is unknown while loading, empty or stale, with the same slots', () => {
    const stale = tenantsView(
      payload([tenant('acme', { at: minutesAgo(40) })]),
      TENANTS_NOW
    );
    for (const v of [
      tenantsView(null, TENANTS_NOW),
      tenantsView(payload([]), TENANTS_NOW),
      stale
    ]) {
      const w = sitesWidget(v, [], TENANTS_NOW);
      expect(w.tone).toBe('unknown');
      expect(labels(w)).toEqual(LABELS);
      expect(w.facts.every((f) => f.value === '–')).toBe(true);
    }
  });
});

describe('sitesWidget leaves other parts to their widgets', () => {
  const connected = () => {
    const base = shared().db;
    return tenants(
      tenant('acme'),
      shared({
        db: {
          ...(typeof base === 'object' && base !== null && !Array.isArray(base)
            ? base
            : {}),
          connections: 46,
          limit: 57
        },
        backup: backupState(10)
      })
    );
  };

  it('stays quiet on a fresh Sentry issue, which the Sentry widget shows', () => {
    const v = tenants(
      tenant('acme', {
        sentry: sentry({
          fresh: [freshIssue({ shortId: 'CMS-9', firstSeen: minutesAgo(10) })]
        })
      })
    );
    expect(
      v.kind === 'ready' && v.problems.some((p) => p.kind === 'new-issue')
    ).toBe(true);
    const w = sitesWidget(v, [], TENANTS_NOW);
    expect(w.tone).toBe('ok');
    expect(w.action).toBeNull();
    expect(w.facts.find((f) => f.label === 'degraded')).toEqual({
      label: 'degraded',
      value: '0',
      tone: undefined
    });
  });

  it('stays quiet on high connections, which turn the Database widget amber', () => {
    const v = connected();
    expect(
      v.kind === 'ready' && v.problems.some((p) => p.kind === 'connections')
    ).toBe(true);
    const w = sitesWidget(v, [], TENANTS_NOW);
    expect(w.tone).toBe('ok');
    expect(w.facts.find((f) => f.label === 'degraded')?.value).toBe('0');
    expect(databaseWidget(v, TENANTS_NOW).tone).toBe('warn');
  });

  it.each(['deploy', 'deploy-behind'] as const)(
    'stays quiet on a %s problem, which the Deploys widget shows',
    (kind) => {
      const v = tenants(tenant('acme'));
      if (v.kind !== 'ready') throw new Error('expected a ready view');
      const problem = {
        key: `acme:${kind}`,
        row: 'acme',
        kind,
        severity: 'warn',
        title: 'The newest deploy of main failed for cdwr-cms-acme',
        evidence: [],
        threshold: '',
        actions: []
      } as const;
      const w = sitesWidget(
        { ...v, problems: [...v.problems, problem] },
        [],
        TENANTS_NOW
      );
      expect(w.tone).toBe('ok');
      expect(w.facts.find((f) => f.label === 'degraded')?.value).toBe('0');
    }
  );

  it('lets a problem the Sites widget owns on another site win', () => {
    const v = tenants(
      tenant('acme', {
        sentry: sentry({ fresh: [freshIssue({ firstSeen: minutesAgo(10) })] })
      }),
      tenant('bee', {
        apps: [
          flyApp('cdwr-cms-bee', 'cms', { behind: true, latest: 'cms-1.65.4' })
        ]
      })
    );
    const w = sitesWidget(v, [], TENANTS_NOW);
    expect(w.headline).toBe('bee behind main');
    expect(w.facts.find((f) => f.label === 'degraded')?.value).toBe('1');
  });

  it('is green with nothing degraded', () => {
    const w = sitesWidget(tenants(tenant('acme')), [], TENANTS_NOW);
    expect(w.tone).toBe('ok');
    expect(w.facts.find((f) => f.label === 'degraded')).toMatchObject({
      value: '0'
    });
  });
});

describe('deploysWidget', () => {
  const LABELS = ['broken', 'watching', 'in motion'];
  const ready = tenants(tenant('acme'));
  const loop = (over: Partial<Loop> = {}): Loop => ({
    id: 'deploy:nuc:desk',
    kind: 'deploy-failed',
    group: 'watching',
    ticket: null,
    since: '2026-10-29T10:00:00.000Z',
    title: null,
    why: "nuc's desk image rolled back: unhealthy",
    detail: null,
    action: null,
    deploy: { image: 'desk', phase: 'rolled-back' },
    ...over
  });
  const deploy = (phase: string) => ({
    host: 'nuc',
    at: '2026-10-29T11:00:00.000Z',
    deploy: {
      tag: 'sha-a',
      previous: 'sha-b',
      at: '2026-10-29T11:00:00.000Z',
      by: 'self',
      phase,
      reason: null,
      failed: null
    }
  });
  const read = { runs: runs(view()) };
  const motion = [
    {
      kind: 'deploy' as const,
      label: 'Deploying main',
      since: TENANTS_NOW.getTime() - 120_000
    }
  ];
  const of = (
    loops: Loop[] = [],
    motions: typeof motion | [] = [],
    m: Parameters<typeof deploysWidget>[2] = read
  ) => deploysWidget(loops, motions, m, ready, TENANTS_NOW);

  it('is green by default', () => {
    expect(of()).toMatchObject({
      part: 'deploys',
      tone: 'ok',
      headline: 'All deployed',
      detail: null,
      since: null,
      action: null
    });
  });

  it('warns on a watching loop, in a few words, with its why and since', () => {
    const w = of([loop()]);
    expect(w).toMatchObject({
      tone: 'warn',
      headline: 'Desk image rolled back',
      detail: "nuc's desk image rolled back: unhealthy",
      since: Date.parse('2026-10-29T10:00:00.000Z'),
      action: {
        kind: 'open',
        label: 'Open',
        page: 'sites',
        tab: 'deploys'
      }
    });
  });

  it('names each host image and phase from the loop, never from its text', () => {
    const headline = (deploy: Loop['deploy']) =>
      of([loop({ deploy, why: 'anything at all' })]).headline;
    expect(headline({ image: 'agent', phase: 'stuck' })).toBe(
      'Agent image stuck'
    );
    expect(headline({ image: 'nuc', phase: 'failed' })).toBe(
      'NUC apply failed'
    );
  });

  it('is bad on a broken loop, which wins over a watching one', () => {
    const w = of([
      loop({ id: 'deploy:site:acme:deploy-behind', why: 'Behind' }),
      loop({
        id: 'deploy-failed:COD-5',
        group: 'broken',
        ticket: 'COD-5',
        since: null,
        why: 'deploy failed: cdwr-desk',
        deploy: undefined
      })
    ]);
    expect(w).toMatchObject({
      tone: 'bad',
      headline: 'COD-5 deploy failed',
      detail: 'deploy failed: cdwr-desk',
      since: null
    });
  });

  it('is in motion on a deploy motion, but a problem wins', () => {
    expect(of([], motion)).toMatchObject({
      tone: 'motion',
      headline: 'Deploying main',
      since: motion[0].since
    });
    expect(of([loop()], motion).tone).toBe('warn');
  });

  it('is in motion while a host checks its new image', () => {
    const m = { runs: { ...runs(view()), deploys: [deploy('checking')] } };
    expect(of([], [], m)).toMatchObject({
      tone: 'motion',
      headline: 'Checking nuc'
    });
    expect(
      of([], [], { runs: { ...runs(view()), deploys: [deploy('ok')] } }).tone
    ).toBe('ok');
  });

  it('warns on a tenant deploy problem while the runs are still unread', () => {
    const site = loop({
      id: 'deploy:site:acme:deploy',
      ticket: null,
      since: null,
      why: 'The newest deploy failed for cdwr-cms-acme',
      deploy: undefined
    });
    expect(
      deploysWidget([site], [], { runs: null }, ready, TENANTS_NOW)
    ).toMatchObject({
      tone: 'warn',
      headline: 'The newest deploy failed for cdwr-cms-acme'
    });
  });

  it('has nothing to show before anything is read', () => {
    const w = deploysWidget([], [], { runs: null }, { kind: 'loading' }, NOW);
    expect(w).toMatchObject({ tone: 'unknown', headline: 'No data' });
    expect(w.facts.every((f) => f.value === '–')).toBe(true);
    expect(deploysWidget([], [], { runs: null }, ready, TENANTS_NOW).tone).toBe(
      'ok'
    );
  });

  it('is unknown, not green, with the runs loaded and the tenants not', () => {
    const loading = { kind: 'loading' } as const;
    expect(deploysWidget([], [], read, loading, NOW)).toMatchObject({
      tone: 'unknown',
      headline: 'No data'
    });
  });

  it('still shows a broken host loop while the tenants are not loaded', () => {
    const w = deploysWidget(
      [loop({ group: 'broken' })],
      [],
      read,
      { kind: 'loading' },
      NOW
    );
    expect(w).toMatchObject({
      tone: 'bad',
      headline: 'Desk image rolled back'
    });
  });

  it('keeps the same facts in every state', () => {
    const states = [
      of(),
      of([loop()]),
      of([loop({ group: 'broken' })]),
      of([], motion),
      deploysWidget([], [], { runs: null }, { kind: 'loading' }, NOW)
    ];
    for (const w of states) expect(labels(w)).toEqual(LABELS);
    expect(of([loop({ group: 'broken' })]).facts).toEqual([
      { label: 'broken', value: '1', tone: 'bad' },
      { label: 'watching', value: '0', tone: undefined },
      { label: 'in motion', value: '0', tone: undefined }
    ]);
  });
});

describe('sentryWidget and an error spike', () => {
  it('warns on a spike with nothing fresh, while Sites stays quiet', () => {
    const v = tenants(
      tenant('acme', {
        sentry: sentry({ count24h: 40, open24h: 40, count7d: 46 })
      })
    );
    expect(
      v.kind === 'ready' && v.problems.some((p) => p.kind === 'errors')
    ).toBe(true);
    const w = sentryWidget({ sentry: [] }, v, TENANTS_NOW);
    expect(w.tone).toBe('warn');
    expect(w.headline).toBe('Error spike · acme');
    expect(w.facts.map((f) => f.label)).toEqual([
      'untriaged',
      'in the queue',
      'last event'
    ]);
    const sites = sitesWidget(v, [], TENANTS_NOW);
    expect(sites.tone).toBe('ok');
    expect(sites.facts.find((f) => f.label === 'degraded')?.value).toBe('0');
  });

  it('leaves a site with a Sites problem and a spike on Sites, named by its Sites problem', () => {
    const v = tenants(
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms', { behind: true, latest: 'cms-1.65.4' })
        ],
        sentry: sentry({ count24h: 40, open24h: 40, count7d: 46 })
      })
    );
    expect(sentryWidget({ sentry: [] }, v, TENANTS_NOW).headline).toBe(
      'Error spike · acme'
    );
    const sites = sitesWidget(v, [], TENANTS_NOW);
    expect(sites.tone).toBe('warn');
    expect(sites.headline).toBe('acme behind main');
    expect(sites.facts.find((f) => f.label === 'degraded')?.value).toBe('1');
  });
});

describe('databaseWidget', () => {
  const base = shared().db;
  const db = (over: { [key: string]: Json } = {}): Json => ({
    ...(typeof base === 'object' && base !== null && !Array.isArray(base)
      ? base
      : {}),
    ...over
  });
  const of = (row = shared()) => databaseWidget(tenants(row), TENANTS_NOW);
  const LABELS = ['sessions', 'disk', 'backup'];

  it.each([
    ['healthy', shared({ backup: backupState(10) }), 'ok', 'Healthy'],
    [
      'the backup failed',
      shared({
        backup: backupState(10, {
          lastRun: {
            at: minutesAgo(600),
            ok: false,
            error: 'pg_dump: connection refused'
          }
        })
      }),
      'bad',
      'Backup failed'
    ],
    [
      'connections high',
      shared({
        db: db({ connections: 46, limit: 57 }),
        backup: backupState(10)
      }),
      'warn',
      'Connections high'
    ],
    [
      'the backup late',
      shared({
        backup: backupState(30, {
          lastRun: { at: minutesAgo(30 * 60), ok: true, error: null }
        })
      }),
      'warn',
      'Backup late'
    ],
    [
      'without a backup yet',
      shared({ backup: backupState(10, { newestAt: null, lastRun: null }) }),
      'warn',
      'No backup yet'
    ]
  ] as const)('is %s', (_, row, tone, headline) => {
    const w = of(row);
    expect(w.tone).toBe(tone);
    expect(w.headline).toBe(headline);
    expect(labels(w)).toEqual(LABELS);
  });

  it('reads the slots', () => {
    const w = of(shared({ backup: backupState(10) }));
    expect(w.facts.map((f) => f.value)).toEqual([
      '3/57',
      '120 MiB',
      `${minutesAgo(600).slice(11, 16)} ok`
    ]);
  });

  it('shows the failed run as its since and detail', () => {
    const at = minutesAgo(600);
    const w = of(
      shared({
        backup: backupState(10, {
          lastRun: { at, ok: false, error: 'disk full' }
        })
      })
    );
    expect(w.since).toBe(Date.parse(at));
    expect(w.detail).toBe('disk full');
    expect(w.facts[2]).toMatchObject({ tone: 'bad' });
  });

  it('falls back to the session count without a limit, and shows no backup as –', () => {
    const w = of(
      shared({
        db: db({ connections: null, limit: null, sessions: 12 }),
        backup: {}
      })
    );
    expect(w.facts.map((f) => f.value)).toEqual(['12', '120 MiB', '–']);
    expect(w.tone).toBe('ok');
  });

  it('is unknown without a shared row, a database, or fresh rows', () => {
    const stale = tenantsView(
      payload([shared({ at: minutesAgo(40) })]),
      TENANTS_NOW
    );
    for (const v of [
      tenantsView(null, TENANTS_NOW),
      tenants(tenant('acme')),
      stale
    ]) {
      const w = databaseWidget(v, TENANTS_NOW);
      expect(w.tone).toBe('unknown');
      expect(labels(w)).toEqual(LABELS);
    }
    expect(SHARED_KEY).toBe('_shared');
  });
});

describe('sentryWidget', () => {
  const LABELS = ['untriaged', 'in the queue', 'last event'];
  const fresh = (shortId: string, ago: number) =>
    freshIssue({
      shortId,
      firstSeen: minutesAgo(ago),
      title: `${shortId} broke`
    });
  const m = (...tickets: (readonly [string, string])[]) => ({
    sentry: model(
      (() => {
        const s = filled();
        s.data.buckets.set(
          'unstarted',
          tickets.map(([id, shortId]) => sentryIssue(id, shortId))
        );
        return s;
      })(),
      NOW
    ).sentry
  });

  it.each([
    ['nothing fresh', [], [], 'ok', 'Nothing new', '0'],
    [
      'fresh issues a ticket names',
      [fresh('CMS-1', 90)],
      [['COD-1', 'CMS-1']],
      'ok',
      'Nothing new',
      '0'
    ],
    [
      'a fresh issue no ticket names',
      [fresh('CMS-2', 180)],
      [],
      'warn',
      '1 untriaged',
      '1'
    ],
    [
      'two, one named',
      [fresh('CMS-1', 10), fresh('CMS-2', 20)],
      [['COD-1', 'CMS-1']],
      'warn',
      '1 untriaged',
      '1'
    ]
  ] as const)('is %s', (_, issues, tickets, tone, headline, untriaged) => {
    const row = tenant('acme', { sentry: sentry({ fresh: [...issues] }) });
    const w = sentryWidget(m(...tickets), tenants(row), TENANTS_NOW);
    expect(w.tone).toBe(tone);
    expect(w.headline).toBe(headline);
    expect(labels(w)).toEqual(LABELS);
    expect(w.facts[0]?.value).toBe(untriaged);
    expect(w.facts[1]?.value).toBe(String(tickets.length));
  });

  it('says how long ago the newest untriaged issue was first seen', () => {
    const row = tenant('acme', {
      sentry: sentry({ fresh: [fresh('CMS-2', 180), fresh('CMS-3', 30)] })
    });
    const w = sentryWidget(m(), tenants(row), TENANTS_NOW);
    expect(w.facts[2]?.value).toBe('30 min ago');
    expect(w.since).toBe(Date.parse(minutesAgo(180)));
    expect(w.action).toEqual({ kind: 'open', label: 'Open', page: 'sentry' });
  });

  it('is unknown without fresh rows, but still counts the queue', () => {
    const w = sentryWidget(
      m(['COD-1', 'CMS-1']),
      tenantsView(null, TENANTS_NOW),
      TENANTS_NOW
    );
    expect(w.tone).toBe('unknown');
    expect(labels(w)).toEqual(LABELS);
    expect(w.facts.map((f) => f.value)).toEqual(['–', '1', '–']);
  });
});

describe('agentWidget', () => {
  const LABELS = ['step', 'host', 'time', 'limit', 'plan'];
  const on = (
    session: Parameters<typeof filled>[0],
    over: (s: ReturnType<typeof filled>) => void = () => undefined
  ) => {
    const s = filled(session);
    over(s);
    return model(s, NOW);
  };
  const details = new Map([
    [
      'COD-1',
      {
        steps: 5,
        done: 2,
        next: null,
        idea: null,
        sentry: null,
        blockedBy: [],
        pr: null,
        prAt: null
      }
    ]
  ]);

  it.each([
    [
      'working',
      { state: 'alive', detail: 'working', ticket: 'COD-1' },
      {},
      'ok',
      'Working · COD-1'
    ],
    ['idle', { state: 'none' }, {}, 'ok', 'Idle'],
    ['paused', { state: 'none' }, { paused: true }, 'warn', 'Paused'],
    [
      'at the limit',
      { state: 'none' },
      { limit: { used: 5, max: 5 } },
      'warn',
      'Idle'
    ],
    [
      'stuck',
      { state: 'alive', detail: 'polling', ticket: 'COD-1' },
      { stuck: 12 },
      'bad',
      'Stuck · COD-1'
    ]
  ] as const)('is %s', (_, session, over, tone, headline) => {
    const base = on(session);
    const m = {
      ...base,
      ...('stuck' in over ? { stuck: over.stuck } : {}),
      ...('limit' in over ? { limit: over.limit } : {}),
      limits: { ...base.limits, paused: 'paused' in over }
    };
    const w = agentWidget(m, details, NOW);
    expect(w.tone).toBe(tone);
    expect(w.headline).toBe(headline);
    expect(labels(w)).toEqual(LABELS);
  });

  it('names the first startable ticket as the stuck one and skips blocked ones', () => {
    const m = on({ state: 'alive', detail: 'polling' }, (s) => {
      s.data.runs = runs(
        view({
          session: {
            state: 'alive',
            detail: 'polling',
            lastSeen: '2026-10-29T11:40:00'
          },
          next: [
            {
              ticket: 'COD-7',
              reason: 'ready',
              waitsFor: { kind: 'blocker', tickets: ['COD-9'] }
            },
            { ticket: 'COD-8', reason: 'ready' }
          ]
        })
      );
    });
    expect(agentWidget(m, details, NOW).headline).toBe('Stuck · COD-8');
  });

  it('reads the slots and the bars of a working session', () => {
    const w = agentWidget(
      on({ state: 'alive', detail: 'working', ticket: 'COD-1' }),
      details,
      NOW
    );
    expect(w.facts.map((f) => f.value)).toEqual([
      'step 3 of 5',
      'nuc',
      '10 m 0 s',
      '2/5',
      '30 % · 18 %'
    ]);
    expect(w.bars.limit).toEqual({ used: 2, max: 5 });
  });

  it('gives the plan windows as numbers and as text', () => {
    const w = agentWidget(
      on({ state: 'none' }, (s) => {
        s.data.planUsage = [
          planSample('five_hour', 2, 38),
          planSample('seven_day', 100, 61)
        ];
      }),
      details,
      NOW
    );
    expect(w.bars.plan).toEqual([
      { kind: 'five_hour', pct: 38 },
      { kind: 'seven_day', pct: 61 }
    ]);
    expect(w.facts[4]?.value).toBe('38 % · 61 %');
  });

  it('is unknown before the runs load, with the same slots', () => {
    const w = agentWidget(
      on({ state: 'none' }, (s) => {
        s.data.runs = null;
      }),
      details,
      NOW
    );
    expect(w.tone).toBe('unknown');
    expect(labels(w)).toEqual(LABELS);
  });
});

describe('needsRows', () => {
  const rows = () => needsRows(model(filled(), NOW), new Map(), NOW);

  it('keeps the order waitRows gives, one row per item', () => {
    const r = rows();
    expect(r.map((x) => x.ticket)).toEqual([
      'COD-3',
      'COD-5',
      'COD-4',
      'COD-6'
    ]);
  });

  it('maps each kind onto its button', () => {
    const byKind = Object.fromEntries(rows().map((r) => [r.kind, r.action]));
    expect(byKind['review']).toMatchObject({
      kind: 'merge',
      label: 'Merge',
      target: 'COD-3'
    });
    expect(byKind['plan']).toMatchObject({ kind: 'approve', label: 'Approve' });
    expect(byKind['hand-offs']).toMatchObject({ kind: 'open' });
    expect(byKind['label']).toMatchObject({
      kind: 'label',
      label: 'agent:ready',
      target: 'COD-6'
    });
  });

  it('gives a review row an Open beside Merge, and an Open row no second button', () => {
    const r = rows();
    expect(r.find((x) => x.kind === 'review')?.secondary).toMatchObject({
      kind: 'open',
      label: 'Open'
    });
    expect(r.find((x) => x.kind === 'hand-offs')?.secondary).toBeNull();
  });

  it.each([
    ['an approved hold', "widens the agent's capabilities", true, 'merge'],
    [
      "the ruleset's missing review",
      "needs Håkan's approval on GitHub (tools/x.sh)",
      true,
      'open'
    ],
    ['a hold not approved', "widens the agent's capabilities", false, 'open'],
    ['no hold', null, false, 'merge']
  ] as const)(
    'gives a review row with %s the action it can take',
    (_, held, approved, kind) => {
      const m = model(filled(), NOW);
      const prs = m.prs.map((p) => ({ ...p, held, approved }));
      expect(
        needsRows({ ...m, prs }, new Map(), NOW).find(
          (x) => x.kind === 'review'
        )?.action.kind
      ).toBe(kind);
    }
  );

  it.each([
    ['a step before the merge', { before: ['b'] }, '1 before merge'],
    ['an open blocker', { blockers: 'COD-2' }, 'after COD-2'],
    ['a wait', { wait: 'CI · 12 min' }, 'CI · 12 min']
  ] as const)(
    'opens a review with %s instead of merging it, the subline saying why',
    (_, over, sub) => {
      const s = filled();
      const plain = waitRows(model(s, NOW), s.details, NOW).map((r) =>
        r.kind === 'review' ? { ...r, wait: '', before: [], blockers: '' } : r
      );
      expect(
        needsRowsOf(plain).find((x) => x.kind === 'review')?.action.kind
      ).toBe('merge');
      const waits = plain.map((r) =>
        r.kind === 'review'
          ? { ...r, ...over, before: 'before' in over ? [...over.before] : [] }
          : r
      );
      const row = needsRowsOf(waits).find((x) => x.kind === 'review');
      expect(row?.action.kind).toBe('open');
      expect(row?.secondary).toBeNull();
      expect(row?.sub).toContain(sub);
    }
  );

  it('opens a review the watch holds instead of merging it', () => {
    const m = model(filled(), NOW);
    const held = {
      ...m,
      prs: m.prs.map((p) => ({ ...p, held: 'checks failure' }))
    };
    expect(
      needsRows(held, new Map(), NOW).find((x) => x.kind === 'review')?.action
        .kind
    ).toBe('open');
  });

  it('turns a question into Answer', () => {
    const s = filled();
    s.data.runs = runs(
      view({
        table: {
          before: [{ ticket: 'COD-4', kind: 'question' }],
          label: [],
          after: []
        }
      })
    );
    const q = needsRows(model(s, NOW), new Map(), NOW).find(
      (x) => x.kind === 'question'
    );
    expect(q?.action).toMatchObject({ kind: 'answer', label: 'Answer' });
  });

  describe('a question with a gate:rerun', () => {
    const asked = (withWatch: boolean) => {
      const s = filled();
      s.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
      s.data.runs = {
        ...runs(
          view({
            table: {
              before: [{ ticket: 'COD-4', kind: 'question' }],
              label: [],
              after: []
            }
          })
        ),
        watches: withWatch
          ? [
              {
                host: 'nuc',
                at: '2026-10-29T11:55:00Z',
                watch: {
                  'COD-4': {
                    pr: 9,
                    state: 'failing',
                    unresolved: 0,
                    threads: 0,
                    conflicting: false,
                    mergeable: 'MERGEABLE',
                    ci: 'FAILURE',
                    copilot: 'reviewed'
                  }
                }
              }
            ]
          : []
      };
      s.data.activity = {
        ...activity,
        rows: [
          {
            when: '2026-10-29 10:00',
            ticket: 'COD-4',
            actor: 'agent',
            change: 'comment: **Agent needs input** `gate:rerun`: CI flaked'
          }
        ]
      };
      return needsRows(model(s, NOW), new Map(), NOW).find(
        (x) => x.kind === 'question'
      );
    };

    it('turns into Rerun on failed checks, with Open beside it: the rerun answers it', () => {
      const q = asked(true);
      expect(q?.action).toMatchObject({ kind: 'rerun', label: 'Rerun' });
      expect(q?.secondary).toMatchObject({ kind: 'open', label: 'Open' });
    });

    it('stays Answer without the watch entry', () => {
      expect(asked(false)?.action).toMatchObject({
        kind: 'answer',
        label: 'Answer'
      });
    });
  });

  it('leaves the pending ideas out', () => {
    expect(rows().map((x) => x.ticket)).not.toContain('COD-50');
  });

  it('carries the wait as milliseconds and the PR in the line under the title', () => {
    const s = filled();
    s.data.activity = {
      ...activity,
      rows: [
        {
          when: '2026-10-29 10:00',
          ticket: 'COD-3',
          actor: 'agent',
          change: 'added the label <b>agent:review</b>'
        }
      ]
    };
    const row = needsRows(model(s, NOW), new Map(), NOW).find(
      (x) => x.ticket === 'COD-3'
    );
    expect(row?.ageMs).toBe(120 * 6e4);
    expect(row?.sub).toContain('PR #7');
  });
});

describe('activityRows', () => {
  const feed = {
    ...activity,
    rows: [
      {
        when: '2026-10-29 10:00',
        ticket: 'COD-1',
        actor: 'agent',
        change: '**moved** it'
      },
      {
        when: '2026-10-29 11:50',
        ticket: 'COD-2',
        actor: 'Håkan',
        change: 'commented'
      },
      {
        when: '2026-10-29 11:00',
        ticket: 'scheduler',
        actor: 'scheduler',
        change: 'run 2 m'
      }
    ]
  };

  it('is newest first, cut to the limit', () => {
    expect(activityRows(feed, 2).map((r) => r.text)).toEqual([
      'commented',
      'run 2 m'
    ]);
    expect(activityRows(feed, 10)).toHaveLength(3);
  });

  it('names who acted: the agent and the scheduler are the agent, anyone else is you', () => {
    expect(activityRows(feed, 3).map((r) => r.who)).toEqual([
      'you',
      'agent',
      'agent'
    ]);
  });

  it('keeps a ticket id, drops anything else, and strips bold marks', () => {
    const all = activityRows(feed, 3);
    expect(all.map((r) => r.ticket)).toEqual(['COD-2', null, 'COD-1']);
    expect(all[2]?.text).toBe('moved it');
  });

  it('is empty before the table loads', () => {
    expect(activityRows(null, 5)).toEqual([]);
  });
});

describe('needsRows, the gaps', () => {
  const rows = (audit: QueueGap[]) => {
    const state = filled();
    state.data.runs = runs(view({ audit }));
    return needsRows(model(state, NOW), state.details, NOW);
  };

  it('carries a gap row its fix command and ticket, and cleanup all its tickets', () => {
    const r = rows([
      gap('COD-898', 'stale-claim', {
        fix: 'Start `cdwr agent attend COD-898`. It clears the stale claim'
      }),
      gap('COD-801', 'label-on-closed'),
      gap('COD-802', 'label-on-closed')
    ]);
    expect(r.find((x) => x.kind === 'gap')?.gap).toEqual({
      command: 'cdwr agent attend COD-898',
      tickets: [{ id: 'COD-898', title: expect.any(String) }]
    });
    expect(
      r.find((x) => x.kind === 'cleanup')?.gap?.tickets.map((t) => t.id)
    ).toEqual(['COD-801', 'COD-802']);
  });

  it('has a null command for a fix without a code span, and no gap for other rows', () => {
    const r = rows([gap('COD-898', 'stale-claim')]);
    expect(r.find((x) => x.kind === 'gap')?.gap?.command).toBeNull();
    for (const x of r.filter((x) => x.kind !== 'gap' && x.kind !== 'cleanup'))
      expect(x.gap).toBeNull();
  });
});
