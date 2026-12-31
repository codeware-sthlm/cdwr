import {
  SHARED_KEY,
  parseTenantRow,
  problemsOf
} from '@codeware/shared/util/platform-problems';
import { describe, expect, it } from 'vitest';

import {
  MAIN,
  NOW,
  domain,
  flag,
  flyApp,
  freshIssue,
  ksVininfoRows,
  machine,
  minutesAgo,
  payload,
  sentry,
  shared,
  tenant,
  topIssue
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import type { SentryClosed, SentryRow } from '../model';

import { RUN_51864122801, deployAppResult, deployRun } from './fixtures';
import type { Motion } from './overview';
import {
  degradedWhy,
  deployAppRows,
  deployRows,
  deployRunOf,
  driftRows,
  previewRows,
  previewsUnread,
  problemLink,
  problemRows,
  sitePane,
  siteRows,
  sitesCounts
} from './sites';

describe('problemLink', () => {
  it('opens the new issue of a new-issue problem in Sentry', () => {
    const row = parseTenantRow(
      tenant('acme', {
        sentry: sentry({
          fresh: [freshIssue(), freshIssue({ shortId: 'CMS-13' })]
        })
      })
    );
    const [first, second] = problemsOf(row);
    expect(first && problemLink(first, row)).toEqual({
      href: 'https://cdwr.sentry.io/issues/?query=CMS-12',
      text: 'Open CMS-12 in Sentry'
    });
    expect(second && problemLink(second, row)).toEqual({
      href: 'https://cdwr.sentry.io/issues/?query=CMS-13',
      text: 'Open CMS-13 in Sentry'
    });
  });

  it("opens the run of a tenant row's deploy-behind problem", () => {
    const v = tenantsView(payload(ksVininfoRows()), NOW);
    if (v.kind !== 'ready') throw new Error('not ready');
    const entry = v.tenants.find((t) => t.row.key === 'ks-vininfo');
    const problem = v.problems.find((p) => p.row === 'ks-vininfo');
    expect(problem?.kind).toBe('deploy-behind');
    expect(entry && problem && problemLink(problem, entry.row)).toEqual({
      href: 'https://github.com/codeware/cdwr/actions/runs/51864122801',
      text: 'Open run 51864122801'
    });
  });

  it('gives a problem with no run no run link', () => {
    const row = parseTenantRow(tenant('acme'));
    const problem = {
      key: 'acme:deploy',
      row: 'acme',
      kind: 'deploy' as const,
      severity: 'warn' as const,
      title: 't',
      evidence: [],
      threshold: 't',
      actions: []
    };
    expect(problemLink(problem, row)).toBeNull();
  });
});

const view = (...rows: Parameters<typeof payload>[0]) =>
  tenantsView(payload(rows), NOW);

const deploy: Motion = {
  kind: 'deploy',
  label: 'Deploying a164f2a',
  since: NOW.getTime() - 100_000,
  sha: 'a164f2a'
};
const restart: Motion = {
  kind: 'restart',
  label: 'Restarting cdwr-cms-acme',
  since: NOW.getTime() - 40_000,
  app: 'cdwr-cms-acme'
};

describe('siteRows', () => {
  it('is empty before the rows arrive', () => {
    expect(siteRows({ kind: 'loading' }, [], [], [])).toEqual([]);
    expect(siteRows({ kind: 'empty' }, [], [], [])).toEqual([]);
  });

  it('lists the tenants by slug and the shared row last', () => {
    const rows = siteRows(view(shared(), tenant('b'), tenant('a')), [], [], []);
    expect(rows.map((r) => r.key)).toEqual(['a', 'b', SHARED_KEY]);
    expect(rows[2].name).toBe('Shared');
    expect(rows[0]).toMatchObject({
      name: 'A',
      apps: ['cdwr-cms-a', 'cdwr-headless-a'],
      state: 'up',
      cms: { text: '1 machine', tone: 'ok' },
      headless: { text: '1 machine', tone: 'ok' },
      cert: { state: 'ok', pending: 0 },
      gate: null
    });
  });

  it.each([
    [
      'down when a health check fails',
      tenant('a', {
        apps: [
          flyApp('cdwr-cms-a', 'cms', {
            health: { ok: false, status: 502, ms: 9 }
          })
        ]
      }),
      [],
      'down'
    ],
    [
      'degraded with a certificate not ready',
      tenant('a', {
        domains: [domain('a.example.com', { certificate: 'Awaiting' })]
      }),
      [],
      'degraded'
    ],
    [
      'off without a deploy switch on',
      tenant('a', { switches: [flag('a', 'off')] }),
      [deploy],
      'off'
    ],
    ['motion while a deploy runs', tenant('a'), [deploy], 'motion'],
    [
      'motion for its own restart',
      tenant('a'),
      [{ ...restart, app: 'cdwr-cms-a' }],
      'motion'
    ],
    ['up for another tenant restart', tenant('a'), [restart], 'up']
  ] as const)('reads %s', (_, row, motions, state) => {
    expect(siteRows(view(row), motions, [], [])[0].state).toBe(state);
  });

  it('keeps a down site down while a deploy is in motion', () => {
    const down = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          health: { ok: false, status: 500, ms: 9 }
        })
      ]
    });
    expect(siteRows(view(down), [deploy], [], [])[0].state).toBe('down');
  });

  it('says asleep for an app whose machines are all suspended, not down or unknown', () => {
    const asleep = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          machines: [machine({ state: 'suspended' })],
          health: {
            ok: true,
            status: null,
            ms: null,
            reason: null,
            asleep: true,
            probe: null
          }
        }),
        flyApp('cdwr-headless-a', 'headless', {
          machines: [machine({ state: 'suspended' })],
          health: null
        })
      ]
    });
    const [row] = siteRows(view(asleep), [], [], []);
    expect(row.state).toBe('up');
    expect(row.cms).toEqual({ text: 'asleep', tone: 'muted' });
    expect(row.headless).toEqual({ text: 'suspended', tone: 'muted' });
  });

  it('says updating for the app a motion touches', () => {
    const [row] = siteRows(view(tenant('a')), [deploy], [], []);
    expect(row.cms?.text).toBe('updating');
    expect(row.version).toMatchObject({ sha: 'aaaaaaa', to: 'a164f2a' });
  });

  it('marks an app updating only where its own deploy switch is on', () => {
    const [row] = siteRows(view(tenant('a')), [deploy], [], []);
    expect(row.cms?.text).toBe('updating');
    const both = tenant('a', {
      switches: [flag('a', 'on', 'cms'), flag('a', 'off', 'headless')]
    });
    const [mixed] = siteRows(view(both), [deploy], [], []);
    expect(mixed.cms?.text).toBe('updating');
    expect(mixed.headless?.text).toBe('1 machine');
    expect(mixed.state).toBe('motion');
    const headlessOnly = tenant('a', {
      switches: [flag('a', 'off', 'cms'), flag('a', 'on', 'headless')]
    });
    const [other] = siteRows(view(headlessOnly), [deploy], [], []);
    expect(other.cms?.text).toBe('1 machine');
    expect(other.headless?.text).toBe('updating');
    expect(other.state).toBe('motion');
  });

  it('shows an outage on an app with no started machine while a deploy runs', () => {
    const stopped = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          machines: [machine({ state: 'stopped' })]
        })
      ]
    });
    expect(siteRows(view(stopped), [deploy], [], [])[0].cms).toEqual({
      text: 'down',
      tone: 'bad'
    });
  });

  it('reads the gate from the apps', () => {
    const gated = (g: boolean | null) =>
      siteRows(
        view(
          tenant('a', { apps: [flyApp('cdwr-cms-a', 'cms', { gated: g })] })
        ),
        [],
        [],
        []
      )[0].gate;
    expect(gated(true)).toBe('closed');
    expect(gated(false)).toBe('open');
    expect(gated(null)).toBeNull();
  });

  it('counts a certificate not ready', () => {
    const [row] = siteRows(
      view(
        tenant('a', {
          domains: [domain('a.example.com', { certificate: 'Awaiting' })]
        })
      ),
      [],
      [],
      []
    );
    expect(row.cert).toEqual({ state: 'pending', pending: 1 });
  });

  it('flags a machine behind', () => {
    const behind = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          behind: true,
          machines: [machine({ sha: 'b'.repeat(40) })]
        })
      ]
    });
    expect(siteRows(view(behind), [], [], [])[0].version).toMatchObject({
      sha: 'bbbbbbb',
      behind: true
    });
  });

  it('has no cms or headless where the site has none', () => {
    const [row] = siteRows(view(shared()), [], [], []);
    expect(row.headless).toBeNull();
  });
});

describe('problemRows and driftRows', () => {
  const down = tenant('a', {
    apps: [
      flyApp('cdwr-cms-a', 'cms', { health: { ok: false, status: 502, ms: 9 } })
    ],
    changed_at: {
      status: minutesAgo(30),
      problems: { 'a:down:cdwr-cms-a': minutesAgo(20) }
    }
  });
  const swept = shared({
    drift: {
      at: minutesAgo(60),
      findings: [
        {
          key: 'orphan-app:cdwr-cms-pr-12',
          rule: 'orphan-app',
          subject: 'cdwr-cms-pr-12',
          message: 'Preview app outlived its PR',
          fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
        }
      ],
      unchecked: []
    }
  });

  it('lists the problems with when they began, leaving the findings to Drift', () => {
    const rows = problemRows(view(down, swept), [], [], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: 'a:down:cdwr-cms-a',
      name: 'A',
      severity: 'down',
      since: NOW.getTime() - 20 * 6e4
    });
  });

  it('links a failed deploy to its run', () => {
    const failed = shared({
      deploy: {
        runId: 4242,
        sha: MAIN,
        conclusion: 'failure',
        url: 'https://github.com/codeware/cdwr/actions/runs/4242',
        at: minutesAgo(10)
      }
    });
    expect(problemRows(view(failed), [], [], [])[0].link).toEqual({
      href: 'https://github.com/codeware/cdwr/actions/runs/4242',
      text: 'Open run 4242'
    });
  });

  it('lists the sweep findings', () => {
    expect(driftRows(view(down, swept))).toEqual([
      expect.objectContaining({
        key: 'orphan-app:cdwr-cms-pr-12',
        subject: 'cdwr-cms-pr-12',
        fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
      })
    ]);
    expect(driftRows(view(down))).toEqual([]);
  });

  it('counts each tab', () => {
    expect(
      sitesCounts({
        sites: siteRows(view(down, swept), [], [], []),
        problems: problemRows(view(down, swept), [], [], []),
        drift: driftRows(view(down, swept)),
        previews: previewRows(view(down, swept))
      })
    ).toEqual({
      sites: 2,
      problems: 1,
      drift: 1,
      deploys: null,
      previews: 0
    });
  });
});

describe('previewsUnread', () => {
  it('is null when every read went through', () => {
    expect(previewsUnread(view(tenant('a'), shared()))).toBeNull();
  });

  it('names a failed preview read, a failed Fly read and unread tenants, once each', () => {
    expect(
      previewsUnread(
        view(
          tenant('a', { apps: [], errors: { fly: 'fly down' } }),
          tenant('b', { apps: [], errors: { fly: 'fly down' } }),
          shared({
            apps: [],
            errors: {
              previews: 'cdwr-cms-pr-1: out of time',
              tenants: 'psql failed',
              fly: 'fly down'
            }
          })
        )
      )
    ).toBe(
      'fly: fly down; previews: cdwr-cms-pr-1: out of time; tenants: psql failed'
    );
  });

  it("does not count a production app's own failed read as unread previews", () => {
    expect(
      previewsUnread(
        view(
          tenant('a', { errors: { fly: 'cdwr-cms-a: not found' } }),
          shared({ errors: { fly: 'cdwr-cms: no answer' } })
        )
      )
    ).toBeNull();
  });

  it('says nothing before the rows arrive', () => {
    expect(previewsUnread({ kind: 'loading' })).toBeNull();
  });
});

const ticket: SentryRow = {
  id: 'COD-9',
  title: 'CMS-4F TypeError: x is undefined',
  url: 'https://linear.app/cdwr/issue/COD-9',
  shortId: 'CMS-4F',
  verdict: 'bug',
  release: null,
  tenant: null,
  sentryUrl: null,
  agent: null,
  snoozed: false,
  todo: ''
};

const closedTicket = (over: Partial<SentryClosed> = {}): SentryClosed => ({
  id: 'COD-7',
  title: 'CMS-4F TypeError: x is undefined',
  url: 'https://linear.app/cdwr/issue/COD-7',
  shortId: 'CMS-4F',
  outcome: 'Done',
  ...over
});

describe('degradedWhy', () => {
  const spike = tenant('a', {
    sentry: sentry({
      count24h: 40,
      open24h: 40,
      count7d: 46,
      top: topIssue()
    }),
    changed_at: {
      status: minutesAgo(30),
      problems: { 'a:errors': minutesAgo(20) }
    }
  });
  const entryOf = (...rows: Parameters<typeof payload>[0]) => {
    const v = tenantsView(payload(rows), NOW);
    if (v.kind !== 'ready') throw new Error('not ready');
    return { v, entry: v.tenants[0] ?? v.shared };
  };

  it('names the error spike, its age and the ticket that holds it', () => {
    const { v, entry } = entryOf(spike);
    expect(entry && degradedWhy(entry, v.problems, [], [ticket], [])).toEqual({
      kind: 'errors',
      why: 'Error spike: 40 open in 24 hours',
      evidence: expect.stringContaining('24 h: 40 events'),
      count: 1,
      since: NOW.getTime() - 20 * 6e4,
      who: {
        kind: 'ticket',
        id: 'COD-9',
        title: ticket.title,
        url: ticket.url
      },
      next: 'Open the issue in Sentry'
    });
  });

  it.each(['Done', 'Canceled'] as const)(
    'says the issue came back after a %s ticket',
    (outcome) => {
      const { v, entry } = entryOf(spike);
      const closed = closedTicket({ outcome });
      expect(
        entry && degradedWhy(entry, v.problems, [], [], [closed])?.who
      ).toEqual({
        kind: 'came-back',
        id: 'COD-7',
        title: closed.title,
        url: closed.url,
        outcome
      });
    }
  );

  it('prefers the open ticket to a closed one', () => {
    const { v, entry } = entryOf(spike);
    expect(
      entry &&
        degradedWhy(entry, v.problems, [], [ticket], [closedTicket()])?.who
    ).toMatchObject({ kind: 'ticket', id: 'COD-9' });
  });

  it('takes the first closed ticket of the issue, the newest, and ignores another issue', () => {
    const { v, entry } = entryOf(spike);
    const closed = [
      closedTicket({ id: 'COD-1', shortId: 'CMS-1' }),
      closedTicket({ id: 'COD-8', outcome: 'Canceled' }),
      closedTicket({ id: 'COD-5' })
    ];
    expect(
      entry && degradedWhy(entry, v.problems, [], [], closed)?.who
    ).toMatchObject({ id: 'COD-8', outcome: 'Canceled' });
  });

  it('has nobody without a ticket, and offers the first action', () => {
    const { v, entry } = entryOf(spike);
    const why = entry && degradedWhy(entry, v.problems, [], [], []);
    expect(why?.who).toEqual({ kind: 'nobody' });
    expect(why?.next).toBe('Open the issue in Sentry');
  });

  it('matches a new issue by its short id', () => {
    const fresh = tenant('a', {
      sentry: sentry({ fresh: [freshIssue({ shortId: 'CMS-4F' })] })
    });
    const { v, entry } = entryOf(fresh);
    const why = entry && degradedWhy(entry, v.problems, [], [ticket], []);
    expect(why).toMatchObject({
      kind: 'new-issue',
      who: { kind: 'ticket', id: 'COD-9' }
    });
    expect(entry && degradedWhy(entry, v.problems, [], [], [])?.who).toEqual({
      kind: 'nobody'
    });
  });

  it('reads the database of the shared row', () => {
    const { v, entry } = entryOf(
      shared({
        db: {
          sizeBytes: null,
          sessions: 20,
          poolerSessions: 3,
          byApplication: {},
          connections: 50,
          limit: 57
        }
      })
    );
    const why = entry && degradedWhy(entry, v.problems, [], [ticket], []);
    expect(why).toMatchObject({
      kind: 'connections',
      who: { kind: 'nobody' },
      next: 'See which application holds the connections'
    });
  });

  it('counts the open problems of the row, the worst first', () => {
    const both = tenant('a', {
      sentry: sentry({
        count24h: 40,
        open24h: 40,
        count7d: 46,
        top: topIssue(),
        fresh: [freshIssue()]
      })
    });
    const { v, entry } = entryOf(both);
    expect(entry && degradedWhy(entry, v.problems, [], [], [])?.count).toBe(2);
  });

  it('falls back to the status change, and has no date without either', () => {
    const fresh = { sentry: sentry({ fresh: [freshIssue()] }) };
    const kept = entryOf(
      tenant('a', {
        ...fresh,
        changed_at: { status: minutesAgo(30), problems: {} }
      })
    );
    expect(
      kept.entry && degradedWhy(kept.entry, kept.v.problems, [], [], [])?.since
    ).toBe(NOW.getTime() - 30 * 6e4);
    const { v, entry } = entryOf(tenant('a', fresh));
    expect(
      entry && degradedWhy(entry, v.problems, [], [], [])?.since
    ).toBeNull();
  });

  it("names a sweep finding when it is the site's only problem", () => {
    const { v, entry } = entryOf(
      shared({
        drift: {
          at: minutesAgo(60),
          findings: [
            {
              key: 'orphan-app:cdwr-cms-pr-12',
              rule: 'orphan-app',
              subject: 'cdwr-cms-pr-12',
              message: 'Preview app outlived its PR',
              fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
            }
          ],
          unchecked: []
        }
      })
    );
    expect(entry && degradedWhy(entry, v.problems, [], [], [])).toMatchObject({
      kind: 'drift',
      why: 'Preview app outlived its PR',
      next: 'fly apps destroy cdwr-cms-pr-12 --yes'
    });
  });

  it('is null while a motion touches the site, and for a site that is up', () => {
    const { v, entry } = entryOf(spike);
    expect(
      entry && degradedWhy(entry, v.problems, [deploy], [], [])
    ).toBeNull();
    const quiet = entryOf(tenant('a'));
    expect(
      quiet.entry && degradedWhy(quiet.entry, quiet.v.problems, [], [], [])
    ).toBeNull();
  });

  it('is carried by the row and the pane', () => {
    const v = view(spike, tenant('b'));
    const [a, b] = siteRows(v, [], [ticket], []);
    expect(a.state).toBe('degraded');
    expect(a.why).toMatchObject({ kind: 'errors', who: { id: 'COD-9' } });
    expect(b.why).toBeNull();
    expect(sitePane(v, 'a', [], null, [ticket], NOW, [])?.why).toEqual(a.why);
    expect(sitePane(v, 'b', [], null, [ticket], NOW, [])?.why).toBeNull();
  });
});

describe('deployRows', () => {
  it('is empty without runs', () => {
    expect(deployRows(null, NOW)).toEqual([]);
  });

  it('lists the newest first with duration and outcome', () => {
    const rows = deployRows(
      [
        deployRun(
          90,
          {
            run_id: 1,
            status: 'completed',
            conclusion: 'success',
            started_at: minutesAgo(100),
            updated_at: minutesAgo(97)
          },
          NOW
        ),
        deployRun(
          2,
          { run_id: 2, status: 'in_progress', started_at: minutesAgo(3) },
          NOW
        ),
        deployRun(
          50,
          {
            run_id: 3,
            status: 'completed',
            conclusion: 'failure',
            started_at: minutesAgo(60),
            updated_at: minutesAgo(55)
          },
          NOW
        )
      ],
      NOW
    );
    expect(rows.map((r) => r.runId)).toEqual([2, 3, 1]);
    expect(rows[0]).toMatchObject({
      label: 'running',
      tone: 'info',
      open: true,
      durationMs: 180_000,
      sha: '0123456'
    });
    expect(rows[1]).toMatchObject({
      label: 'failure',
      tone: 'bad',
      durationMs: 300_000
    });
    expect(rows[2]).toMatchObject({
      label: 'success',
      tone: 'ok',
      branch: 'main',
      event: 'push'
    });
  });

  it('carries the attempt and finds a run by its key', () => {
    const rows = deployRows(
      [deployRun(5, { run_id: 7, run_attempt: 2 }, NOW)],
      NOW
    );
    expect(rows[0]).toMatchObject({ key: '7-2', attempt: 2 });
    expect(deployRunOf(rows, '7-2')).toBe(rows[0]);
    // A rerun moved the row to attempt 2: a link to attempt 1 still finds the run
    expect(deployRunOf(rows, '7-1')).toBe(rows[0]);
    expect(deployRunOf(rows, '8-2')).toBeNull();
  });
});

describe('deployAppRows', () => {
  const run = { runId: 51864122801, attempt: 1 };

  it('is null while the table is missing', () => {
    expect(deployAppRows(null, run)).toBeNull();
  });

  it('is empty when the run has no rows', () => {
    expect(deployAppRows(RUN_51864122801, { runId: 1, attempt: 1 })).toEqual(
      []
    );
    expect(deployAppRows([], run)).toEqual([]);
  });

  it('lists the failed app first, then the rest by name', () => {
    const rows = deployAppRows([...RUN_51864122801].reverse(), run) ?? [];
    expect(rows.map((r) => r.name)).toEqual([
      'cdwr-cms-ks-vininfo',
      'cdwr-cms',
      'cdwr-cms-cdwr-io',
      'cdwr-headless-showcase-blog',
      'cdwr-headless-showcase-salon',
      'cdwr-headless-showcase-samfalligheten',
      'cdwr-headless-showcase-tours'
    ]);
    expect(rows[0]).toMatchObject({
      failed: true,
      failureClass: 'transient',
      errorLine:
        'stream error: stream ID 3; INTERNAL_ERROR; received from peer',
      stillServing: true
    });
    expect(rows[1]).toMatchObject({ failed: false, outcome: 'deployed' });
  });

  it('keeps the rows of other runs out', () => {
    const rows =
      deployAppRows(
        [...RUN_51864122801, deployAppResult({ run_id: 1, name: 'other' })],
        run
      ) ?? [];
    expect(rows).toHaveLength(7);
  });

  it('keeps the run attempt only, else the highest one present', () => {
    const results = [
      deployAppResult({
        name: 'a',
        app: 'a',
        run_attempt: 1,
        outcome: 'failed'
      }),
      deployAppResult({ name: 'a', app: 'a', run_attempt: 2 }),
      deployAppResult({ name: 'b', app: 'b', run_attempt: 2 })
    ];
    expect(
      deployAppRows(results, { runId: 9001, attempt: 1 })?.map((r) => r.failed)
    ).toEqual([true]);
    expect(
      deployAppRows(results, { runId: 9001, attempt: 3 })?.map((r) => r.name)
    ).toEqual(['a', 'b']);
  });

  it('shows the name when the app is not known', () => {
    const [row] =
      deployAppRows([deployAppResult({ name: 'tenant-x', app: null })], {
        runId: 9001,
        attempt: 1
      }) ?? [];
    expect(row).toMatchObject({ name: 'tenant-x', app: null });
  });
});

describe('previewRows', () => {
  const preview = (
    app: string,
    pr: number,
    over: Record<string, unknown> = {}
  ) => flyApp(app, 'cms', { preview: pr, ...over });
  const stamped = (min: number, state = 'started') => [
    machine({
      state,
      createdAt: minutesAgo(min + 5),
      updatedAt: minutesAgo(min)
    })
  ];

  it('is empty while no preview app is read', () => {
    expect(previewRows(view(tenant('a'), shared()))).toEqual([]);
  });

  it('lists the host and the tenant previews, newest first, with state and age', () => {
    const rows = previewRows(
      view(
        tenant('moon', {
          apps: [
            flyApp('cdwr-cms-moon', 'cms'),
            preview('cdwr-cms-pr-12-moon', 12, { machines: stamped(30) })
          ]
        }),
        shared({
          apps: [
            flyApp('cdwr-cms', 'cms'),
            preview('cdwr-cms-pr-9', 9, {
              machines: stamped(120, 'suspended')
            }),
            preview('cdwr-cms-pr-14', 14, {
              machines: stamped(10, 'failed')
            })
          ]
        })
      )
    );
    expect(rows.map((r) => [r.app, r.pr, r.state, r.at])).toEqual([
      [
        'cdwr-cms-pr-14',
        14,
        { text: 'failed', tone: 'bad' },
        Date.parse(minutesAgo(15))
      ],
      [
        'cdwr-cms-pr-12-moon',
        12,
        { text: 'started', tone: 'ok' },
        Date.parse(minutesAgo(35))
      ],
      [
        'cdwr-cms-pr-9',
        9,
        { text: 'asleep', tone: 'muted' },
        Date.parse(minutesAgo(125))
      ]
    ]);
  });

  it('ages a preview by its oldest machine, not its latest change', () => {
    const [row] = previewRows(
      view(
        shared({
          apps: [
            preview('cdwr-cms-pr-5', 5, {
              machines: [
                machine({
                  id: 'a',
                  createdAt: minutesAgo(300),
                  updatedAt: minutesAgo(1)
                }),
                machine({
                  id: 'b',
                  createdAt: minutesAgo(40),
                  updatedAt: minutesAgo(2)
                })
              ]
            })
          ]
        })
      )
    );
    expect(row?.at).toBe(Date.parse(minutesAgo(300)));
  });

  it('reads the state from the stored health and the machines together', () => {
    const state = (over: Record<string, unknown>) =>
      previewRows(
        view(shared({ apps: [preview('cdwr-cms-pr-1', 1, over)] }))
      )[0]?.state;
    // A critical check on a started machine
    expect(
      state({
        machines: stamped(5),
        health: { ok: false, status: null, ms: null, reason: 'check failed' }
      })
    ).toEqual({ text: 'failed', tone: 'bad' });
    // One started and one failed machine
    expect(
      state({
        machines: [
          machine({ id: 'a', state: 'started', createdAt: minutesAgo(9) }),
          machine({ id: 'b', state: 'failed', createdAt: minutesAgo(9) })
        ]
      })
    ).toEqual({ text: 'failed', tone: 'bad' });
    // All stopped, and all suspended with Fly saying asleep
    expect(state({ machines: stamped(5, 'stopped') })).toEqual({
      text: 'asleep',
      tone: 'muted'
    });
    expect(
      state({
        machines: stamped(5, 'suspended'),
        health: { ok: true, status: 200, ms: 1, asleep: true }
      })
    ).toEqual({ text: 'asleep', tone: 'muted' });
    // Unread machines say nothing
    expect(state({ machines: null })).toBeNull();
  });

  it('carries the fix of the orphan finding for an app the sweep flagged', () => {
    const rows = previewRows(
      view(
        shared({
          apps: [preview('cdwr-cms-pr-12', 12), preview('cdwr-cms-pr-13', 13)],
          drift: {
            at: minutesAgo(60),
            findings: [
              {
                key: 'orphan-app:cdwr-cms-pr-12',
                rule: 'orphan-app',
                subject: 'cdwr-cms-pr-12',
                message: 'Preview app outlived its PR',
                fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
              }
            ],
            unchecked: []
          }
        })
      )
    );
    expect(rows.find((r) => r.pr === 12)?.orphan).toBe(
      'fly apps destroy cdwr-cms-pr-12 --yes'
    );
    expect(rows.find((r) => r.pr === 13)?.orphan).toBeNull();
  });

  it('keeps a preview out of the production site rows', () => {
    const down = preview('cdwr-cms-pr-12', 12, {
      health: { ok: false, status: 502, ms: 9 },
      machines: stamped(5, 'failed')
    });
    const rows = siteRows(
      view(shared({ apps: [flyApp('cdwr-cms', 'cms'), down] })),
      [],
      [],
      []
    );
    expect(rows.find((r) => r.key === SHARED_KEY)).toMatchObject({
      state: 'up',
      apps: ['cdwr-cms']
    });
  });
});

describe('sitePane', () => {
  const runs = [
    deployRun(
      2,
      { run_id: 7, status: 'in_progress', started_at: minutesAgo(2) },
      NOW
    ),
    deployRun(
      60,
      {
        run_id: 6,
        status: 'completed',
        conclusion: 'success',
        started_at: minutesAgo(70),
        updated_at: minutesAgo(65)
      },
      NOW
    )
  ];

  it('is null for a key without a row', () => {
    expect(
      sitePane(view(tenant('a')), 'nope', [], null, [], NOW, [])
    ).toBeNull();
    expect(
      sitePane({ kind: 'loading' }, 'a', [], null, [], NOW, [])
    ).toBeNull();
  });

  it('heads a quiet site: its state, domain and facts', () => {
    const pane = sitePane(view(tenant('a')), 'a', [], runs, [], NOW, []);
    expect(pane).toMatchObject({
      name: 'A',
      state: 'up',
      url: 'https://a.example.com',
      happening: []
    });
    expect(pane?.facts.map((f) => f.label)).toEqual([
      'Certificate',
      'Switches'
    ]);
    expect(pane?.apps.map((a) => a.app)).toEqual([
      'cdwr-cms-a',
      'cdwr-headless-a'
    ]);
    expect(pane?.apps[0]).toMatchObject({
      machines: ['started'],
      version: 'aaaaaaa',
      region: 'arn',
      memoryMb: 512,
      moving: false
    });
    expect(pane?.earlier).toEqual([
      { at: NOW.getTime() - 70 * 6e4, text: 'deploy #6 · 0123456 · success' }
    ]);
  });

  it('shows a deploy in motion with the run it names', () => {
    const both = tenant('a', {
      switches: [flag('a', 'on', 'cms'), flag('a', 'on', 'headless')]
    });
    const pane = sitePane(
      view(both),
      'a',
      [{ ...deploy, runId: 7 }],
      runs,
      [],
      NOW,
      []
    );
    expect(pane?.state).toBe('motion');
    expect(pane?.happening).toHaveLength(1);
    expect(pane?.happening[0].run?.runId).toBe(7);
    expect(pane?.apps.every((a) => a.moving)).toBe(true);
  });

  it('shows no run for a deploy that names none, and moves only the apps switched on', () => {
    const pane = sitePane(view(tenant('a')), 'a', [deploy], runs, [], NOW, []);
    expect(pane?.happening[0].run).toBeNull();
    expect(pane?.apps.map((a) => a.moving)).toEqual([true, false]);
  });

  it('shows a restart in motion on its app only', () => {
    const pane = sitePane(
      view(tenant('acme')),
      'acme',
      [restart],
      null,
      [],
      NOW,
      []
    );
    expect(pane?.happening[0].motion).toBe(restart);
    expect(pane?.happening[0].run).toBeNull();
    expect(pane?.apps.map((a) => a.moving)).toEqual([true, false]);
  });

  it('marks the app of a revert in motion as moving', () => {
    const revert: Motion = {
      kind: 'revert',
      label: 'Reverting cdwr-headless-a',
      since: NOW.getTime(),
      app: 'cdwr-headless-a'
    };
    const pane = sitePane(view(tenant('a')), 'a', [revert], null, [], NOW, []);
    expect(pane?.apps.map((a) => a.moving)).toEqual([false, true]);
  });

  it('lists the commands with the Platform page wording', () => {
    const pane = sitePane(view(tenant('a')), 'a', [], null, [], NOW, []);
    expect(pane?.actions.map((a) => a.text)).toEqual([
      'Close site',
      'Open site',
      'Restart cdwr-cms-a',
      'Revert cdwr-cms-a',
      'Revert cdwr-headless-a'
    ]);
  });

  it('dates a site down since its first app went, whatever the key order', () => {
    const down = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          health: { ok: false, status: 502, ms: 9 }
        }),
        flyApp('cdwr-headless-a', 'headless', {
          health: { ok: false, status: 503, ms: 9 }
        })
      ],
      changed_at: {
        status: minutesAgo(5),
        problems: {
          'a:down:cdwr-cms-a': minutesAgo(10),
          'a:down:cdwr-headless-a': minutesAgo(40)
        }
      }
    });
    expect(sitePane(view(down), 'a', [], null, [], NOW, [])?.since).toBe(
      Date.parse(minutesAgo(40))
    );
  });

  describe('earlier', () => {
    const failed = (key: string) =>
      tenant('a', {
        changed_at: {
          status: minutesAgo(30),
          problems: { [key]: minutesAgo(20) }
        }
      });

    it('names a problem by its title and an unknown key as it is', () => {
      const down = tenant('a', {
        apps: [
          flyApp('cdwr-cms-a', 'cms', {
            health: { ok: false, status: 502, ms: 9 }
          })
        ],
        changed_at: {
          status: minutesAgo(30),
          problems: {
            'a:down:cdwr-cms-a': minutesAgo(20),
            'a:gone:thing': minutesAgo(25)
          }
        }
      });
      const texts = sitePane(
        view(down),
        'a',
        [],
        null,
        [],
        NOW,
        []
      )?.earlier.map((e) => e.text);
      expect(texts).toEqual([
        'cdwr-cms-a is down · first seen',
        'a:gone:thing · first seen'
      ]);
      expect(
        sitePane(view(failed('x:y')), 'a', [], null, [], NOW, [])?.earlier
      ).toEqual([{ at: NOW.getTime() - 20 * 6e4, text: 'x:y · first seen' }]);
    });

    it('lists no deploy run for the shared row or a site switched off', () => {
      const texts = (pane: ReturnType<typeof sitePane>) =>
        pane?.earlier.map((e) => e.text) ?? [];
      expect(
        texts(sitePane(view(shared()), SHARED_KEY, [], runs, [], NOW, []))
      ).toEqual([]);
      const off = tenant('a', { switches: [flag('a', 'off')] });
      expect(texts(sitePane(view(off), 'a', [], runs, [], NOW, []))).toEqual(
        []
      );
      const headlessOff = tenant('a', {
        switches: [flag('a', 'off', 'cms'), flag('a', 'on', 'headless')]
      });
      expect(
        texts(sitePane(view(headlessOff), 'a', [], runs, [], NOW, []))
      ).toEqual(['deploy #6 · 0123456 · success']);
    });
  });

  it('writes old → new where the machines differ', () => {
    const mixed = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          machines: [
            machine({ sha: MAIN }),
            machine({ id: 'm2', sha: 'c'.repeat(40) })
          ]
        })
      ]
    });
    expect(
      sitePane(view(mixed), 'a', [], null, [], NOW, [])?.apps[0].version
    ).toBe('ccccccc → aaaaaaa');
  });

  it('dates a down site from its first sighting', () => {
    const down = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          health: { ok: false, status: 502, ms: 9 }
        })
      ],
      changed_at: {
        status: minutesAgo(30),
        problems: { 'a:down:cdwr-cms-a': minutesAgo(20) }
      }
    });
    expect(sitePane(view(down), 'a', [], null, [], NOW, [])?.since).toBe(
      NOW.getTime() - 20 * 6e4
    );
  });

  it('dates a quiet site from its status, and has no date without the record', () => {
    const kept = tenant('a', {
      changed_at: { status: minutesAgo(30), problems: {} }
    });
    expect(sitePane(view(kept), 'a', [], null, [], NOW, [])?.since).toBe(
      NOW.getTime() - 30 * 6e4
    );
    expect(
      sitePane(view(tenant('a')), 'a', [], null, [], NOW, [])?.since
    ).toBeNull();
  });

  describe('the showcase reset fact', () => {
    const fact = (resetAt: string | null, outcome: string | null) =>
      sitePane(
        view(tenant('a', { showcase: { resetAt, outcome } })),
        'a',
        [],
        null,
        [],
        NOW,
        []
      )?.facts.find((f) => f.label === 'Showcase reset');

    it('shows an ok badge and the time of a fresh reset', () => {
      const f = fact(minutesAgo(90), 'ok');
      expect(f?.badge).toEqual({ tone: 'ok', text: 'ok' });
      expect(f?.value).toContain('2 h ago');
    });

    it('calls a reset older than the stale limit stale, as a warning', () => {
      expect(fact(minutesAgo(27 * 60), 'ok')?.badge).toEqual({
        tone: 'warn',
        text: 'stale'
      });
    });

    it('calls a failed reset failed, however fresh, as a warning', () => {
      expect(fact(minutesAgo(30), 'failed: boom')?.badge).toEqual({
        tone: 'warn',
        text: 'failed'
      });
    });

    it('has no badge without an outcome, and no verdict or age for an ok without a readable time', () => {
      expect(fact(minutesAgo(30), null)?.badge).toBeUndefined();
      expect(fact('never', 'ok')).toEqual({
        label: 'Showcase reset',
        value: '–'
      });
      expect(fact(null, 'ok')).toEqual({
        label: 'Showcase reset',
        value: '–'
      });
    });

    it('has no fact for a tenant that is not a showcase', () => {
      const pane = sitePane(view(tenant('a')), 'a', [], null, [], NOW, []);
      expect(pane?.facts.map((f) => f.label)).not.toContain('Showcase reset');
    });
  });

  it('reads the shared row: database sessions, and no site to open', () => {
    const pane = sitePane(view(shared()), SHARED_KEY, [], null, [], NOW, []);
    expect(pane?.url).toBeNull();
    expect(pane?.facts).toContainEqual({
      label: 'DB sessions',
      value: '3 of 57'
    });
  });
});

describe('problemRows tickets, motion and triage', () => {
  const fresh = tenant('a', {
    sentry: sentry({ fresh: [freshIssue({ shortId: 'CMS-4F' })] })
  });
  const spike = tenant('a', {
    sentry: sentry({
      count24h: 40,
      open24h: 40,
      count7d: 46,
      top: topIssue()
    })
  });
  const restart: Motion = {
    kind: 'restart',
    label: 'Restarting cdwr-cms-a',
    since: NOW.getTime() - 50_000,
    app: 'cdwr-cms-a'
  };

  it('links a new issue to the ticket that holds it', () => {
    const [row] = problemRows(view(fresh), [], [ticket], []);
    expect(row.ticket).toEqual({
      id: 'COD-9',
      url: ticket.url,
      closed: null
    });
    expect(row.triage).toBeNull();
  });

  it('links a closed ticket as closed and keeps triage', () => {
    const [row] = problemRows(view(fresh), [], [], [closedTicket()]);
    expect(row.ticket).toEqual({
      id: 'COD-7',
      url: closedTicket().url,
      closed: 'Done'
    });
    expect(row.triage).toBe('CMS-4F');
  });

  it('offers triage for a new issue without a ticket', () => {
    const [row] = problemRows(view(fresh), [], [], []);
    expect(row.ticket).toBeNull();
    expect(row.triage).toBe('CMS-4F');
  });

  it('matches the top issue of an error spike', () => {
    const [row] = problemRows(view(spike), [], [ticket], []);
    expect(row).toMatchObject({
      ticket: { id: 'COD-9', url: ticket.url, closed: null },
      triage: null
    });
    expect(problemRows(view(spike), [], [], [])[0].triage).toBe('CMS-4F');
  });

  it('shows the motion in flight on a down row', () => {
    const down = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          health: { ok: false, status: 502, ms: 9 }
        })
      ]
    });
    const [row] = problemRows(view(down), [restart], [], []);
    expect(row.motion).toEqual(restart);
    expect(row.triage).toBeNull();
    expect(problemRows(view(down), [], [], [])[0].motion).toBeNull();
  });

  it('shows a restart only on its own app being down', () => {
    const down = tenant('a', {
      apps: [
        flyApp('cdwr-cms-a', 'cms', {
          health: { ok: false, status: 502, ms: 9 }
        }),
        flyApp('cdwr-headless-a', 'headless')
      ]
    });
    const other: Motion = {
      ...restart,
      label: 'Restarting cdwr-headless-a',
      app: 'cdwr-headless-a'
    };
    expect(problemRows(view(down), [other], [], [])[0].motion).toBeNull();
  });

  it('shows a restart on no certificate problem', () => {
    const pending = tenant('a', {
      domains: [domain('a.example.com', { certificate: 'Awaiting' })]
    });
    expect(problemRows(view(pending), [restart], [], [])[0].motion).toBeNull();
  });

  it('has no motion or triage for a certificate with nothing in flight', () => {
    const pending = tenant('a', {
      domains: [domain('a.example.com', { certificate: 'Awaiting' })]
    });
    const [row] = problemRows(view(pending), [], [], []);
    expect(row).toMatchObject({ motion: null, ticket: null, triage: null });
  });

  it('leaves the motion off a problem kind it does not explain', () => {
    const [row] = problemRows(view(fresh), [restart], [], []);
    expect(row.motion).toBeNull();
  });
});
