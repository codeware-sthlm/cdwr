import { describe, expect, it } from 'vitest';

import {
  type Json,
  LATEST,
  MAIN,
  OLDER,
  backupState,
  deployRun,
  domain,
  driftFinding,
  driftState,
  flag,
  flyApp,
  freshIssue,
  health,
  machine,
  sentry,
  shared,
  sharedMail,
  showcaseState,
  tenant,
  tenantMail,
  topIssue,
  visitors
} from './fixtures';
import { SHARED_KEY, isPreviewEntry, parseTenantRow } from './model';

describe('parseTenantRow', () => {
  it('parses the columns the NUC writes', () => {
    const row = parseTenantRow(tenant('acme'));
    expect(row.key).toBe('acme');
    expect(row.name).toBe('ACME');
    expect(Number.isFinite(row.at)).toBe(true);
    expect(row.apps.map((a) => [a.app, a.kind])).toEqual([
      ['cdwr-cms-acme', 'cms'],
      ['cdwr-headless-acme', 'headless']
    ]);
    expect(row.apps[0].machines?.[0]).toEqual({
      id: 'm1',
      state: 'started',
      region: 'arn',
      memoryMb: 512,
      image: 'registry.fly.io/cdwr:deployment-1',
      sha: MAIN,
      version: null
    });
    expect(row.apps[0].health).toEqual({
      ok: true,
      status: 200,
      ms: 120,
      reason: null,
      asleep: false,
      probe: null
    });
    expect(row.domains).toEqual([
      {
        hostname: 'acme.example.com',
        app: 'cdwr-cms-acme',
        primary: true,
        certificate: 'Ready'
      }
    ]);
    expect(row.switches).toEqual([
      { app: 'cms', environment: 'production', tenant: 'acme', flag: 'on' }
    ]);
    expect(row.db).toBeNull();
  });

  it('reads the health of a row from before Fly checks and the nightly request', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms', {
            health: { ok: true, status: 200, ms: 120 }
          })
        ]
      })
    );
    expect(row.apps[0].health).toEqual({
      ok: true,
      status: 200,
      ms: 120,
      reason: null,
      asleep: false,
      probe: null
    });
  });

  it('parses the reason, asleep and the nightly request of an app health', () => {
    const probe = {
      ok: true,
      status: 200,
      ms: 80,
      at: '2026-11-15T02:41:00.000Z'
    };
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms', {
            health: health({
              reason: 'Machine 1 fails its check',
              asleep: true,
              probe
            })
          })
        ]
      })
    );
    expect(row.apps[0].health).toEqual({
      ok: true,
      status: 200,
      ms: 120,
      reason: 'Machine 1 fails its check',
      asleep: true,
      probe
    });
  });

  it('reads a malformed probe as null, and asleep only when true', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', {
            health: health({ asleep: 'yes', probe: { ok: 'yes', at: 'x' } })
          }),
          flyApp('b', 'cms', {
            health: health({ probe: { ok: true, status: 200, ms: 1 } })
          }),
          flyApp('c', 'cms', { health: health({ probe: 'x' }) })
        ]
      })
    );
    expect(row.apps.map((a) => [a.health?.asleep, a.health?.probe])).toEqual([
      [false, null],
      [false, null],
      [false, null]
    ]);
  });

  it('reads gated as a boolean, else as unknown', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms', { gated: true }),
          flyApp('cdwr-headless-acme', 'headless', { gated: false }),
          flyApp('cdwr-builder', 'builder', { gated: 'yes' }),
          flyApp('cdwr-umami', 'umami')
        ]
      })
    );
    expect(row.apps.map((a) => a.gated)).toEqual([true, false, null, null]);
  });

  it('parses the database of the shared row', () => {
    const row = parseTenantRow(shared());
    expect(row.key).toBe(SHARED_KEY);
    expect(row.db).toEqual({
      sizeBytes: 120 * 2 ** 20,
      sessions: 5,
      pooler: 3,
      byApplication: { 'cdwr-cms': 3 },
      connections: 3,
      limit: 57,
      peak: { connections: 9, at: '2026-10-29T08:15:00.000Z' },
      opened: 4
    });
  });

  it('reads a database row written before the connection figures as null for each', () => {
    const row = parseTenantRow(
      shared({ db: { sizeBytes: null, sessions: 14, byApplication: {} } })
    );
    expect(row.db).toMatchObject({
      sessions: 14,
      pooler: null,
      connections: null,
      limit: null,
      peak: null,
      opened: null
    });
  });

  it('reads a read that failed as null, not as empty', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [flyApp('cdwr-cms-acme', 'cms', { machines: null, certs: null })],
        errors: { fly: 'cdwr-cms-acme: unauthorized' }
      })
    );
    expect(row.apps[0].machines).toBeNull();
    expect(row.apps[0].certs).toBeNull();
    expect(row.errors).toEqual({ fly: 'cdwr-cms-acme: unauthorized' });
  });

  it('survives columns of another shape', () => {
    const row = parseTenantRow({
      key: 'odd',
      at: 'not a time',
      name: null,
      deployment: null,
      status: null,
      apps: [
        'x',
        { app: 7 },
        { app: 'cdwr-cms-odd', machines: 'none', health: { ok: 'yes' } },
        {
          app: 'cdwr-headless-odd',
          kind: 'headless',
          machines: [{ id: 1, sha: 5 }, 'x'],
          health: { ok: false, status: 'x', ms: null }
        }
      ],
      domains: [
        { primary: true },
        domain('odd.example.com', { certificate: 3 })
      ],
      switches: [flag('odd', 'on'), { app: 'cms' }, null],
      db: { sessions: 'many' },
      errors: { fly: 'down', switches: 4 }
    });
    expect(Number.isNaN(row.at)).toBe(true);
    expect(row.apps).toHaveLength(2);
    expect(row.apps[0]).toMatchObject({
      app: 'cdwr-cms-odd',
      kind: 'other',
      machines: null,
      health: null
    });
    expect(row.apps[1].machines).toEqual([
      {
        id: '',
        state: 'unknown',
        region: '',
        memoryMb: null,
        image: null,
        sha: null,
        version: null
      }
    ]);
    expect(row.apps[1].health).toEqual({
      ok: false,
      status: null,
      ms: null,
      reason: null,
      asleep: false,
      probe: null
    });
    expect(row.domains).toEqual([
      {
        hostname: 'odd.example.com',
        app: 'cdwr-cms-acme',
        primary: true,
        certificate: 'unknown'
      }
    ]);
    expect(row.switches).toHaveLength(1);
    expect(row.db).toBeNull();
    expect(row.errors).toEqual({ fly: 'down' });
  });

  it('parses the sentry, visitors and deploy columns and the apps behind flag', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', { behind: true }),
          flyApp('b', 'headless', { behind: null }),
          flyApp('c', 'cms', { behind: 'yes' })
        ],
        sentry: sentry({ top: topIssue() }),
        visitors: visitors()
      })
    );
    expect(row.apps.map((a) => a.behind)).toEqual([true, null, null]);
    expect(row.sentry).toEqual({
      org: 'cdwr',
      count24h: 2,
      open24h: 2,
      count7d: 14,
      top: {
        shortId: 'CMS-4F',
        level: 'error',
        count: 31,
        title: 'TypeError: x is undefined'
      },
      fresh: []
    });
    expect(row.visitors?.today).toBe(12);
    expect(row.visitors?.days).toHaveLength(7);
    expect(row.visitors?.days[0]).toEqual({ date: '2026-11-08', visitors: 8 });
    expect(row.deploy).toBeNull();
    expect(
      parseTenantRow(shared({ deploy: deployRun() })).deploy
    ).toMatchObject({ runId: 4242, conclusion: 'success' });
  });

  it('parses the apps of a deploy run, leaving out an invalid entry', () => {
    const apps = (value: unknown) =>
      parseTenantRow(shared({ deploy: deployRun({ apps: value }) })).deploy
        ?.apps;
    expect(
      apps([
        {
          name: 'cms (acme)',
          app: 'cdwr-cms-acme',
          tenant: 'acme',
          project: 'cms',
          row: 'acme',
          outcome: 'failed',
          failureClass: 'transient',
          errorLine: 'boom',
          stillServing: true
        },
        { name: 'cms', project: 'cms', outcome: 'deployed' },
        { name: 'x', project: 'cms', outcome: 'weird' },
        { project: 'cms', outcome: 'deployed' },
        { name: 'y', outcome: 'deployed' }
      ])
    ).toEqual([
      {
        name: 'cms (acme)',
        app: 'cdwr-cms-acme',
        tenant: 'acme',
        project: 'cms',
        row: 'acme',
        outcome: 'failed',
        failureClass: 'transient',
        errorLine: 'boom',
        stillServing: true
      },
      {
        name: 'cms',
        app: null,
        tenant: null,
        project: 'cms',
        row: null,
        outcome: 'deployed',
        failureClass: null,
        errorLine: null,
        stillServing: null
      }
    ]);
    expect(apps('x')).toEqual([]);
  });

  it('reads a deploy column without apps as having none', () => {
    expect(
      parseTenantRow(shared({ deploy: deployRun() })).deploy?.apps
    ).toEqual([]);
  });

  it('parses the latest release of an app and the version of its machines', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', {
            latest: LATEST,
            machines: [machine({ version: OLDER })]
          })
        ]
      })
    );
    expect(row.apps[0].latest).toBe(LATEST);
    expect(row.apps[0].machines?.[0].version).toBe(OLDER);
  });

  it('reads a row without the release fields as null', () => {
    const row = parseTenantRow(tenant('acme'));
    expect(row.apps.map((a) => a.latest)).toEqual([null, null]);
    expect(row.apps[0].machines?.[0].version).toBeNull();
  });

  it('reads a release tag of another shape as null', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('a', 'cms', {
            latest: 'v1.65.4',
            machines: [
              machine({ version: '1.65.4' }),
              machine({ id: 'm2', version: 'cms-1.65' }),
              machine({ id: 'm3', version: 7 })
            ]
          })
        ]
      })
    );
    expect(row.apps[0].latest).toBeNull();
    expect(row.apps[0].machines?.map((m) => m.version)).toEqual([
      null,
      null,
      null
    ]);
  });

  it('reads the empty column of a row without such data as absent', () => {
    const row = parseTenantRow(tenant('acme'));
    expect(row.sentry).toBeNull();
    expect(row.visitors).toBeNull();
    expect(row.deploy).toBeNull();
  });

  it('parses the new issues, and reads a row from before them as null', () => {
    const fresh = (over: Record<string, Json>) =>
      parseTenantRow(tenant('acme', { sentry: sentry(over) })).sentry?.fresh;
    expect(fresh({ fresh: [freshIssue()] })).toEqual([
      {
        shortId: 'CMS-12',
        level: 'error',
        title: 'TypeError: x is undefined',
        firstSeen: '2026-11-22T09:30:00Z'
      }
    ]);
    expect(fresh({ fresh: [{ shortId: 3 }, 'x', freshIssue()] })).toHaveLength(
      1
    );
    expect(fresh({ fresh: undefined })).toBeNull();
    expect(fresh({ fresh: 'x' })).toBeNull();
  });

  it('reads malformed sentry, visitors and deploy columns as absent', () => {
    const odd = (over: Record<string, Json>) =>
      parseTenantRow(tenant('acme', over));
    expect(odd({ sentry: [1], visitors: 'x', deploy: 4 })).toMatchObject({
      sentry: null,
      visitors: null,
      deploy: null
    });
    expect(odd({ sentry: sentry({ count24h: 'many' }) }).sentry).toBeNull();
    expect(odd({ sentry: sentry({ org: 'a.b/c' }) }).sentry).toBeNull();
    expect(odd({ sentry: sentry({ open24h: 'few' }) }).sentry).toMatchObject({
      open24h: null,
      count24h: 2,
      count7d: 14
    });
    expect(odd({ sentry: sentry({ top: { shortId: 3 } }) }).sentry?.top).toBe(
      null
    );
    expect(odd({ visitors: { today: 'x' } }).visitors).toBeNull();
    expect(
      odd({
        visitors: {
          today: 3,
          days: [{ date: 1, visitors: 2 }, { date: 'd', visitors: 'x' }, 'z']
        }
      }).visitors
    ).toEqual({ today: 3, days: [] });
    expect(odd({ deploy: { runId: 'x', conclusion: 'failure' } }).deploy).toBe(
      null
    );
    expect(odd({ deploy: { runId: 1 } }).deploy).toBeNull();
  });

  it('parses the backup column; empty or malformed reads as absent', () => {
    expect(parseTenantRow(tenant('acme')).backup).toBeNull();
    expect(parseTenantRow(shared()).backup).toBeNull();
    expect(parseTenantRow(shared({ backup: backupState(10) })).backup).toEqual({
      newest: 'cms-production-2026-11-15T02-05-11',
      newestAt: '2026-11-15T02:00:00.000Z',
      count: 7,
      bytes: 48 * 2 ** 20,
      lastRun: { at: '2026-11-15T02:00:00.000Z', ok: true, error: null }
    });
    expect(
      parseTenantRow(
        shared({
          backup: { count: 0, newest: null, newestAt: null, lastRun: { ok: 1 } }
        })
      ).backup
    ).toEqual({
      newest: null,
      newestAt: null,
      count: 0,
      bytes: null,
      lastRun: null
    });
    expect(
      parseTenantRow(shared({ backup: { count: 'x' } })).backup
    ).toBeNull();
    expect(parseTenantRow(shared({ backup: [1] })).backup).toBeNull();
  });

  it('parses changed_at into ms, and reads a row without it as null', () => {
    expect(parseTenantRow(tenant('acme')).changedAt).toBeNull();
    expect(
      parseTenantRow(
        tenant('acme', {
          changed_at: {
            status: '2026-12-06T10:00:00.000Z',
            problems: { 'acme:down:cdwr-cms-acme': '2026-12-06T10:05:00.000Z' }
          }
        })
      ).changedAt
    ).toEqual({
      status: Date.parse('2026-12-06T10:00:00.000Z'),
      problems: {
        'acme:down:cdwr-cms-acme': Date.parse('2026-12-06T10:05:00.000Z')
      }
    });
  });

  it.each([
    ['the empty default', {}, { status: null, problems: {} }],
    [
      'times that do not parse',
      {
        status: 'soon',
        problems: { a: 'later', b: 5, c: '2026-12-06T10:00:00Z' }
      },
      { status: null, problems: { c: Date.parse('2026-12-06T10:00:00Z') } }
    ],
    [
      'problems of another shape',
      { problems: [1] },
      { status: null, problems: {} }
    ]
  ])('reads changed_at with %s defensively', (_name, value, expected) => {
    expect(
      parseTenantRow(tenant('acme', { changed_at: value })).changedAt
    ).toEqual(expected);
  });

  it.each([['text'], [3], [[1]], [null]])(
    'reads a changed_at of %j as null',
    (value) => {
      expect(
        parseTenantRow(tenant('acme', { changed_at: value })).changedAt
      ).toBeNull();
    }
  );

  it('parses the showcase column; empty or malformed reads as absent', () => {
    expect(
      parseTenantRow(
        tenant('acme', { showcase: showcaseState(3, 'failed: no space') })
      ).showcase
    ).toEqual({
      resetAt: '2026-11-15T09:00:00.000Z',
      outcome: 'failed: no space'
    });
    expect(
      parseTenantRow(
        tenant('acme', { showcase: { resetAt: null, outcome: 'ok' } })
      ).showcase
    ).toEqual({ resetAt: null, outcome: 'ok' });
    expect(parseTenantRow(tenant('acme')).showcase).toBeNull();
    expect(parseTenantRow(shared()).showcase).toBeNull();
    expect(
      parseTenantRow(tenant('acme', { showcase: { resetAt: 5 } })).showcase
    ).toBeNull();
    expect(
      parseTenantRow(tenant('acme', { showcase: [1] })).showcase
    ).toBeNull();
    // A row written before the column has none
    const { showcase: _omitted, ...before } = tenant('acme');
    expect(parseTenantRow(before).showcase).toBeNull();
  });

  it('parses the mail column; empty or malformed reads as absent', () => {
    const own = {
      kind: 'own',
      address: 'info@acme.example.com',
      domain: 'acme.example.com'
    };
    const row = parseTenantRow(
      tenant('acme', { mail: tenantMail({ sender: own }) })
    );
    expect(row.mail?.sender).toEqual(own);
    expect(row.mail?.app).toMatchObject({
      name: 'cdwr-cms-acme',
      enabled: true,
      relayHost: 'smtp-relay.brevo.com',
      relayPort: 587,
      lastSuccessAt: '2026-11-15T11:50:00.000Z',
      lastFailureAt: null,
      sentDay: 4,
      failedDay: 0
    });
    const host = parseTenantRow(shared({ mail: sharedMail(12) })).mail;
    expect(host).toMatchObject({ dayTotal: 12, dayLimit: 300, sender: null });
    expect(host?.app?.name).toBe('cdwr-cms');
    // A tenant with no recorded app
    expect(
      parseTenantRow(tenant('acme', { mail: { app: null, sender: own } })).mail
    ).toMatchObject({ app: null, sender: own });
    expect(parseTenantRow(tenant('acme')).mail).toBeNull();
    expect(parseTenantRow(shared()).mail).toBeNull();
    expect(parseTenantRow(tenant('acme', { mail: [1] })).mail).toBeNull();
    expect(
      parseTenantRow(tenant('acme', { mail: { app: { name: 5 } } })).mail
    ).toBeNull();
    expect(
      parseTenantRow(
        tenant('acme', { mail: { app: null, sender: { kind: 'x' } } })
      ).mail
    ).toBeNull();
    // A row written before the column has none
    const { mail: _omitted, ...before } = tenant('acme');
    expect(parseTenantRow(before).mail).toBeNull();
  });

  it('parses the drift column; empty or malformed reads as absent', () => {
    expect(parseTenantRow(tenant('acme')).drift).toBeNull();
    expect(parseTenantRow(shared()).drift).toBeNull();
    expect(
      parseTenantRow(
        shared({
          drift: driftState([driftFinding()], {
            unchecked: [
              { rule: 'orphan-database', reason: 'no pg-preview access' }
            ]
          })
        })
      ).drift
    ).toEqual({
      at: '2026-11-15T03:10:00.000Z',
      findings: [
        {
          key: 'orphan-app:cdwr-cms-pr-12',
          rule: 'orphan-app',
          subject: 'cdwr-cms-pr-12',
          message:
            'Preview app cdwr-cms-pr-12 outlived its closed pull request 12',
          fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
        }
      ],
      unchecked: [{ rule: 'orphan-database', reason: 'no pg-preview access' }]
    });
    // A finding without a key or a message is dropped, the rest of the column stays
    expect(
      parseTenantRow(
        shared({
          drift: driftState([
            { key: 'a:b' },
            { message: 'no key' },
            'x',
            { key: 'c:d', message: 'kept' }
          ])
        })
      ).drift?.findings
    ).toEqual([
      { key: 'c:d', rule: '', subject: '', message: 'kept', fix: '' }
    ]);
    expect(
      parseTenantRow(shared({ drift: { findings: [] } })).drift
    ).toBeNull();
    expect(parseTenantRow(shared({ drift: [1] })).drift).toBeNull();
  });

  it('reads json that is not a list or a record as empty', () => {
    const row = parseTenantRow({
      ...tenant('acme'),
      apps: 'x',
      domains: null,
      switches: 3,
      db: [1],
      errors: ['x']
    });
    expect(row).toMatchObject({
      apps: [],
      domains: [],
      switches: [],
      db: null,
      errors: {}
    });
  });
});

describe('parseTenantRow previews', () => {
  it('moves apps marked with a pull request into previews and keeps machine times', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms'),
          flyApp('cdwr-cms-pr-7-acme', 'cms', {
            preview: 7,
            machines: [
              machine({
                createdAt: '2026-11-15T10:00:00Z',
                updatedAt: '2026-11-15T10:05:00Z'
              })
            ]
          })
        ]
      })
    );
    expect(row.apps.map((a) => a.app)).toEqual(['cdwr-cms-acme']);
    expect(row.apps[0]?.preview).toBeUndefined();
    expect(row.previews).toHaveLength(1);
    expect(row.previews[0]?.preview).toBe(7);
    expect(row.previews[0]?.machines?.[0]).toMatchObject({
      createdAt: '2026-11-15T10:00:00Z',
      updatedAt: '2026-11-15T10:05:00Z'
    });
    expect(row.apps[0]?.machines?.[0]).not.toHaveProperty('createdAt');
  });
});

describe('isPreviewEntry', () => {
  it('is true for a finite pull request number only', () => {
    expect(isPreviewEntry({ app: 'a', preview: 12 })).toBe(true);
    expect(isPreviewEntry({ app: 'a' })).toBe(false);
    expect(isPreviewEntry({ app: 'a', preview: null })).toBe(false);
    expect(isPreviewEntry({ app: 'a', preview: '12' })).toBe(false);
    expect(isPreviewEntry({ app: 'a', preview: NaN })).toBe(false);
    expect(isPreviewEntry('x')).toBe(false);
  });

  it('puts an entry with a malformed marker among the production apps', () => {
    const row = parseTenantRow(
      tenant('acme', {
        apps: [flyApp('cdwr-cms-acme', 'cms', { preview: '12' })]
      })
    );
    expect(row.apps).toHaveLength(1);
    expect(row.previews).toEqual([]);
  });
});
