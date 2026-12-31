import { describe, expect, it } from 'vitest';

import {
  BEHIND,
  type Json,
  KS_VININFO_RUN,
  LATEST,
  MAIN,
  NOW,
  OLDER,
  backupState,
  deployApp,
  deployRun,
  domain,
  driftFinding,
  driftState,
  flag,
  flyApp,
  freshIssue,
  health,
  ksVininfoRows,
  machine,
  mailApp,
  minutesAgo,
  sentry,
  shared,
  sharedMail,
  showcaseState,
  tenant,
  tenantMail,
  topIssue
} from './fixtures';
import { parseTenantRow } from './model';
import {
  ERRORS_FACTOR,
  ERRORS_MIN,
  allProblems,
  problemsOf,
  sentryIssueUrl
} from './problems';
import { statusOf } from './status';

const tenantProblems = (over: Parameters<typeof tenant>[1] = {}) =>
  problemsOf(parseTenantRow(tenant('acme', over)));

const sharedProblems = (over: Parameters<typeof shared>[0] = {}) =>
  problemsOf(parseTenantRow(shared(over)));

const spike = (count24h: number, count7d: number, open24h = count24h) =>
  tenantProblems({ sentry: sentry({ count24h, count7d, open24h }) });

describe('down', () => {
  it('is raised once per app whose health is read and not ok', () => {
    const found = tenantProblems({
      apps: [
        flyApp('cdwr-cms-acme', 'cms', {
          health: { ok: false, status: 503, ms: 80 }
        }),
        flyApp('cdwr-headless-acme', 'headless', {
          health: { ok: false, status: null, ms: 10000 }
        })
      ]
    });
    expect(found.map((p) => [p.key, p.severity, p.kind])).toEqual([
      ['acme:down:cdwr-cms-acme', 'down', 'down'],
      ['acme:down:cdwr-headless-acme', 'down', 'down']
    ]);
    expect(found[0].evidence).toEqual(['Health check answered 503']);
    expect(found[1].evidence).toEqual(['No answer within 10 s']);
    expect(found[0].threshold).toContain('10 s');
  });

  it('is raised for a 2xx answer that is not 200', () => {
    const found = tenantProblems({
      apps: [
        flyApp('cdwr-cms-acme', 'cms', {
          health: { ok: true, status: 204, ms: 80 }
        })
      ]
    });
    expect(found.map((p) => p.key)).toEqual(['acme:down:cdwr-cms-acme']);
    expect(found[0].evidence).toEqual(['Health check answered 204']);
  });

  it('is raised for an app with no machine at all', () => {
    const found = tenantProblems({
      apps: [flyApp('cdwr-cms-acme', 'cms', { machines: [] })]
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: 'acme:down:cdwr-cms-acme',
      severity: 'down',
      title: 'cdwr-cms-acme has no machine'
    });
  });

  it('is not raised for suspended or stopped machines, an unread app or an unread health', () => {
    expect(
      tenantProblems({
        apps: [
          flyApp('a', 'cms', {
            machines: [
              machine({ state: 'suspended' }),
              machine({ id: 'm2', state: 'stopped' })
            ]
          }),
          flyApp('b', 'cms', { machines: null, health: null })
        ]
      })
    ).toEqual([]);
  });

  it("is raised for a started machine failing its Fly check, with Fly's reason as evidence", () => {
    const found = tenantProblems({
      apps: [
        flyApp('cdwr-cms-acme', 'cms', {
          health: health({
            ok: false,
            status: null,
            ms: null,
            reason: 'Machine 1 fails its check servicecheck-00'
          })
        })
      ]
    });
    expect(found.map((p) => p.key)).toEqual(['acme:down:cdwr-cms-acme']);
    expect(found[0].evidence).toEqual([
      'Machine 1 fails its check servicecheck-00'
    ]);
  });

  it('is raised for a failed nightly request, with the request as evidence', () => {
    const at = '2026-11-15T01:40:00.000Z';
    const found = problemsOf(
      parseTenantRow(
        tenant('acme', {
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              health: health({
                ok: false,
                status: 502,
                ms: 90,
                probe: { ok: false, status: 502, ms: 90, at }
              })
            }),
            flyApp('cdwr-headless-acme', 'headless', {
              health: health({
                ok: false,
                status: null,
                ms: 10000,
                probe: { ok: false, status: null, ms: 10000, at }
              })
            })
          ]
        })
      ),
      null,
      NOW.getTime()
    );
    expect(found.map((p) => p.key)).toEqual([
      'acme:down:cdwr-cms-acme',
      'acme:down:cdwr-headless-acme'
    ]);
    expect(found[0].evidence).toEqual([`The request at ${at} answered 502`]);
    expect(found[1].evidence).toEqual([
      `The request at ${at} got no answer within 10 s`
    ]);
  });

  it('is not raised for an app whose machines are all suspended and asleep', () => {
    const asleep = flyApp('cdwr-cms-acme', 'cms', {
      machines: [
        machine({ state: 'suspended' }),
        machine({ id: 'm2', state: 'suspended' })
      ],
      health: health({ status: null, ms: null, asleep: true })
    });
    expect(tenantProblems({ apps: [asleep] })).toEqual([]);
    expect(
      statusOf(
        parseTenantRow(tenant('acme', { apps: [asleep] })),
        NOW.getTime()
      )
    ).toBe('ok');
  });

  it('gives an app that fails and has no machine one problem', () => {
    expect(
      tenantProblems({
        apps: [
          flyApp('a', 'cms', {
            machines: [],
            health: { ok: false, status: 502, ms: 5 }
          })
        ]
      })
    ).toHaveLength(1);
  });
});

describe('probe-stale', () => {
  const probed = (ageH: number) =>
    flyApp('cdwr-cms-acme', 'cms', {
      health: health({
        probe: {
          ok: true,
          status: 200,
          ms: 80,
          at: new Date(NOW.getTime() - ageH * 36e5).toISOString()
        }
      })
    });
  const stale = (apps: Json[]) =>
    problemsOf(parseTenantRow(tenant('acme', { apps })), null, NOW.getTime());

  it('warns once the last nightly request is over 26 hours old', () => {
    const found = stale([probed(27)]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: 'acme:probe-stale:cdwr-cms-acme',
      kind: 'probe-stale',
      severity: 'warn'
    });
    expect(found[0].evidence[0]).toContain('Last request');
  });

  it('is not raised at 25 hours or for an app never asked', () => {
    expect(stale([probed(25)])).toEqual([]);
    expect(stale([flyApp('cdwr-cms-acme', 'cms')])).toEqual([]);
  });

  it('makes the row warn, not down', () => {
    const row = parseTenantRow(tenant('acme', { apps: [probed(27)] }));
    expect(statusOf(row, NOW.getTime())).toBe('warn');
  });
});

describe('behind', () => {
  it('is raised per app with behind true, naming the commits', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', {
            behind: true,
            machines: [
              machine({ sha: BEHIND }),
              machine({ id: 'm2', sha: BEHIND })
            ]
          }),
          flyApp('b', 'headless', { behind: false }),
          flyApp('c', 'headless', { behind: null })
        ]
      })
    );
    const found = problemsOf(row, MAIN);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: 'acme:behind:a',
      severity: 'warn',
      evidence: ['Machines on bbbbbbb, the newest deploy of main is aaaaaaa']
    });
    expect(found[0].threshold).toContain('newest release tag');
  });

  it('names the versions the machines run and the newest release', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', {
            behind: true,
            latest: LATEST,
            machines: [
              machine({ sha: BEHIND, version: OLDER }),
              machine({ id: 'm2', sha: BEHIND, version: OLDER }),
              machine({ id: 'm3', sha: MAIN, version: LATEST })
            ]
          })
        ]
      })
    );
    expect(problemsOf(row, MAIN)[0].evidence).toEqual([
      `Machines run ${OLDER}, ${LATEST}, the newest release is ${LATEST}`
    ]);
  });
});

describe('cert', () => {
  it('is raised per hostname whose certificate is pending, not an unknown one', () => {
    const found = tenantProblems({
      domains: [
        domain('a.example.com', { certificate: 'Awaiting configuration' }),
        domain('b.example.com', { certificate: 'unknown' }),
        domain('c.example.com', { certificate: 'missing' }),
        domain('d.example.com')
      ]
    });
    expect(found.map((p) => p.key)).toEqual([
      'acme:cert:a.example.com',
      'acme:cert:c.example.com'
    ]);
    expect(found[0].severity).toBe('warn');
  });

  it('covers a host certificate on the shared row', () => {
    const found = sharedProblems({
      domains: [domain('cms.example.com', { certificate: 'Pending' })]
    });
    expect(found.map((p) => p.key)).toEqual(['_shared:cert:cms.example.com']);
  });
});

describe('connections', () => {
  const at = (connections: number, extra: Record<string, unknown> = {}) =>
    sharedProblems({
      db: {
        sizeBytes: null,
        sessions: 20,
        poolerSessions: 3,
        byApplication: {},
        connections,
        limit: 57,
        ...extra
      }
    });

  it('is raised on the shared row from 46 of 57 connections, not at 45', () => {
    expect(at(45)).toEqual([]);
    const found = at(46);
    expect(found.map((p) => p.key)).toEqual(['_shared:connections']);
    expect(found[0].title).toBe('Postgres connections near the limit');
    expect(found[0].evidence).toEqual(['46 of 57 connections in use']);
    expect(found[0].threshold).toContain('46');
    expect(at(57)).toHaveLength(1);
  });

  it('lists the top three applications, largest first, and the peak of the day', () => {
    const found = at(46, {
      byApplication: {
        '(none)': 2,
        Supavisor: 8,
        postgres: 30,
        postgrest: 1,
        'pg_cron scheduler': 5
      },
      peak: { connections: 50, at: '2026-10-29T08:15:00.000Z' }
    });
    expect(found[0].evidence).toEqual([
      '46 of 57 connections in use',
      'postgres 30, Supavisor 8, pg_cron scheduler 5',
      'peak today 50 at 08:15 UTC'
    ]);
  });

  it('is not raised on a row written before the limit was read', () => {
    expect(
      sharedProblems({
        db: { sizeBytes: null, sessions: 14, byApplication: {} }
      })
    ).toEqual([]);
    expect(
      sharedProblems({
        db: {
          sizeBytes: null,
          sessions: 14,
          poolerSessions: 13,
          byApplication: {},
          connections: 50
        }
      })
    ).toEqual([]);
  });
});

describe('errors', () => {
  it('needs 10 events in 24 hours: 9 is not a spike, 10 against no average is', () => {
    expect(spike(ERRORS_MIN - 1, ERRORS_MIN - 1)).toEqual([]);
    expect(spike(ERRORS_MIN, ERRORS_MIN)).toHaveLength(1);
  });

  it('needs three times the average of the six days before', () => {
    // average (60 - 30) / 6 = 5: 15 is exactly 3x
    expect(spike(15 - 1, 14 + 30)).toEqual([]);
    expect(spike(15, 15 + 30)).toHaveLength(1);
    expect(ERRORS_FACTOR).toBe(3);
  });

  it('qualifies any count of 10 or more when the average is 0', () => {
    expect(spike(40, 40)).toHaveLength(1);
  });

  it.each([
    { name: 'a high total with nothing open', args: [60, 60, 0], warns: false },
    {
      name: 'a total below the minimum, all open',
      args: [9, 9, 9],
      warns: false
    },
    {
      name: 'open over the threshold, whatever the total',
      args: [500, 500, 12],
      warns: true
    },
    { name: 'no average, 10 open', args: [10, 10, 10], warns: true },
    { name: 'no average, 9 open', args: [40, 40, 9], warns: false },
    { name: 'open below 3x the average', args: [60, 90, 14], warns: false }
  ] as const)('judges the open count: $name', ({ args, warns }) => {
    expect(spike(...args)).toHaveLength(warns ? 1 : 0);
  });

  it('falls back on the total for a row without an open count', () => {
    const row = (count24h: number) =>
      tenantProblems({
        sentry: sentry({ count24h, count7d: count24h, open24h: null })
      });
    expect(row(10)).toHaveLength(1);
    expect(row(9)).toEqual([]);
    expect(row(10)[0].evidence[0]).toContain('open count not read yet');
    expect(row(10)[0].title).toBe('Error spike: 10 in 24 hours');
  });

  it('shows the total and the open count in the evidence and the title', () => {
    const [p] = spike(40, 40, 12);
    expect(p.title).toBe('Error spike: 12 open in 24 hours');
    expect(p.evidence[0]).toBe(
      '24 h: 40 events, 12 open, against a daily average of 0 over the six days before'
    );
    expect(p.threshold).toContain('open (unresolved)');
  });

  it('carries the top issue in its evidence and the thresholds in its text', () => {
    const [p] = tenantProblems({
      sentry: sentry({
        count24h: 31,
        open24h: 31,
        count7d: 31,
        top: topIssue()
      })
    });
    expect(p.key).toBe('acme:errors');
    expect(p.evidence).toContain(
      'CMS-4F · error · 31× · TypeError: x is undefined'
    );
    expect(p.threshold).toContain('10');
    expect(p.threshold).toContain('3 times');
  });

  it('links an issue by its short id in the org', () => {
    expect(sentryIssueUrl('cdwr', 'CMS-4F')).toBe(
      'https://cdwr.sentry.io/issues/?query=CMS-4F'
    );
  });

  it('is not raised without a sentry read', () => {
    expect(tenantProblems()).toEqual([]);
    expect(tenantProblems({ sentry: ['x'] })).toEqual([]);
  });
});

describe('new-issue', () => {
  const found = (fresh: Json) =>
    tenantProblems({ sentry: sentry({ fresh }) }).filter(
      (p) => p.kind === 'new-issue'
    );

  it('is raised once per new issue, keyed by its short id, as a warn', () => {
    const problems = found([
      freshIssue(),
      freshIssue({ shortId: 'CMS-13', level: 'warning' })
    ]);
    expect(problems.map((p) => [p.key, p.severity, p.row])).toEqual([
      ['acme:new-issue:CMS-12', 'warn', 'acme'],
      ['acme:new-issue:CMS-13', 'warn', 'acme']
    ]);
    expect(problems[0].evidence[0]).toContain('CMS-12');
    expect(problems[0].evidence[0]).toContain('error');
    expect(problems[0].evidence[0]).toContain('TypeError: x is undefined');
    expect(problems[0].evidence[0]).toContain('2026-11-22T09:30:00Z');
    expect(problems[0].threshold).toContain('last 24 hours');
    expect(problems[0].actions).toHaveLength(2);
  });

  it('carries the issue as its ref, with the Sentry url', () => {
    const [problem] = found([freshIssue()]);
    expect(problem?.ref).toEqual({
      shortId: 'CMS-12',
      level: 'error',
      url: 'https://cdwr.sentry.io/issues/?query=CMS-12'
    });
  });

  it('is not raised without new issues or without a read of them', () => {
    expect(found([])).toEqual([]);
    expect(found(undefined)).toEqual([]);
    expect(tenantProblems()).toEqual([]);
  });

  it('keys the shared row by its own key', () => {
    const problems = problemsOf(
      parseTenantRow(shared({ sentry: sentry({ fresh: [freshIssue()] }) }))
    );
    expect(problems.map((p) => p.key)).toContain('_shared:new-issue:CMS-12');
  });

  it('sorts after the errors of the same row', () => {
    const all = allProblems([
      {
        row: parseTenantRow(
          tenant('acme', {
            sentry: sentry({
              count24h: 30,
              open24h: 30,
              count7d: 30,
              fresh: [freshIssue()]
            })
          })
        )
      }
    ]);
    expect(all.map((p) => p.kind)).toEqual(['errors', 'new-issue']);
  });
});

describe('deploy', () => {
  it('is raised on the shared row for a failed deploy job, not for a skipped one', () => {
    const at = (conclusion: string) =>
      sharedProblems({ deploy: deployRun({ conclusion }) });
    const found = at('failure');
    expect(found.map((p) => p.key)).toEqual(['_shared:deploy']);
    expect(found[0].evidence[0]).toContain('4242');
    expect(found[0].evidence[0]).toContain('aaaaaaa');
    expect(at('skipped')).toEqual([]);
    expect(at('success')).toEqual([]);
    expect(at('cancelled')).toEqual([]);
    expect(at('none')).toEqual([]);
  });

  it('clears with the next run: the column holds the newest one', () => {
    expect(
      sharedProblems({ deploy: deployRun({ runId: 1, conclusion: 'failure' }) })
    ).toHaveLength(1);
    expect(
      sharedProblems({ deploy: deployRun({ runId: 2, conclusion: 'success' }) })
    ).toEqual([]);
  });

  it('reads a malformed column as no deploy', () => {
    expect(sharedProblems({ deploy: { conclusion: 'failure' } })).toEqual([]);
    expect(sharedProblems({ deploy: 'failure' })).toEqual([]);
  });
});

describe('deploy per app', () => {
  const run = (apps: Json[], extra: Record<string, Json> = {}) =>
    allProblems(
      [
        shared({
          deploy: deployRun({ conclusion: 'failure', apps, ...extra })
        }),
        tenant('acme'),
        tenant('ks-vininfo')
      ].map((r) => ({ row: parseTenantRow(r) })),
      NOW.getTime()
    );
  const failed = (over: Record<string, Json> = {}) =>
    deployApp({
      name: 'cms (ks-vininfo)',
      app: 'cdwr-cms-ks-vininfo',
      tenant: 'ks-vininfo',
      row: 'ks-vininfo',
      outcome: 'failed',
      failureClass: 'transient',
      stillServing: true,
      ...over
    });

  it('run 51864122801: one deploy-behind on the tenant, nothing on _shared', () => {
    const found = allProblems(
      ksVininfoRows().map((r) => ({ row: parseTenantRow(r) })),
      NOW.getTime()
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      row: 'ks-vininfo',
      kind: 'deploy-behind',
      key: 'ks-vininfo:deploy-behind',
      severity: 'warn',
      run: { runId: KS_VININFO_RUN }
    });
    expect(found[0].actions[0]).toBe('Rerun failed jobs');
    expect(found[0].evidence.join(' ')).toContain('Still serving');
    expect(found.some((p) => p.row === '_shared')).toBe(false);
  });

  it('keeps a run with no apps as one _shared deploy, now with its run', () => {
    const found = run([]);
    expect(found.map((p) => p.key)).toEqual(['_shared:deploy']);
    expect(found[0].run).toEqual({
      runId: 4242,
      url: 'https://github.com/codeware/cdwr/actions/runs/4242'
    });
  });

  it('puts a failure with apps but none failed on _shared', () => {
    expect(run([deployApp()]).map((p) => p.key)).toEqual(['_shared:deploy']);
  });

  it('puts a failed host app on _shared', () => {
    const found = run([
      failed({ name: 'cms', app: 'cdwr-cms', tenant: null, row: '_shared' })
    ]);
    expect(found.map((p) => p.key)).toEqual(['_shared:deploy-behind']);
  });

  it('puts a failed app that could not be placed on _shared', () => {
    const found = run([failed({ row: null, stillServing: null })]);
    expect(found.map((p) => p.key)).toEqual(['_shared:deploy']);
  });

  it.each([false, null])(
    'raises deploy on the tenant for an app that is not serving (%s)',
    (stillServing) => {
      const found = run([failed({ stillServing })]);
      expect(found.map((p) => p.key)).toEqual(['ks-vininfo:deploy']);
      expect(found[0].kind).toBe('deploy');
      expect(found[0].run?.runId).toBe(4242);
    }
  );

  it('names the error and the fix for a needs-fix failure', () => {
    const found = run([
      failed({
        failureClass: 'needs-fix',
        errorLine: 'Error: migration 2026 failed',
        stillServing: false
      })
    ]);
    expect(found[0].evidence.join('\n')).toContain(
      'cdwr-cms-ks-vininfo: Error: migration 2026 failed'
    );
    expect(found[0].actions).toEqual([
      'Open the run',
      'Fix the failing job and rerun it'
    ]);
  });
});

describe('backup', () => {
  const at = (backup: Json) =>
    problemsOf(parseTenantRow(shared({ backup })), null, NOW.getTime());

  it('is not raised for no backup, a fresh one, or one at the limit', () => {
    expect(at({})).toEqual([]);
    expect(at(backupState(10))).toEqual([]);
    expect(at(backupState(26))).toEqual([]);
  });

  it('warns on the shared row once the newest dump is over 26 hours old', () => {
    const found = at(backupState(27));
    expect(found.map((p) => [p.key, p.kind, p.severity])).toEqual([
      ['_shared:backup', 'backup', 'warn']
    ]);
    expect(found[0].title).toBe('The newest database backup is 27 h old');
    expect(found[0].evidence).toEqual([
      'Newest dump cms-production-2026-11-15T02-05-11, 2026-11-14T09:00:00.000Z'
    ]);
    expect(found[0].threshold).toContain('26 hours');
  });

  it('warns when there is a backup state but no dump yet', () => {
    const found = at({ newest: null, newestAt: null, count: 0, bytes: null });
    expect(found[0].title).toBe('No database backup on the NUC yet');
  });

  it('does not count a failed last run while the newest dump is fresh', () => {
    expect(
      at(
        backupState(10, {
          lastRun: { at: minutesAgo(5), ok: false, error: 'pg_dump failed' }
        })
      )
    ).toEqual([]);
  });

  it('names the failed last run in the evidence when stale', () => {
    const [p] = at(
      backupState(30, {
        lastRun: {
          at: '2026-11-15T02:00:00.000Z',
          ok: false,
          error: 'disk full'
        }
      })
    );
    expect(p.evidence).toContain(
      'Last run 2026-11-15T02:00:00.000Z failed: disk full'
    );
  });

  it('is never raised on a tenant row', () => {
    expect(
      problemsOf(
        parseTenantRow(tenant('acme', { backup: backupState(40) })),
        null,
        NOW.getTime()
      )
    ).toEqual([]);
  });
});

describe('showcase', () => {
  const at = (showcase: Json, key = 'acme') =>
    problemsOf(parseTenantRow(tenant(key, { showcase })), null, NOW.getTime());

  it('warns when the last reset failed', () => {
    const found = at(showcaseState(3, 'failed: db locked'));
    expect(found.map((p) => [p.key, p.kind, p.severity])).toEqual([
      ['acme:showcase', 'showcase', 'warn']
    ]);
    expect(found[0].title).toBe('Showcase reset failed');
    expect(found[0].evidence).toEqual([
      'Last tried 2026-11-15T09:00:00.000Z; the reason is on the tenant (showcaseResetOutcome) and in the cms logs'
    ]);
    expect(found[0].actions).toEqual([
      'Read the cms logs around 03:30 for [resetShowcases]',
      'Run `cdwr tenant reset-showcase --env production --tenant acme` by hand'
    ]);
  });

  it('warns when the last reset is over 26 hours old', () => {
    const found = at(showcaseState(27));
    expect(found[0].title).toBe('Showcase not reset for 27 h');
    expect(found[0].evidence).toEqual(['Last reset 2026-11-14T09:00:00.000Z']);
    expect(found[0].threshold).toContain('26 hours');
  });

  it('reports a failure first, even when the time is recent', () => {
    expect(at(showcaseState(30, 'failed: x'))[0].title).toBe(
      'Showcase reset failed'
    );
  });

  it('is not raised for a fresh reset, one at the limit, or one never done', () => {
    expect(at(showcaseState(2))).toEqual([]);
    expect(at(showcaseState(26))).toEqual([]);
    expect(at({ resetAt: null, outcome: null })).toEqual([]);
    expect(at({})).toEqual([]);
  });

  it('is not raised on a tenant that is not a showcase', () => {
    expect(
      problemsOf(parseTenantRow(tenant('acme')), null, NOW.getTime())
    ).toEqual([]);
  });
});

describe('mail', () => {
  const own = (address: string) => ({
    kind: 'own',
    address,
    domain: address.split('@')[1]
  });
  const at = (mail: Json, over: Parameters<typeof tenant>[1] = {}) =>
    problemsOf(
      parseTenantRow(tenant('acme', { mail, ...over })),
      null,
      NOW.getTime()
    );
  const keys = (found: { key: string }[]) => found.map((p) => p.key);

  it('is not raised for a row never written or a healthy one', () => {
    expect(at({})).toEqual([]);
    expect(at(tenantMail())).toEqual([]);
    expect(at(tenantMail({ sender: own('info@acme.example.com') }))).toEqual(
      []
    );
  });

  it('warns when the app has email disabled', () => {
    const found = at(
      tenantMail({ app: mailApp('cdwr-cms-acme', { enabled: false }) })
    );
    expect(found.map((p) => [p.key, p.kind, p.severity])).toEqual([
      ['acme:mail:disabled', 'mail', 'warn']
    ]);
    expect(found[0].title).toBe('Email is disabled on cdwr-cms-acme');
  });

  it('warns when an own sender is off the tenant domains, not for a parent or the default', () => {
    expect(
      keys(at(tenantMail({ sender: own('x@other.example.org') })))
    ).toEqual(['acme:mail:sender']);
    // The tenant's domain is acme.example.com: its parent and itself are fine, any case
    expect(at(tenantMail({ sender: own('x@example.com') }))).toEqual([]);
    expect(at(tenantMail({ sender: own('x@ACME.Example.com') }))).toEqual([]);
    // A suffix that is not a parent label
    expect(keys(at(tenantMail({ sender: own('x@me.example.com') })))).toEqual([
      'acme:mail:sender'
    ]);
  });

  it('warns when the last failure is newer than the last success, or there is no success', () => {
    const failing = (over: Record<string, Json>) =>
      at(tenantMail({ app: mailApp('cdwr-cms-acme', over) }));
    const found = failing({
      lastFailureAt: minutesAgo(5),
      lastFailureCode: 'EAUTH'
    });
    expect(keys(found)).toEqual(['acme:mail:failing']);
    expect(found[0].evidence[0]).toContain('EAUTH');
    expect(
      keys(failing({ lastFailureAt: minutesAgo(5), lastSuccessAt: null }))
    ).toEqual(['acme:mail:failing']);
    expect(failing({ lastFailureAt: minutesAgo(30) })).toEqual([]);
  });

  it('warns on the shared row from 240 of 300 sends, not at 239', () => {
    const on = (total: number) =>
      problemsOf(
        parseTenantRow(shared({ mail: sharedMail(total) })),
        null,
        NOW.getTime()
      );
    expect(on(239)).toEqual([]);
    const found = on(240);
    expect(found.map((p) => [p.key, p.kind, p.severity])).toEqual([
      ['_shared:mail:limit', 'mail', 'warn']
    ]);
    expect(found[0].evidence).toEqual([
      '240 of 300 sent today (2026-11-15 UTC)'
    ]);
  });
});

describe('drift', () => {
  const at = (drift: Json) =>
    problemsOf(parseTenantRow(shared({ drift })), null, NOW.getTime());

  it('is not raised when the sweep never ran or found nothing', () => {
    expect(at({})).toEqual([]);
    expect(at(driftState([]))).toEqual([]);
  });

  it('raises one warn card per finding on the shared row', () => {
    const found = at(
      driftState([
        driftFinding(),
        driftFinding({
          key: 'pending-app:cdwr-headless-moon',
          rule: 'pending-app',
          subject: 'cdwr-headless-moon',
          message: 'cdwr-headless-moon was pending in two sweeps in a row',
          fix: 'fly status --app cdwr-headless-moon'
        })
      ])
    );
    expect(found.map((p) => [p.key, p.kind, p.severity])).toEqual([
      ['_shared:drift:orphan-app:cdwr-cms-pr-12', 'drift', 'warn'],
      ['_shared:drift:pending-app:cdwr-headless-moon', 'drift', 'warn']
    ]);
    expect(found[0].title).toBe(
      'Preview app cdwr-cms-pr-12 outlived its closed pull request 12'
    );
    expect(found[0].evidence).toEqual([
      'Rule orphan-app on cdwr-cms-pr-12, swept 2026-11-15T03:10:00.000Z'
    ]);
    expect(found[0].actions).toEqual(['fly apps destroy cdwr-cms-pr-12 --yes']);
  });

  it('shows a fix that is a sentence as written', () => {
    const [p] = at(
      driftState([
        driftFinding({
          key: 'pending-app:cdwr-cms-pr-3',
          rule: 'pending-app',
          subject: 'cdwr-cms-pr-3',
          message: 'cdwr-cms-pr-3 has been pending since the last sweep',
          fix: 'wait for the next deploy, then read the app status'
        })
      ])
    );
    expect(p.actions).toEqual([
      'wait for the next deploy, then read the app status'
    ]);
  });

  it('raises no card for a rule it could not check', () => {
    expect(
      at(
        driftState([], {
          unchecked: [
            { rule: 'orphan-database', reason: 'no pg-preview access' }
          ]
        })
      )
    ).toEqual([]);
  });

  it('adds a stale card once the last sweep is over 26 hours old, keeping its findings', () => {
    const found = at(driftState([driftFinding()], { at: minutesAgo(27 * 60) }));
    expect(found.map((p) => p.key)).toEqual([
      '_shared:drift:stale',
      '_shared:drift:orphan-app:cdwr-cms-pr-12'
    ]);
    expect(found[0].title).toBe('The last platform sweep is 27 h old');
    expect(at(driftState([], { at: minutesAgo(26 * 60) }))).toEqual([]);
    expect(at(driftState([], { at: 'x' }))[0].title).toBe(
      'The last platform sweep has no time'
    );
  });

  it('is never raised on a tenant row', () => {
    expect(
      problemsOf(
        parseTenantRow(tenant('acme', { drift: driftState() })),
        null,
        NOW.getTime()
      )
    ).toEqual([]);
  });
});

describe('no-app', () => {
  const headlessOnly = [flyApp('cdwr-headless-acme', 'headless')];

  it('is raised when a production switch is on and Fly has no app of that kind', () => {
    const found = tenantProblems({ apps: headlessOnly });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: 'acme:no-app:cms',
      row: 'acme',
      kind: 'no-app',
      severity: 'warn',
      title: 'Deploy switch on for cms, no app on Fly'
    });
  });

  it('is not raised when an app of that kind is on Fly', () => {
    expect(tenantProblems({ switches: [flag('acme', 'on')] })).toEqual([]);
  });

  it('is not raised when Fly was not read', () => {
    expect(
      tenantProblems({ apps: [], errors: { fly: 'fly offline' } })
    ).toEqual([]);
  });

  it("is raised when only another app's read failed", () => {
    const found = tenantProblems({
      apps: headlessOnly,
      errors: { fly: 'cdwr-headless-acme: timeout' }
    });
    expect(found.map((p) => p.key)).toEqual(['acme:no-app:cms']);
  });

  it('is not raised when the switch is off', () => {
    expect(
      tenantProblems({ apps: headlessOnly, switches: [flag('acme', 'off')] })
    ).toEqual([]);
  });

  it('is not raised for a preview switch', () => {
    expect(
      tenantProblems({
        apps: headlessOnly,
        switches: [
          { ...(flag('acme', 'on') as object), environment: 'preview' }
        ]
      })
    ).toEqual([]);
  });

  it('is not raised for the shared row', () => {
    expect(sharedProblems({ apps: [], switches: [flag(null, 'on')] })).toEqual(
      []
    );
  });
});

describe('allProblems', () => {
  const entries = () =>
    [
      tenant('zed', {
        apps: [flyApp('cdwr-cms-zed', 'cms', { behind: true })],
        domains: [domain('z.example.com', { certificate: 'pending' })]
      }),
      tenant('acme', {
        apps: [flyApp('cdwr-cms-acme', 'cms', { machines: [] })]
      }),
      shared({
        db: {
          sizeBytes: null,
          sessions: 16,
          poolerSessions: 13,
          byApplication: {},
          connections: 50,
          limit: 57
        },
        deploy: deployRun({ conclusion: 'failure' })
      }),
      tenant('mid', {
        apps: [
          flyApp('cdwr-cms-mid', 'cms', {
            health: { ok: false, status: 500, ms: 1 }
          })
        ]
      })
    ].map((r) => ({ row: parseTenantRow(r) }));

  it('puts down before warn, then _shared first, then rows by key, then kinds', () => {
    expect(allProblems(entries()).map((p) => p.key)).toEqual([
      'acme:down:cdwr-cms-acme',
      'mid:down:cdwr-cms-mid',
      '_shared:connections',
      '_shared:deploy',
      'zed:behind:cdwr-cms-zed',
      'zed:cert:z.example.com'
    ]);
  });

  it('is empty for a healthy platform', () => {
    expect(
      allProblems(
        [tenant('acme'), shared()].map((r) => ({ row: parseTenantRow(r) }))
      )
    ).toEqual([]);
  });

  it('gives the behind evidence the shared row deploy commit', () => {
    const found = allProblems(
      [
        shared({ deploy: deployRun({ sha: 'c'.repeat(40) }) }),
        tenant('acme', {
          apps: [flyApp('cdwr-cms-acme', 'cms', { behind: true })]
        })
      ].map((r) => ({ row: parseTenantRow(r) }))
    );
    expect(found[0].evidence[0]).toContain('newest deploy of main is ccccccc');
  });
});

describe('preview apps', () => {
  const preview = flyApp('cdwr-cms-pr-12-acme', 'cms', {
    preview: 12,
    behind: null,
    health: { ok: false, status: null, ms: null, reason: 'Machine m1 failed' },
    machines: null
  });
  const row = parseTenantRow(
    tenant('acme', {
      apps: [flyApp('cdwr-cms-acme', 'cms'), preview]
    })
  );

  it('are held apart from the production apps', () => {
    expect(row.apps.map((a) => a.app)).toEqual(['cdwr-cms-acme']);
    expect(row.previews.map((a) => [a.app, a.preview])).toEqual([
      ['cdwr-cms-pr-12-acme', 12]
    ]);
  });

  it('raise no problem when their read failed and was noted under previews', () => {
    const noted = parseTenantRow(
      tenant('acme', {
        apps: [flyApp('cdwr-cms-acme', 'cms'), preview],
        errors: { previews: 'cdwr-cms-pr-12-acme: no answer in 20000 ms' }
      })
    );
    const clean = parseTenantRow(
      tenant('acme', { apps: [flyApp('cdwr-cms-acme', 'cms')] })
    );
    expect(allProblems([{ row: noted }], NOW.getTime())).toEqual([]);
    expect(statusOf(noted, NOW.getTime())).toBe(statusOf(clean, NOW.getTime()));
  });

  it('raise no problem and leave the status alone, however they fail', () => {
    const without = parseTenantRow(
      tenant('acme', { apps: [flyApp('cdwr-cms-acme', 'cms')] })
    );
    expect(allProblems([{ row }], NOW.getTime())).toEqual(
      allProblems([{ row: without }], NOW.getTime())
    );
    expect(statusOf(row, NOW.getTime())).toBe(statusOf(without, NOW.getTime()));
  });
});
