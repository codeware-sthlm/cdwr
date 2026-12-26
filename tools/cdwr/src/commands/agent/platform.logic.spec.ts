import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type BackupRead,
  type DeployAppResultRow,
  type FlyAppReading,
  type MachineInput,
  type MailAppRecord,
  type PlatformHealth,
  type PlatformReadings,
  type ProbeRecord,
  type ReleaseRead,
  SHARED_KEY,
  type SweepRead,
  type TenantRecord,
  appOwner,
  behindFlag,
  buildRows,
  dayStart,
  daysBefore,
  deployConclusion,
  emptyHealth,
  failed,
  flyHealth,
  healthChecksOf,
  healthPath,
  libpqEnv,
  liveFindings,
  mergePeak,
  ok,
  oneLine,
  parseMailSql,
  parseShowcaseSql,
  parseSql,
  plainText,
  probeTargets,
  projectOf,
  releaseShas,
  releaseTag,
  runResults,
  sentrySignal,
  splitDatabase,
  stockholmDay,
  stockholmMinutes,
  switchRecords,
  vanishedFilter,
  visitorsSignal,
  withHealth
} from './platform.logic';

const AT = '2026-11-15T10:00:00.000Z';

describe('libpqEnv', () => {
  it('splits a connection url into the libpq variables', () => {
    expect(
      libpqEnv(
        'postgres://platform_reader:p%40ss@db.internal:5433/cms?sslmode=require'
      )
    ).toEqual({
      PGHOST: 'db.internal',
      PGPORT: '5433',
      PGUSER: 'platform_reader',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'cms',
      PGSSLMODE: 'require'
    });
  });

  it('leaves out what the url does not name, and unwraps an IPv6 host', () => {
    expect(libpqEnv('postgresql://reader@[fdaa::3]/cms')).toEqual({
      PGHOST: 'fdaa::3',
      PGUSER: 'reader',
      PGDATABASE: 'cms'
    });
  });

  it('throws on anything else, without quoting it', () => {
    expect(() => libpqEnv('not a url secret')).toThrow(
      'the database url does not parse'
    );
    expect(() => libpqEnv('mysql://u:secret@h/db')).toThrow(
      /^the database url is not a postgres:\/\/ url$/
    );
  });
});

const acme: TenantRecord = {
  slug: 'acme',
  name: 'Acme',
  deployment: 'acme-dep',
  status: 'active',
  statsWebsiteId: 'site-acme',
  domains: [
    {
      hostname: 'acme.example',
      app: 'cdwr-cms-acme-dep',
      primary: true,
      certificateStatus: 'ready'
    },
    {
      hostname: 'www.acme.example',
      app: 'cdwr-headless-acme-dep',
      primary: false,
      certificateStatus: null
    }
  ]
};
const beta: TenantRecord = {
  slug: 'beta',
  name: 'Beta',
  deployment: null,
  status: null,
  statsWebsiteId: null,
  domains: []
};

const machine = {
  id: 'm1',
  state: 'started',
  region: 'arn',
  imageRef: { repository: 'cdwr-cms', tag: 'deployment-1' },
  config: {
    env: { GIT_SHA: 'abc1234def', DATABASE_URL: 'postgres://u:pw@h/db' },
    guest: { memory_mb: 512 }
  }
};

const flyApp = (
  name: string,
  over: Partial<FlyAppReading> = {}
): FlyAppReading => ({
  name,
  machines: ok([machine]),
  certs: ok([{ hostname: 'acme.example', clientStatus: 'Ready' }]),
  health: {
    ok: true,
    status: 200,
    ms: 40,
    reason: null,
    asleep: false,
    probe: null
  },
  ...over
});

const db = {
  sizeBytes: 1000,
  sessions: 3,
  poolerSessions: 2,
  seesAllSessions: true,
  connections: 12,
  maxConnections: 60,
  reservedConnections: 3,
  sessionsOpened: 900,
  byApplication: { Supavisor: 2, '(none)': 1 }
};

const deploy = {
  runId: 42,
  sha: 'abc1234def',
  conclusion: 'success',
  url: 'https://github.com/codeware-sthlm/cdwr/actions/runs/42',
  at: '2026-11-15T09:00:00Z'
};

const readings = (over: Partial<PlatformReadings> = {}): PlatformReadings => ({
  at: AT,
  tenants: ok([beta, acme]),
  db: ok(db),
  showcase: ok([]),
  mail: ok({ apps: [], senders: [] }),
  fly: ok([
    flyApp('cdwr-cms'),
    flyApp('cdwr-cms-acme-dep'),
    flyApp('cdwr-headless-acme-dep', {
      certs: ok([{ hostname: 'www.acme.example', clientStatus: 'Pending' }])
    }),
    flyApp('cdwr-headless-beta')
  ]),
  flyNames: ok([
    'cdwr-cms',
    'cdwr-cms-acme-dep',
    'cdwr-headless-acme-dep',
    'cdwr-headless-beta'
  ]),
  switches: ok([
    { app: 'cms', environment: 'production', tenant: null, flag: 'on' },
    { app: 'cms', environment: 'production', tenant: 'acme-dep', flag: 'on' },
    { app: 'headless', environment: 'production', tenant: 'beta', flag: 'off' }
  ]),
  sentry: ok({
    org: 'cdwr',
    day: { acme: 3 },
    week: { acme: 10, beta: 1 },
    open: { acme: 2 },
    fresh: {},
    tops: {
      acme: ok({
        shortId: 'CDWR-1',
        level: 'error',
        count: 3,
        title: 'Boom'
      })
    }
  }),
  visitors: {
    acme: ok({ today: 5, days: [{ date: '2026-11-14', visitors: 9 }] })
  },
  deploy: ok(deploy),
  releases: {
    fetchError: null,
    projects: Object.fromEntries(
      ['cms', 'headless'].map((project) => [
        project,
        ok({
          latest: `${project}-1.1.0`,
          machines: {
            abc1234def: ok({ version: `${project}-1.1.0`, current: true })
          }
        })
      ])
    )
  },
  backup: null,
  sweep: null,
  dbPeak: {
    peak: {
      day: '2026-11-18',
      connections: 41,
      at: '2026-11-18T10:50:00.000Z',
      counted: true,
      sessionsOpened: 900
    },
    opened: 140
  },
  ...over
});

const row = (rows: ReturnType<typeof buildRows>['rows'], key: string) => {
  const found = rows.find((r) => r.key === key);
  if (!found) throw new Error(`no row ${key}`);
  return found;
};

describe('appOwner', () => {
  const tenants = [acme, beta];

  it('puts host apps in the shared row', () => {
    expect(appOwner('cdwr-cms', tenants)).toEqual({
      key: SHARED_KEY,
      kind: 'cms'
    });
    expect(appOwner('cdwr-builder', null)).toEqual({
      key: SHARED_KEY,
      kind: 'builder'
    });
  });

  it('maps a tenant app by deployment name or slug', () => {
    expect(appOwner('cdwr-cms-acme-dep', tenants)).toEqual({
      key: 'acme',
      kind: 'cms'
    });
    expect(appOwner('cdwr-headless-beta', tenants)).toEqual({
      key: 'beta',
      kind: 'headless'
    });
  });

  it('puts an app of no known tenant in the shared row', () => {
    expect(appOwner('cdwr-cms-ghost', tenants)).toEqual({
      key: SHARED_KEY,
      kind: 'cms'
    });
  });

  it('leaves a tenant app out when the tenants were not read', () => {
    expect(appOwner('cdwr-cms-acme-dep', null)).toBeNull();
  });

  it('drops the pull request of a preview before looking up the tenant', () => {
    expect(appOwner('cdwr-cms-pr-12', tenants)).toEqual({
      key: SHARED_KEY,
      kind: 'cms'
    });
    expect(appOwner('cdwr-cms-pr-12', null)).toEqual({
      key: SHARED_KEY,
      kind: 'cms'
    });
    expect(appOwner('cdwr-headless-pr-12-acme-dep', tenants)).toEqual({
      key: 'acme',
      kind: 'headless'
    });
  });
});

describe('preview apps', () => {
  const previews = () => {
    const plain = readings().fly;
    return readings({
      fly: ok([
        ...(plain.ok ? plain.value : []),
        flyApp('cdwr-cms-pr-12', {
          preview: 12,
          certs: failed('not read'),
          machines: ok([
            {
              ...machine,
              createdAt: '2026-11-15T08:00:00Z',
              updatedAt: '2026-11-15T08:05:00Z'
            }
          ])
        }),
        flyApp('cdwr-cms-pr-12-acme-dep', {
          preview: 12,
          certs: failed('not read')
        })
      ])
    });
  };

  it('land on the owner row marked with the pull request, not behind, without certificates', () => {
    const { rows } = buildRows(previews());
    const host = row(rows, SHARED_KEY).apps as Array<Record<string, unknown>>;
    const hostPreview = host.find((a) => a['app'] === 'cdwr-cms-pr-12');
    expect(hostPreview).toMatchObject({
      kind: 'cms',
      preview: 12,
      behind: null,
      certs: null
    });
    expect(hostPreview?.['machines']).toMatchObject([
      { createdAt: '2026-11-15T08:00:00Z', updatedAt: '2026-11-15T08:05:00Z' }
    ]);
    const own = row(rows, 'acme').apps as Array<Record<string, unknown>>;
    expect(
      own.find((a) => a['app'] === 'cdwr-cms-pr-12-acme-dep')
    ).toMatchObject({ preview: 12, behind: null });
    // Production apps carry no marker
    expect(host.find((a) => a['app'] === 'cdwr-cms')).not.toHaveProperty(
      'preview'
    );
  });

  it('name a failed read under previews, never under fly', () => {
    const plain = readings().fly;
    const { rows } = buildRows(
      readings({
        fly: ok([
          ...(plain.ok ? plain.value : []),
          flyApp('cdwr-cms-pr-12', {
            preview: 12,
            certs: failed('not read'),
            machines: failed('no answer in 20000 ms')
          })
        ])
      })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      previews: 'cdwr-cms-pr-12: no answer in 20000 ms'
    });
  });

  it('raise no error on the row and give the host domains no preview', () => {
    const { rows } = buildRows(previews());
    const plain = buildRows(readings()).rows;
    expect(row(rows, SHARED_KEY).errors).toEqual(row(plain, SHARED_KEY).errors);
    expect(row(rows, 'acme').errors).toEqual(row(plain, 'acme').errors);
    expect(
      (row(rows, SHARED_KEY).domains as Array<{ app: string }>).map(
        (d) => d.app
      )
    ).not.toContain('cdwr-cms-pr-12');
  });
});

describe('health check paths', () => {
  const toml = (app: string, check: string) =>
    `app = '${app}'\n[http_service]\n  internal_port = 3000\n${check}`;
  const get = (path: string) =>
    `[[http_service.checks]]\n  method = 'GET'\n  path = '${path}'\n`;
  const checks = healthChecksOf({
    umami: toml('cdwr-umami', get('/api/heartbeat')),
    cms: toml('cdwr-cms', get('/api/health')),
    nocheck: toml('cdwr-builder', ''),
    broken: 'app = [',
    post: toml(
      'cdwr-post',
      "[[http_service.checks]]\n  method = 'POST'\n  path = '/x'\n"
    ),
    nomethod: toml('cdwr-open', "[[http_service.checks]]\n  path = '/open'\n")
  });

  it('reads the GET path by base app name, skipping a file with none or a broken one', () => {
    expect([...checks.keys()].sort()).toEqual([
      'cdwr-cms',
      'cdwr-open',
      'cdwr-umami'
    ]);
    expect(checks.get('cdwr-open')).toBe('/open');
  });

  it('gives an app the path of its base name, defaulting to /api/health', () => {
    expect(healthPath('cdwr-umami', checks)).toBe('/api/heartbeat');
    expect(healthPath('cdwr-cms-moon', checks)).toBe('/api/health');
    expect(healthPath('cdwr-unknown', checks)).toBe('/api/health');
    expect(healthPath('cdwr-umamix', checks)).toBe('/api/health');
  });

  it('prefers the longest base name', () => {
    const nested = new Map([
      ['cdwr-c', '/short'],
      ['cdwr-cms', '/long']
    ]);
    expect(healthPath('cdwr-cms-moon', nested)).toBe('/long');
    expect(healthPath('cdwr-cms', nested)).toBe('/long');
  });
});

describe('buildRows', () => {
  it('builds one row per tenant plus the shared row', () => {
    const { rows, prune } = buildRows(readings());
    expect(rows.map((r) => r.key)).toEqual(['acme', 'beta', SHARED_KEY]);
    expect(prune).toEqual(['acme', 'beta', SHARED_KEY]);
    expect(row(rows, 'acme')).toMatchObject({
      at: AT,
      name: 'Acme',
      deployment: 'acme-dep',
      status: 'active',
      db: {},
      errors: {}
    });
  });

  it('reads machines: state, region, memory, image and sha', () => {
    const { rows } = buildRows(readings());
    const apps = row(rows, 'acme').apps as { app: string }[];
    expect(apps.map((a) => a.app)).toEqual([
      'cdwr-cms-acme-dep',
      'cdwr-headless-acme-dep'
    ]);
    expect(apps[0]).toMatchObject({
      kind: 'cms',
      machines: [
        {
          id: 'm1',
          state: 'started',
          region: 'arn',
          memoryMb: 512,
          image: 'cdwr-cms:deployment-1',
          sha: 'abc1234def'
        }
      ],
      health: {
        ok: true,
        status: 200,
        ms: 40,
        reason: null,
        asleep: false,
        probe: null
      }
    });
    expect(row(rows, SHARED_KEY).apps).toHaveLength(1);
  });

  it('records a missing or odd GIT_SHA as null', () => {
    const odd = { ...machine, config: { env: { GIT_SHA: 'not a sha!' } } };
    const bare = { id: 'm2', state: 'stopped', region: 'ams' };
    const { rows } = buildRows(
      readings({
        fly: ok([flyApp('cdwr-cms', { machines: ok([odd, bare]) })])
      })
    );
    expect(row(rows, SHARED_KEY).apps).toMatchObject([
      {
        machines: [
          { sha: null, memoryMb: null, image: 'cdwr-cms:deployment-1' },
          { sha: null, memoryMb: null, image: null }
        ]
      }
    ]);
  });

  it('gives each domain its certificate state, unknown when unread, missing when absent', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, 'acme').domains).toEqual([
      {
        hostname: 'acme.example',
        app: 'cdwr-cms-acme-dep',
        primary: true,
        certificate: 'Ready',
        recordedCertificate: 'ready'
      },
      {
        hostname: 'www.acme.example',
        app: 'cdwr-headless-acme-dep',
        primary: false,
        certificate: 'Pending',
        recordedCertificate: null
      }
    ]);

    const missing = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms-acme-dep', { certs: ok([]) }),
          flyApp('cdwr-headless-acme-dep', { certs: ok([]) })
        ])
      })
    );
    const missingRow = row(missing.rows, 'acme');
    expect(
      (missingRow.domains as { certificate: string }[]).map(
        (d) => d.certificate
      )
    ).toEqual(['missing', 'missing']);
    expect(missingRow.errors).toEqual({});
  });

  it('looks a domain up on the app it names, the host app included', () => {
    const onHost: TenantRecord = {
      ...acme,
      domains: [
        {
          hostname: 'host.acme.example',
          app: 'cdwr-cms',
          primary: true,
          certificateStatus: null
        }
      ]
    };
    const { rows } = buildRows(
      readings({
        tenants: ok([onHost, beta]),
        fly: ok([
          flyApp('cdwr-cms', {
            certs: ok([
              { hostname: 'host.acme.example', clientStatus: 'Ready' }
            ])
          }),
          flyApp('cdwr-cms-acme-dep', { certs: ok([]) })
        ])
      })
    );
    const acmeRow = row(rows, 'acme');
    expect(acmeRow.domains).toMatchObject([
      { hostname: 'host.acme.example', app: 'cdwr-cms', certificate: 'Ready' }
    ]);
    expect(acmeRow.errors).toEqual({});
    expect(row(rows, SHARED_KEY).domains).toEqual([]);
  });

  it('reads a domain on its named app as missing when that app lacks it, without falling back', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms-acme-dep', {
            certs: ok([
              { hostname: 'acme.example', clientStatus: 'Ready' },
              { hostname: 'www.acme.example', clientStatus: 'Ready' }
            ])
          }),
          flyApp('cdwr-headless-acme-dep', { certs: ok([]) })
        ])
      })
    );
    expect(
      (row(rows, 'acme').domains as { certificate: string }[]).map(
        (d) => d.certificate
      )
    ).toEqual(['Ready', 'missing']);
  });

  it('falls back to the own apps when the named app was not read, and notes it when they lack it too', () => {
    const kindOnly: TenantRecord = {
      ...acme,
      domains: [
        {
          hostname: 'acme.example',
          app: 'cms',
          primary: true,
          certificateStatus: 'ready'
        },
        {
          hostname: 'www.acme.example',
          app: 'cdwr-headless-gone',
          primary: false,
          certificateStatus: null
        },
        {
          hostname: 'none.acme.example',
          app: null,
          primary: false,
          certificateStatus: null
        }
      ]
    };
    const { rows } = buildRows(
      readings({
        tenants: ok([kindOnly, beta]),
        fly: ok([flyApp('cdwr-cms-acme-dep')])
      })
    );
    const acmeRow = row(rows, 'acme');
    expect(
      (acmeRow.domains as { certificate: string }[]).map((d) => d.certificate)
    ).toEqual(['Ready', 'unknown', 'missing']);
    expect(acmeRow.errors).toEqual({
      certs: 'www.acme.example: cdwr-headless-gone was not read'
    });
  });

  it('notes a failed certificate read of a named app on another row, once', () => {
    const onHost: TenantRecord = {
      ...acme,
      domains: ['a.acme.example', 'b.acme.example'].map((hostname) => ({
        hostname,
        app: 'cdwr-cms',
        primary: false,
        certificateStatus: null
      }))
    };
    const { rows } = buildRows(
      readings({
        tenants: ok([onHost, beta]),
        fly: ok([flyApp('cdwr-cms', { certs: failed('fly timed out') })])
      })
    );
    const acmeRow = row(rows, 'acme');
    expect(
      (acmeRow.domains as { certificate: string }[]).map((d) => d.certificate)
    ).toEqual(['unknown', 'unknown']);
    expect(acmeRow.errors).toEqual({ certs: 'cdwr-cms: fly timed out' });
    expect(row(rows, SHARED_KEY).errors).toEqual({
      certs: 'cdwr-cms: fly timed out'
    });
  });

  it('lists the certificates of the host apps on the shared row', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms', {
            certs: ok([{ hostname: 'cms.example', clientStatus: 'Ready' }])
          }),
          flyApp('cdwr-umami', { certs: failed('nope') }),
          // An app of no known tenant also sits on the shared row, but is no host
          flyApp('cdwr-cms-gone', {
            certs: ok([{ hostname: 'gone.example', clientStatus: 'Pending' }])
          })
        ])
      })
    );
    expect(row(rows, SHARED_KEY).domains).toEqual([
      {
        hostname: 'cms.example',
        app: 'cms',
        primary: false,
        certificate: 'Ready',
        recordedCertificate: null
      }
    ]);
  });

  it('records a failed certificate read as unknown with the reason in errors', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms-acme-dep', {
            certs: failed(new Error('flyctl exploded\nsecond line'))
          }),
          flyApp('cdwr-headless-acme-dep', { certs: failed('timed out') })
        ])
      })
    );
    const acmeRow = row(rows, 'acme');
    expect(acmeRow.errors).toEqual({
      certs:
        'cdwr-cms-acme-dep: flyctl exploded second line; cdwr-headless-acme-dep: timed out'
    });
    expect(
      (acmeRow.domains as { certificate: string }[]).map((d) => d.certificate)
    ).toEqual(['unknown', 'unknown']);
    expect((acmeRow.apps as { certs: unknown }[])[0]?.certs).toBeNull();
  });

  it('records a failed machine read in errors without hiding the app', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([flyApp('cdwr-cms', { machines: failed('no machines') })])
      })
    );
    const shared = row(rows, SHARED_KEY);
    expect(shared.errors).toEqual({ fly: 'cdwr-cms: no machines' });
    expect(shared.apps).toMatchObject([{ app: 'cdwr-cms', machines: null }]);
  });

  it('keeps the health result of an app that is down', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms', {
            health: {
              ok: false,
              status: null,
              ms: 10_000,
              reason: null,
              asleep: false,
              probe: {
                ok: false,
                status: null,
                ms: 10_000,
                at: AT,
                error: 'timeout'
              }
            }
          })
        ])
      })
    );
    expect(row(rows, SHARED_KEY).apps).toMatchObject([
      { health: { ok: false, status: null, ms: 10_000 } }
    ]);
  });

  it('keeps the reason, asleep and the probe in the health of a row app, without the probe error', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms', {
            health: {
              ok: false,
              status: 502,
              ms: 30,
              reason: 'Machine m1 fails its check servicecheck-00-http-3000',
              asleep: false,
              probe: {
                ok: false,
                status: 502,
                ms: 30,
                at: '2026-11-15T02:45:00.000Z',
                error: 'secret detail'
              }
            }
          })
        ])
      })
    );
    const apps = row(rows, SHARED_KEY).apps as { health: unknown }[];
    expect(apps[0]?.health).toEqual({
      ok: false,
      status: 502,
      ms: 30,
      reason: 'Machine m1 fails its check servicecheck-00-http-3000',
      asleep: false,
      probe: {
        ok: false,
        status: 502,
        ms: 30,
        at: '2026-11-15T02:45:00.000Z'
      }
    });
    expect(JSON.stringify(apps)).not.toContain('secret detail');
  });

  it('places switches by tenant, host switches in the shared row', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, 'acme').switches).toEqual([
      { app: 'cms', environment: 'production', tenant: 'acme-dep', flag: 'on' }
    ]);
    expect(row(rows, 'beta').switches).toEqual([
      {
        app: 'headless',
        environment: 'production',
        tenant: 'beta',
        flag: 'off'
      }
    ]);
    expect(row(rows, SHARED_KEY).switches).toEqual([
      { app: 'cms', environment: 'production', tenant: null, flag: 'on' }
    ]);
  });

  it('marks a tenant app gated by tenant and kind, and leaves unknown out', () => {
    const { rows } = buildRows(
      readings({
        switches: ok([
          {
            app: 'cms',
            environment: 'production',
            tenant: 'acme-dep',
            flag: 'on',
            gated: true
          },
          {
            app: 'headless',
            environment: 'production',
            tenant: 'acme-dep',
            flag: 'on',
            gated: false
          },
          // Host switch: the shared cms stays unmarked
          {
            app: 'cms',
            environment: 'production',
            tenant: null,
            flag: 'on',
            gated: true
          }
        ])
      })
    );
    const acmeApps = row(rows, 'acme').apps as {
      kind: string;
      gated?: boolean;
    }[];
    expect(acmeApps.map((a) => [a.kind, a.gated])).toEqual([
      ['cms', true],
      ['headless', false]
    ]);
    // No Infisical entry for beta's app, and no gate on the shared row
    for (const key of ['beta', SHARED_KEY]) {
      for (const app of row(rows, key).apps as object[]) {
        expect(app).not.toHaveProperty('gated');
      }
    }
    // The switches column keeps its named fields
    expect(row(rows, 'acme').switches).toEqual([
      { app: 'cms', environment: 'production', tenant: 'acme-dep', flag: 'on' },
      {
        app: 'headless',
        environment: 'production',
        tenant: 'acme-dep',
        flag: 'on'
      }
    ]);
  });

  it('leaves gated out when Infisical was not read', () => {
    const { rows } = buildRows(readings({ switches: failed('no infisical') }));
    for (const app of row(rows, 'acme').apps as object[]) {
      expect(app).not.toHaveProperty('gated');
    }
  });

  it('puts the database figures in the shared row only', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, SHARED_KEY).db).toEqual({
      sizeBytes: 1000,
      sessions: 3,
      poolerSessions: 2,
      connections: 12,
      limit: 57,
      peak: { connections: 41, at: '2026-11-18T10:50:00.000Z' },
      opened: 140,
      byApplication: { Supavisor: 2, '(none)': 1 }
    });
    expect(row(rows, 'acme').db).toEqual({});
  });

  it('leaves the peak and sessions opened empty without a merged peak', () => {
    const { rows } = buildRows(readings({ dbPeak: null }));
    expect(row(rows, SHARED_KEY).db).toMatchObject({
      connections: 12,
      limit: 57,
      peak: null,
      opened: null
    });
  });

  it('names a failed whole source in the errors of every row it feeds', () => {
    const { rows } = buildRows(
      readings({
        fly: failed('fly down'),
        switches: failed('no infisical')
      })
    );
    for (const r of rows) {
      expect(r.errors).toEqual({ fly: 'fly down', switches: 'no infisical' });
    }
    expect(row(rows, 'acme').apps).toEqual([]);
  });

  it('with the tenants unread: only the shared row, errors on tenants and db, nothing to prune', () => {
    const { tenants, db: dbReading } = splitDatabase(failed('psql failed'));
    const { rows, prune } = buildRows(readings({ tenants, db: dbReading }));
    expect(rows.map((r) => r.key)).toEqual([SHARED_KEY]);
    expect(rows[0]?.errors).toEqual({
      tenants: 'psql failed',
      db: 'psql failed'
    });
    expect(rows[0]?.apps).toHaveLength(1);
    expect(rows[0]?.switches).toEqual([
      { app: 'cms', environment: 'production', tenant: null, flag: 'on' }
    ]);
    expect(prune).toBeNull();
  });

  it('records a failed database read apart from the tenants when only db fails', () => {
    const { rows } = buildRows(readings({ db: failed('no stats') }));
    expect(row(rows, SHARED_KEY).errors).toEqual({ db: 'no stats' });
    expect(row(rows, SHARED_KEY).db).toEqual({});
  });

  it('says so when the role sees only its own sessions, and keeps the figures', () => {
    const { rows } = buildRows(
      readings({ db: ok({ ...db, seesAllSessions: false }) })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      db: 'platform role lacks pg_read_all_stats: connections counts only its own sessions'
    });
    expect(row(rows, SHARED_KEY).db).toMatchObject({
      sessions: 3,
      connections: null,
      byApplication: {}
    });
  });
});

describe('the sentry column', () => {
  it('counts the tenant, with its top issue; a tenant absent from the result has 0 and 0', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, 'acme').sentry).toEqual({
      org: 'cdwr',
      count24h: 3,
      open24h: 2,
      count7d: 10,
      top: { shortId: 'CDWR-1', level: 'error', count: 3, title: 'Boom' },
      fresh: []
    });
    expect(row(rows, 'beta').sentry).toEqual({
      org: 'cdwr',
      count24h: 0,
      open24h: 0,
      count7d: 1,
      top: null,
      fresh: []
    });
    expect(row(rows, SHARED_KEY).sentry).toEqual({
      org: 'cdwr',
      count24h: 0,
      open24h: 0,
      count7d: 0,
      top: null,
      fresh: []
    });
  });

  it('carries the untagged counts and top issue on the shared row', () => {
    const { rows } = buildRows(
      readings({
        sentry: ok({
          org: 'cdwr',
          day: { [SHARED_KEY]: 27 },
          week: { [SHARED_KEY]: 40 },
          open: { [SHARED_KEY]: 9 },
          fresh: {},
          tops: {
            [SHARED_KEY]: ok({
              shortId: 'CDWR-9',
              level: 'error',
              count: 20,
              title: 'Host boom'
            })
          }
        })
      })
    );
    expect(row(rows, SHARED_KEY).sentry).toEqual({
      org: 'cdwr',
      count24h: 27,
      open24h: 9,
      count7d: 40,
      top: { shortId: 'CDWR-9', level: 'error', count: 20, title: 'Host boom' },
      fresh: []
    });
  });

  it('cleans the title of urls and cuts it to 120 characters', () => {
    const read = {
      org: 'cdwr',
      day: { acme: 1 },
      week: { acme: 1 },
      open: { acme: 1 },
      fresh: {},
      tops: {
        acme: ok({
          shortId: 'CDWR-2',
          level: 'error',
          count: 1,
          title: `fetch https://x.io/a?b=1   failed\n${'y'.repeat(300)}`
        })
      }
    };
    const { top } = sentrySignal(read, 'acme');
    expect(top?.title).toHaveLength(120);
    expect(top?.title.startsWith('fetch [url] failed yyy')).toBe(true);
    expect(plainText('a\n b', 10)).toBe('a b');
  });

  it('names a failed read on every row and never records zero errors', () => {
    const { rows } = buildRows(readings({ sentry: failed('not configured') }));
    for (const r of rows) {
      expect(r.errors).toEqual({ sentry: 'not configured' });
      expect(r.sentry).toEqual({});
    }
  });

  it('names a failed top issue read on its tenant, leaving the counts', () => {
    const { rows } = buildRows(
      readings({
        sentry: ok({
          org: 'cdwr',
          day: { acme: 3 },
          week: { acme: 3 },
          open: { acme: 3 },
          fresh: {},
          tops: { acme: failed('Sentry answered 500') }
        })
      })
    );
    expect(row(rows, 'acme').errors).toEqual({
      sentry: 'top issue: Sentry answered 500'
    });
    expect(row(rows, 'acme').sentry).toMatchObject({ count24h: 3, top: null });
  });

  it('carries the new issues of a tenant, cleaned like the top issue', () => {
    const read = {
      org: 'cdwr',
      day: { acme: 1 },
      week: { acme: 1 },
      open: { acme: 1 },
      tops: {},
      fresh: {
        acme: ok([
          {
            shortId: 'CDWR-7',
            level: 'error',
            title: `fetch https://x.io/a?b=1 failed\n${'z'.repeat(300)}`,
            firstSeen: '2026-11-22T09:30:00Z'
          }
        ])
      }
    };
    const { fresh } = sentrySignal(read, 'acme');
    expect(fresh).toHaveLength(1);
    expect(fresh?.[0]).toMatchObject({
      shortId: 'CDWR-7',
      firstSeen: '2026-11-22T09:30:00Z'
    });
    expect(fresh?.[0]?.title).toHaveLength(120);
    expect(fresh?.[0]?.title.startsWith('fetch [url] failed zzz')).toBe(true);
  });

  it('names a failed new-issues read on its tenant, with fresh null', () => {
    const { rows } = buildRows(
      readings({
        sentry: ok({
          org: 'cdwr',
          day: { acme: 3 },
          week: { acme: 3 },
          open: { acme: 3 },
          tops: {},
          fresh: { acme: failed('Sentry answered 500') }
        })
      })
    );
    expect(row(rows, 'acme').errors).toEqual({
      sentry: 'new issues: Sentry answered 500'
    });
    expect(row(rows, 'acme').sentry).toMatchObject({ fresh: null });
  });
});

describe('the visitors column', () => {
  it('lists the seven days before today, oldest first, a missing day as 0', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, 'acme').visitors).toEqual({
      today: 5,
      days: [
        { date: '2026-11-08', visitors: 0 },
        { date: '2026-11-09', visitors: 0 },
        { date: '2026-11-10', visitors: 0 },
        { date: '2026-11-11', visitors: 0 },
        { date: '2026-11-12', visitors: 0 },
        { date: '2026-11-13', visitors: 0 },
        { date: '2026-11-14', visitors: 9 }
      ]
    });
  });

  it('leaves a tenant without a statistics website empty, with no error', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, 'beta').visitors).toEqual({});
    expect(row(rows, 'beta').errors).toEqual({});
    expect(row(rows, SHARED_KEY).visitors).toEqual({});
  });

  it('names a failed read on the tenant, not as zero visitors', () => {
    const { rows } = buildRows(
      readings({ visitors: { acme: failed('not configured') } })
    );
    expect(row(rows, 'acme').errors).toEqual({ umami: 'not configured' });
    expect(row(rows, 'acme').visitors).toEqual({});
  });

  it('names a tenant with a website that was not read', () => {
    const { rows } = buildRows(readings({ visitors: {} }));
    expect(row(rows, 'acme').errors).toEqual({ umami: 'not read' });
  });

  it('keeps a day that really had 0 visitors apart from a failure', () => {
    expect(visitorsSignal({ today: 0, days: [] }, ['2026-11-14'])).toEqual({
      today: 0,
      days: [{ date: '2026-11-14', visitors: 0 }]
    });
  });
});

describe('Stockholm days', () => {
  it('names the day by the clock in Stockholm', () => {
    expect(stockholmDay(Date.parse('2026-11-14T23:30:00Z'))).toBe('2026-11-15');
    expect(stockholmDay(Date.parse('2026-06-30T21:59:00Z'))).toBe('2026-06-30');
    expect(stockholmDay(Date.parse('2026-06-30T22:00:00Z'))).toBe('2026-07-01');
  });

  it('starts the day at local midnight, through the switches of summer time', () => {
    expect(dayStart('2026-11-15')).toBe(Date.parse('2026-11-14T23:00:00Z'));
    expect(dayStart('2026-07-01')).toBe(Date.parse('2026-06-30T22:00:00Z'));
    expect(dayStart('2026-03-29')).toBe(Date.parse('2026-03-28T23:00:00Z'));
    expect(dayStart('2026-10-25')).toBe(Date.parse('2026-10-24T22:00:00Z'));
  });

  it('lists the days before a day, oldest first', () => {
    expect(daysBefore('2026-03-01', 3)).toEqual([
      '2026-02-26',
      '2026-02-27',
      '2026-02-28'
    ]);
  });

  it('counts the minutes past midnight by the clock in Stockholm, winter and summer', () => {
    expect(stockholmMinutes(Date.parse('2026-12-01T02:40:00Z'))).toBe(220);
    expect(stockholmMinutes(Date.parse('2026-07-01T01:40:00Z'))).toBe(220);
    expect(stockholmMinutes(Date.parse('2026-12-01T23:30:00Z'))).toBe(30);
  });
});

describe('flyHealth', () => {
  const AT_TICK = '2026-12-01T03:00:00.000Z';
  const started = (checks: Array<{ name: string; status: string }>) => ({
    id: 'm1',
    state: 'started',
    region: 'arn',
    checks
  });
  const stateOnly = (id: string, state: string): MachineInput => ({
    id,
    state,
    region: 'arn'
  });

  const none = { replacing: {}, critical: {} };
  const critical = () =>
    started([{ name: 'servicecheck-00-http-3000', status: 'critical' }]);

  it('does not call a critical check down on its first tick, but remembers it', () => {
    const health = flyHealth(ok([critical()]), none, AT_TICK);
    expect(health.reason).toBeNull();
    expect(health.critical).toEqual({ m1: AT_TICK });
    expect(health.asleep).toBe(false);
  });

  it('is down, naming the machine, the check and the first time, when a started machine is critical on the second tick', () => {
    const since = '2026-12-01T02:50:00.000Z';
    const health = flyHealth(
      ok([critical()]),
      { replacing: {}, critical: { m1: since } },
      AT_TICK
    );
    expect(health.reason).toBe(
      `Machine m1 fails its check servicecheck-00-http-3000 since ${since}`
    );
    expect(health.critical).toEqual({ m1: since });
  });

  it.each([
    ['passing', ok([started([{ name: 'c', status: 'passing' }])])],
    ['gone', ok([])],
    ['no longer started', ok([stateOnly('m1', 'stopped')])]
  ])(
    'clears a machine critical on the tick before once it is %s',
    (_, machines) => {
      const health = flyHealth(
        machines,
        { replacing: {}, critical: { m1: '2026-12-01T02:50:00.000Z' } },
        AT_TICK
      );
      expect(health.reason).toBeNull();
      expect(health.critical).toEqual({});
    }
  );

  it.each(['warning', 'passing'])('is not down for a %s check', (status) => {
    const health = flyHealth(
      ok([started([{ name: 'servicecheck-00-http-3000', status }])]),
      { replacing: {}, critical: { m1: '2026-12-01T02:50:00.000Z' } },
      AT_TICK
    );
    expect(health.reason).toBeNull();
    expect(health.critical).toEqual({});
  });

  it('ignores the stale critical check of a suspended machine', () => {
    const health = flyHealth(
      ok([
        {
          id: 'm1',
          state: 'suspended',
          region: 'arn',
          checks: [{ name: 'servicecheck-00-http-3000', status: 'critical' }]
        }
      ]),
      { replacing: {}, critical: { m1: '2026-12-01T02:50:00.000Z' } },
      AT_TICK
    );
    expect(health.reason).toBeNull();
    expect(health.asleep).toBe(true);
  });

  it('is down when a machine failed', () => {
    const health = flyHealth(ok([stateOnly('m1', 'failed')]), none, AT_TICK);
    expect(health.reason).toContain('m1');
    expect(health.reason).toContain('failed');
  });

  it('does not call a machine replacing on its first tick down, but remembers it', () => {
    const health = flyHealth(ok([stateOnly('m1', 'replacing')]), none, AT_TICK);
    expect(health.reason).toBeNull();
    expect(health.replacing).toEqual({ m1: AT_TICK });
  });

  it('is down when a machine reads replacing on the second tick', () => {
    const since = '2026-12-01T02:50:00.000Z';
    const health = flyHealth(
      ok([stateOnly('m1', 'replacing')]),
      { replacing: { m1: since }, critical: {} },
      AT_TICK
    );
    expect(health.reason).toContain('m1');
    expect(health.reason).toContain(since);
    expect(health.replacing).toEqual({ m1: since });
  });

  it('is asleep, with no reason, when every machine is suspended or stopped', () => {
    const health = flyHealth(
      ok([stateOnly('m1', 'suspended'), stateOnly('m2', 'stopped')]),
      none,
      AT_TICK
    );
    expect(health).toEqual({
      reason: null,
      asleep: true,
      replacing: {},
      critical: {}
    });
  });

  it('is not asleep when one machine runs, or when there are none', () => {
    expect(
      flyHealth(
        ok([stateOnly('m1', 'suspended'), stateOnly('m2', 'started')]),
        none,
        AT_TICK
      ).asleep
    ).toBe(false);
    expect(flyHealth(ok([]), none, AT_TICK).asleep).toBe(false);
  });

  it('gives no reason for machines that were not read, keeping what the tick before saw', () => {
    const since = {
      replacing: { m1: '2026-12-01T02:50:00.000Z' },
      critical: { m2: '2026-12-01T02:50:00.000Z' }
    };
    expect(flyHealth(failed('fly down'), since, AT_TICK)).toEqual({
      reason: null,
      asleep: false,
      ...since
    });
  });

  it('names every failing check of a machine in one reason', () => {
    const since = '2026-12-01T02:50:00.000Z';
    const health = flyHealth(
      ok([
        started([
          { name: 'http', status: 'critical' },
          { name: 'tcp', status: 'critical' }
        ])
      ]),
      { replacing: {}, critical: { m1: since } },
      AT_TICK
    );
    expect(health.reason).toBe(
      `Machine m1 fails its checks http, tcp since ${since}`
    );
  });
});

describe('probeTargets', () => {
  const names = ['cdwr-cms', 'cdwr-headless-acme'];
  const probe = (okay: boolean): ProbeRecord => ({
    ok: okay,
    status: okay ? 200 : 502,
    ms: 20,
    at: '2026-11-30T02:45:00.000Z'
  });
  const state = (over: Partial<PlatformHealth> = {}): PlatformHealth => ({
    ...emptyHealth(),
    ...over
  });

  it('is due nothing before 03:40 in Stockholm', () => {
    const now = Date.parse('2026-12-01T02:39:00Z');
    expect(probeTargets(names, state(), now)).toEqual({
      all: false,
      apps: []
    });
  });

  it('still targets an app whose last request failed before 03:40', () => {
    const now = Date.parse('2026-12-01T02:39:00Z');
    const kept = state({
      day: '2026-11-30',
      probes: { 'cdwr-cms': probe(true), 'cdwr-headless-acme': probe(false) }
    });
    expect(probeTargets(names, kept, now)).toEqual({
      all: false,
      apps: ['cdwr-headless-acme']
    });
  });

  it('targets every app from 03:40 on a day the state does not name', () => {
    const now = Date.parse('2026-12-01T02:40:00Z');
    expect(probeTargets(names, state(), now)).toEqual({
      all: true,
      apps: names
    });
    expect(
      probeTargets(names, state({ day: '2026-11-30' }), now + 3_600_000)
    ).toEqual({ all: true, apps: names });
  });

  it('targets only the failed apps the same day after the round', () => {
    const now = Date.parse('2026-12-01T09:00:00Z');
    const done = state({
      day: '2026-12-01',
      probes: { 'cdwr-cms': probe(true), 'cdwr-headless-acme': probe(false) }
    });
    expect(probeTargets(names, done, now)).toEqual({
      all: false,
      apps: ['cdwr-headless-acme']
    });
    expect(probeTargets(names, state({ day: '2026-12-01' }), now)).toEqual({
      all: false,
      apps: []
    });
  });

  it('counts 03:40 by summer time in summer', () => {
    expect(
      probeTargets(names, state(), Date.parse('2026-07-01T01:39:00Z'))
    ).toEqual({ all: false, apps: [] });
    expect(
      probeTargets(names, state(), Date.parse('2026-07-01T01:40:00Z'))
    ).toEqual({ all: true, apps: names });
  });
});

describe('withHealth', () => {
  const NOW = Date.parse('2026-12-01T02:45:00Z');
  const AT_NOW = new Date(NOW).toISOString();
  const app = (name: string, machines: MachineInput[]) => ({
    name,
    machines: ok(machines),
    certs: ok([])
  });
  const running: MachineInput = { id: 'm1', state: 'started', region: 'arn' };
  const record = (okay: boolean, status: number | null): ProbeRecord => ({
    ok: okay,
    status,
    ms: 25,
    at: AT_NOW
  });

  it('makes an app down when its request failed, with the probe status as evidence', () => {
    const { apps } = withHealth(
      [app('cdwr-cms', [running])],
      emptyHealth(),
      { 'cdwr-cms': record(false, 502) },
      true,
      NOW
    );
    expect(apps[0]?.health).toMatchObject({
      ok: false,
      status: 502,
      ms: 25,
      reason: null,
      probe: { ok: false, status: 502 }
    });
  });

  it('is ok for an app with no request and no reason', () => {
    const { apps } = withHealth(
      [app('cdwr-cms', [running])],
      emptyHealth(),
      {},
      false,
      NOW
    );
    expect(apps[0]?.health).toEqual({
      ok: true,
      status: null,
      ms: null,
      reason: null,
      asleep: false,
      probe: null
    });
  });

  it('keeps the previous request of an app not asked this tick', () => {
    const before = record(false, 503);
    const { apps, next } = withHealth(
      [app('cdwr-cms', [running])],
      { ...emptyHealth(), probes: { 'cdwr-cms': before } },
      {},
      false,
      NOW
    );
    expect(apps[0]?.health.probe).toEqual(before);
    expect(apps[0]?.health.ok).toBe(false);
    expect(next.probes).toEqual({ 'cdwr-cms': before });
  });

  it('replaces the previous request with this tick', () => {
    const fresh = record(true, 200);
    const { apps, next } = withHealth(
      [app('cdwr-cms', [running])],
      { ...emptyHealth(), probes: { 'cdwr-cms': record(false, 503) } },
      { 'cdwr-cms': fresh },
      false,
      NOW
    );
    expect(apps[0]?.health.ok).toBe(true);
    expect(next.probes).toEqual({ 'cdwr-cms': fresh });
  });

  it('sets the day only when the nightly round went out', () => {
    const state = { ...emptyHealth(), day: '2026-11-30' };
    expect(withHealth([], state, {}, true, NOW).next.day).toBe('2026-12-01');
    expect(withHealth([], state, {}, false, NOW).next.day).toBe('2026-11-30');
  });

  it('carries only the machines still replacing', () => {
    const state = {
      ...emptyHealth(),
      replacing: {
        'cdwr-cms': { m1: '2026-12-01T02:35:00.000Z' },
        'cdwr-headless-acme': { m9: '2026-12-01T02:35:00.000Z' }
      }
    };
    const { next } = withHealth(
      [
        app('cdwr-cms', [{ id: 'm1', state: 'replacing', region: 'arn' }]),
        app('cdwr-headless-acme', [
          { id: 'm9', state: 'started', region: 'arn' },
          { id: 'm8', state: 'replacing', region: 'arn' }
        ])
      ],
      state,
      {},
      false,
      NOW
    );
    expect(next.replacing).toEqual({
      'cdwr-cms': { m1: '2026-12-01T02:35:00.000Z' },
      'cdwr-headless-acme': { m8: AT_NOW }
    });
  });

  it('carries only the machines still critical, and is down only for one seen before', () => {
    const first = '2026-12-01T02:35:00.000Z';
    const failing = [{ name: 'servicecheck-00-http-3000', status: 'critical' }];
    const state = {
      ...emptyHealth(),
      critical: {
        'cdwr-cms': { m1: first },
        'cdwr-headless-acme': { m9: first }
      }
    };
    const { apps, next } = withHealth(
      [
        app('cdwr-cms', [
          { id: 'm1', state: 'started', region: 'arn', checks: failing }
        ]),
        app('cdwr-headless-acme', [
          { id: 'm9', state: 'started', region: 'arn' },
          { id: 'm8', state: 'started', region: 'arn', checks: failing }
        ])
      ],
      state,
      {},
      false,
      NOW
    );
    expect(next.critical).toEqual({
      'cdwr-cms': { m1: first },
      'cdwr-headless-acme': { m8: AT_NOW }
    });
    expect(apps.map((a) => a.health.ok)).toEqual([false, true]);
  });

  it('is ok and asleep for an app with every machine suspended and no request', () => {
    const { apps } = withHealth(
      [app('cdwr-cms', [{ id: 'm1', state: 'suspended', region: 'arn' }])],
      emptyHealth(),
      {},
      false,
      NOW
    );
    expect(apps[0]?.health).toMatchObject({
      ok: true,
      asleep: true,
      reason: null,
      probe: null
    });
  });
});

describe('runResults', () => {
  const r = (
    run_id: number,
    run_attempt: number,
    name: string
  ): DeployAppResultRow => ({
    run_id,
    run_attempt,
    name,
    app: null,
    tenant: null,
    project: 'cms',
    outcome: 'deployed',
    failure_class: null,
    error_line: null,
    still_serving: null,
    checked_at: AT
  });

  it("keeps the rows of the run's newest attempt only", () => {
    const rows = [r(1, 1, 'a'), r(1, 2, 'b'), r(1, 2, 'c'), r(2, 5, 'other')];
    expect(runResults(rows, 1).map((x) => x.name)).toEqual(['b', 'c']);
  });

  it('is empty for a run with no rows', () => {
    expect(runResults([r(1, 1, 'a')], 9)).toEqual([]);
    expect(runResults([], 9)).toEqual([]);
  });
});

describe('the deploy column', () => {
  it('goes to the shared row only', () => {
    const { rows } = buildRows(readings());
    expect(row(rows, SHARED_KEY).deploy).toEqual({ ...deploy, apps: [] });
    expect(row(rows, 'acme').deploy).toEqual({});
  });

  describe('apps', () => {
    const result = (over: Partial<DeployAppResultRow>): DeployAppResultRow => ({
      run_id: 42,
      run_attempt: 1,
      name: 'cms',
      app: 'cdwr-cms',
      tenant: null,
      project: 'cms',
      outcome: 'deployed',
      failure_class: null,
      error_line: null,
      still_serving: null,
      checked_at: AT,
      ...over
    });
    const failedAcme = result({
      name: 'cms (acme-dep)',
      app: 'cdwr-cms-acme-dep',
      tenant: 'acme-dep',
      outcome: 'failed',
      failure_class: 'transient',
      error_line: 'Error: timeout',
      still_serving: true
    });

    it('places each result on its row: tenant app by deployment name, host app on _shared', () => {
      const { rows } = buildRows(
        readings({ deployApps: [result({}), failedAcme] })
      );
      expect(row(rows, SHARED_KEY).deploy).toMatchObject({
        apps: [
          {
            name: 'cms',
            app: 'cdwr-cms',
            row: SHARED_KEY,
            outcome: 'deployed'
          },
          {
            name: 'cms (acme-dep)',
            app: 'cdwr-cms-acme-dep',
            tenant: 'acme-dep',
            project: 'cms',
            row: 'acme',
            outcome: 'failed',
            failureClass: 'transient',
            errorLine: 'Error: timeout',
            stillServing: true
          }
        ]
      });
    });

    it('places a result with no app by its tenant, and one with no known tenant nowhere', () => {
      const { rows } = buildRows(
        readings({
          deployApps: [
            result({ app: null, name: 'cms (beta)', tenant: 'beta' }),
            result({ app: null, name: 'cms (gone)', tenant: 'gone' })
          ]
        })
      );
      const apps = (
        row(rows, SHARED_KEY).deploy as { apps: { row: unknown }[] }
      ).apps;
      expect(apps.map((a) => a.row)).toEqual(['beta', null]);
    });

    it('places no tenant result when the tenants were not read', () => {
      const { rows } = buildRows(
        readings({
          tenants: failed('no supabase'),
          deployApps: [
            result({ app: null, name: 'cms (beta)', tenant: 'beta' }),
            failedAcme
          ]
        })
      );
      const apps = (
        row(rows, SHARED_KEY).deploy as { apps: { row: unknown }[] }
      ).apps;
      expect(apps[0]?.row).toBeNull();
    });
  });

  it('names a failed read on the shared row, leaving the column empty', () => {
    const { rows } = buildRows(
      readings({ deploy: failed('GitHub answered 403') })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      github: 'GitHub answered 403'
    });
    expect(row(rows, SHARED_KEY).deploy).toEqual({});
    expect(row(rows, 'acme').errors).toEqual({});
  });

  it('takes the conclusion of the deploy job', () => {
    const job = (name: string, conclusion: string | null) => ({
      name,
      conclusion
    });
    expect(
      deployConclusion([job('build', 'success'), job('deploy', 'success')])
    ).toBe('success');
    expect(deployConclusion([job('deploy', 'failure')])).toBe('failure');
    expect(deployConclusion([job('deploy', 'skipped')])).toBe('skipped');
    expect(deployConclusion([job('deploy', 'cancelled')])).toBe('cancelled');
    expect(deployConclusion([job('build', 'failure')])).toBe('none');
    expect(deployConclusion([])).toBe('none');
    expect(
      deployConclusion([
        job('deploy (a)', 'success'),
        job('deploy (b)', 'failure')
      ])
    ).toBe('failure');
    expect(
      deployConclusion([
        job('deploy (a)', 'success'),
        job('deploy (b)', 'skipped')
      ])
    ).toBe('success');
    expect(deployConclusion([job('deployment', 'failure')])).toBe('none');
  });
});

describe('the backup column', () => {
  const read: BackupRead = {
    newest: {
      name: 'cms-production-2026-11-15T03-00-00',
      takenAt: '2026-11-15T03:00:00Z',
      bytes: 1234
    },
    count: 7,
    lastRun: ok({ at: '2026-11-15T03:00:09.000Z', ok: true, error: null })
  };

  it('goes to the shared row only, with exactly the contract fields', () => {
    const { rows } = buildRows(readings({ backup: read }));
    expect(row(rows, SHARED_KEY).backup).toEqual({
      newest: 'cms-production-2026-11-15T03-00-00',
      newestAt: '2026-11-15T03:00:00Z',
      count: 7,
      bytes: 1234,
      lastRun: { at: '2026-11-15T03:00:09.000Z', ok: true, error: null }
    });
    expect(row(rows, 'acme').backup).toEqual({});
    expect(row(rows, 'beta').backup).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('is empty when nothing was read, with no error', () => {
    const { rows } = buildRows(readings({ backup: null }));
    expect(row(rows, SHARED_KEY).backup).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('has no newest and no size when there is no dump, only a status', () => {
    const { rows } = buildRows(
      readings({
        backup: {
          newest: null,
          count: 0,
          lastRun: ok({ at: 'x', ok: false, error: 'pg_dump failed' })
        }
      })
    );
    expect(row(rows, SHARED_KEY).backup).toEqual({
      newest: null,
      newestAt: null,
      count: 0,
      bytes: null,
      lastRun: { at: 'x', ok: false, error: 'pg_dump failed' }
    });
  });

  it('cleans the error of the last run and cuts it to 200 characters', () => {
    const { rows } = buildRows(
      readings({
        backup: {
          ...read,
          lastRun: ok({
            at: 'x',
            ok: false,
            error: `connect postgres://u:pw@h/db ${'z'.repeat(300)}`
          })
        }
      })
    );
    const { lastRun } = row(rows, SHARED_KEY).backup as {
      lastRun: { error: string };
    };
    expect(lastRun.error).toHaveLength(200);
    expect(lastRun.error.startsWith('connect [url] zzz')).toBe(true);
  });

  it('names an unreadable status file under backup and leaves lastRun null', () => {
    const { rows } = buildRows(
      readings({
        backup: { ...read, lastRun: failed('backup-status.json is bad') }
      })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      backup: 'backup-status.json is bad'
    });
    expect(row(rows, SHARED_KEY).backup).toMatchObject({
      count: 7,
      lastRun: null
    });
    expect(row(rows, 'acme').errors).toEqual({});
  });
});

describe('the showcase column', () => {
  const reset = {
    slug: 'acme',
    resetAt: '2026-11-15T01:30:00.000Z',
    outcome: 'failed'
  };

  it('goes to the showcase tenant only, matched by slug', () => {
    const { rows } = buildRows(readings({ showcase: ok([reset]) }));
    expect(row(rows, 'acme').showcase).toEqual({
      resetAt: '2026-11-15T01:30:00.000Z',
      outcome: 'failed'
    });
    expect(row(rows, 'beta').showcase).toEqual({});
    expect(row(rows, SHARED_KEY).showcase).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('keeps a null time and outcome as null', () => {
    const { rows } = buildRows(
      readings({
        showcase: ok([{ slug: 'beta', resetAt: null, outcome: null }])
      })
    );
    expect(row(rows, 'beta').showcase).toEqual({
      resetAt: null,
      outcome: null
    });
  });

  it('names a failed read on the shared row and writes no data', () => {
    const { rows } = buildRows(
      readings({ showcase: failed('psql failed (1): permission denied') })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      showcase: 'psql failed (1): permission denied'
    });
    expect(row(rows, 'acme').showcase).toEqual({});
    expect(row(rows, 'acme').errors).toEqual({});
    expect(rows).toHaveLength(3);
  });

  it('parses what platform-showcase.sql prints, and nothing else', () => {
    expect(parseShowcaseSql(`${JSON.stringify([reset])}\n`)).toEqual([reset]);
    expect(parseShowcaseSql('[]')).toEqual([]);
    expect(() => parseShowcaseSql('{"slug":"x"}')).toThrow(
      'psql did not print the expected JSON'
    );
  });
});

describe('the mail column', () => {
  const app = (name: string, over: Partial<MailAppRecord> = {}) => ({
    name,
    enabled: true,
    relayHost: 'smtp-relay.brevo.com',
    relayPort: 587,
    sender: 'Codeware <no-reply@codeware.se>',
    bootedAt: '2026-11-15T08:00:00.000Z',
    lastSuccessAt: '2026-11-15T09:00:00.000Z',
    lastFailureAt: null,
    lastFailureCode: null,
    day: '2026-11-15',
    sentDay: 10,
    failedDay: 0,
    ...over
  });
  const mail = ok({
    apps: [
      app('cdwr-cms', { sentDay: 100 }),
      app('cdwr-cms-acme-dep', { sentDay: 40, failedDay: 2 }),
      // An earlier day counts nothing today
      app('cdwr-cms-gone', { day: '2026-11-14', sentDay: 250 }),
      // A headless app sends no mail, and an unknown name belongs to no row
      app('local', { sentDay: 5 })
    ],
    senders: [
      {
        slug: 'acme',
        kind: 'own',
        address: 'info@acme.example',
        domain: 'acme.example'
      },
      { slug: 'beta', kind: 'default', address: null, domain: null }
    ]
  });

  it("puts a tenant's own cms app and its sender on its row", () => {
    const { rows } = buildRows(readings({ mail }));
    expect(row(rows, 'acme').mail).toEqual({
      app: app('cdwr-cms-acme-dep', { sentDay: 40, failedDay: 2 }),
      sender: {
        kind: 'own',
        address: 'info@acme.example',
        domain: 'acme.example'
      }
    });
    expect(row(rows, 'beta').mail).toEqual({
      app: null,
      sender: { kind: 'default', address: null, domain: null }
    });
  });

  it("puts the host cms and the day's sends over every app on the shared row", () => {
    const { rows } = buildRows(readings({ mail }));
    expect(row(rows, SHARED_KEY).mail).toEqual({
      app: app('cdwr-cms', { sentDay: 100 }),
      day: '2026-11-15',
      dayTotal: 145,
      dayLimit: 300
    });
  });

  it('leaves a preview app out of a row mail, though its owner is the tenant', () => {
    const { rows } = buildRows(
      readings({
        mail: ok({
          apps: [
            app('cdwr-cms-acme-dep', { sentDay: 40 }),
            app('cdwr-cms-pr-12-acme-dep', { sentDay: 3 })
          ],
          senders: []
        })
      })
    );
    expect(row(rows, 'acme').mail).toMatchObject({
      app: { name: 'cdwr-cms-acme-dep' }
    });
  });

  it('reads an unknown sender kind as the default', () => {
    const { rows } = buildRows(
      readings({
        mail: ok({
          apps: [],
          senders: [{ slug: 'beta', kind: null, address: null, domain: null }]
        })
      })
    );
    expect(row(rows, 'beta').mail).toMatchObject({
      sender: { kind: 'default' }
    });
  });

  it('names a failed read on the shared row and writes no data', () => {
    const { rows } = buildRows(
      readings({ mail: failed('psql failed (1): permission denied') })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      mail: 'psql failed (1): permission denied'
    });
    expect(row(rows, 'acme').mail).toEqual({});
    expect(row(rows, SHARED_KEY).mail).toEqual({});
    expect(row(rows, 'acme').errors).toEqual({});
  });

  it('parses what platform-mail.sql prints, and nothing else', () => {
    const printed = { apps: [app('cdwr-cms')], senders: [] };
    expect(parseMailSql(`${JSON.stringify(printed)}\n`)).toEqual(printed);
    expect(() => parseMailSql('[]')).toThrow(
      'psql did not print the expected JSON'
    );
  });
});

describe('the drift column', () => {
  const read: SweepRead = {
    at: '2026-11-15T03:10:00.000Z',
    findings: [
      {
        key: 'orphan-app:cdwr-cms-pr-12',
        rule: 'orphan-app',
        subject: 'cdwr-cms-pr-12',
        message: 'Preview app cdwr-cms-pr-12 outlived its closed pull request',
        fix: 'fly apps destroy cdwr-cms-pr-12 --yes'
      }
    ],
    unchecked: [{ rule: 'orphan-database', reason: 'no pg-preview access' }]
  };

  // The preview app of the finding is still on Fly
  const present = ok(['cdwr-cms-pr-12']);

  it('goes to the shared row only, with exactly the contract fields', () => {
    const { rows } = buildRows(
      readings({ sweep: ok(read), flyNames: present })
    );
    expect(row(rows, SHARED_KEY).drift).toEqual(read);
    expect(row(rows, 'acme').drift).toEqual({});
    expect(row(rows, 'beta').drift).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('is empty when the sweep never ran, with no error', () => {
    const { rows } = buildRows(readings({ sweep: null }));
    expect(row(rows, SHARED_KEY).drift).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('names a file that does not parse under sweep, never as no findings', () => {
    const { rows } = buildRows(
      readings({ sweep: failed('sweep.json has an unexpected shape') })
    );
    expect(row(rows, SHARED_KEY).drift).toEqual({});
    expect(row(rows, SHARED_KEY).errors).toEqual({
      sweep: 'sweep.json has an unexpected shape'
    });
    expect(row(rows, 'acme').errors).toEqual({});
  });

  it('keeps only the contract fields, cleaned and cut', () => {
    const { rows } = buildRows(
      readings({
        flyNames: present,
        sweep: ok({
          ...read,
          findings: [
            {
              ...read.findings[0],
              message: `reach postgres://u:pw@h/db ${'z'.repeat(300)}`,
              extra: 'dropped'
            } as SweepRead['findings'][number]
          ]
        })
      })
    );
    const { findings } = row(rows, SHARED_KEY).drift as {
      findings: SweepRead['findings'];
    };
    expect(Object.keys(findings[0]).sort()).toEqual([
      'fix',
      'key',
      'message',
      'rule',
      'subject'
    ]);
    expect(findings[0].message).toHaveLength(200);
    expect(findings[0].message.startsWith('reach [url] zzz')).toBe(true);
  });

  describe('an orphan-app finding', () => {
    const other: SweepRead['findings'][number] = {
      key: 'pending-app:cdwr-cms-pr-13',
      rule: 'pending-app',
      subject: 'cdwr-cms-pr-13',
      message: 'cdwr-cms-pr-13 is still pending',
      fix: 'fly apps destroy cdwr-cms-pr-13 --yes'
    };
    const findingsOf = (names: PlatformReadings['flyNames']) => {
      const { rows } = buildRows(
        readings({
          sweep: ok({ ...read, findings: [...read.findings, other] }),
          flyNames: names
        })
      );
      return (
        row(rows, SHARED_KEY).drift as { findings: SweepRead['findings'] }
      ).findings.map((f) => f.key);
    };

    it('is dropped when its app is gone from Fly, other rules untouched', () => {
      expect(findingsOf(ok(['cdwr-cms']))).toEqual([other.key]);
    });

    it('stays while its app is on Fly', () => {
      expect(findingsOf(ok(['cdwr-cms-pr-12']))).toEqual([
        read.findings[0].key,
        other.key
      ]);
    });

    it('stays when the app names were not read', () => {
      expect(findingsOf(failed('fly offline'))).toEqual([
        read.findings[0].key,
        other.key
      ]);
    });

    it('leaves the time and the unchecked rules as they were', () => {
      expect(liveFindings(read, ok([]))).toEqual({ ...read, findings: [] });
      expect(liveFindings(read, failed('fly offline'))).toBe(read);
    });
  });
});

describe('behind main', () => {
  const old = 'a'.repeat(40);
  const tagged = 'b'.repeat(40);
  const newer = 'c'.repeat(40);

  const release = (
    machines: ReleaseRead['machines'],
    latest: string | null = 'cms-1.1.0'
  ) => ({ cms: ok<ReleaseRead>({ latest, machines }) });
  const current = (version: string | null = 'cms-1.1.0') =>
    ok({ version, current: true });
  const stale = ok({ version: 'cms-1.0.0', current: false });

  it('maps an app kind to its Nx project', () => {
    expect(projectOf('cms')).toBe('cms');
    expect(projectOf('umami')).toBe('umami');
    expect(projectOf('other')).toBeNull();
  });

  it.each([
    ['cms-1.65.4', 'cms', 'cms-1.65.4'],
    ['cms-1.65.4-preview.3', 'cms', null],
    ['cmsx-1.0.0', 'cms', null],
    ['builder-0.0.71', 'builder', 'builder-0.0.71'],
    ['builder-0.0.71', 'cms', null],
    ['cms-1.2', 'cms', null]
  ])('takes the release tag %s of %s as %s', (tag, project, expected) => {
    expect(releaseTag(project, tag)).toBe(expected);
  });

  describe.each([
    {
      name: 'a machine on the release commit is current',
      kind: 'cms',
      machines: [{ sha: tagged }],
      releases: release({ [tagged]: current() }),
      expected: { behind: false }
    },
    {
      name: 'a machine on a newer untagged commit is current',
      kind: 'cms',
      machines: [{ sha: newer }],
      releases: release({ [newer]: current('cms-1.0.0') }),
      expected: { behind: false }
    },
    {
      name: 'a machine whose commit lacks the newest tag is behind',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: release({ [old]: stale }),
      expected: { behind: true }
    },
    {
      name: 'any machine behind makes the app behind',
      kind: 'cms',
      machines: [{ sha: tagged }, { sha: old }],
      releases: release({ [tagged]: current(), [old]: stale }),
      expected: { behind: true }
    },
    {
      name: 'a machine without a sha is not compared',
      kind: 'cms',
      machines: [{ sha: tagged }, { sha: null }],
      releases: release({ [tagged]: current() }),
      expected: { behind: false }
    },
    {
      name: 'no release tag is null without an error',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: release({ [old]: ok({ version: null, current: false }) }, null),
      expected: { behind: null }
    },
    {
      name: 'an unknown commit is null with its reason',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: release({
        [old]: failed('the commit is not in the local git')
      }),
      expected: { behind: null, error: 'the commit is not in the local git' }
    },
    {
      name: 'a machine behind beats another machine unread',
      kind: 'cms',
      machines: [{ sha: old }, { sha: newer }],
      releases: release({ [old]: stale, [newer]: failed('unknown commit') }),
      expected: { behind: true }
    },
    {
      name: 'a machine behind beats an unread machine listed first',
      kind: 'cms',
      machines: [{ sha: newer }, { sha: old }],
      releases: release({ [newer]: failed('unknown commit'), [old]: stale }),
      expected: { behind: true }
    },
    {
      name: 'a machine missing from the read is null as not read',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: release({}),
      expected: { behind: null, error: 'not read' }
    },
    {
      name: 'a failed project read is null with its reason',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: { cms: failed('git tag failed (128)') },
      expected: { behind: null, error: 'git tag failed (128)' }
    },
    {
      name: 'an absent project is null as not read',
      kind: 'cms',
      machines: [{ sha: old }],
      releases: {},
      expected: { behind: null, error: 'not read' }
    },
    {
      name: 'a kind with no project is null',
      kind: 'other',
      machines: [{ sha: old }],
      releases: release({ [old]: stale }),
      expected: { behind: null }
    },
    {
      name: 'machines not read are null',
      kind: 'cms',
      machines: null,
      releases: release({}),
      expected: { behind: null }
    },
    {
      name: 'no machines are null',
      kind: 'cms',
      machines: [],
      releases: release({}),
      expected: { behind: null }
    },
    {
      name: 'machines with no sha are null',
      kind: 'cms',
      machines: [{ sha: null }],
      releases: release({}),
      expected: { behind: null }
    }
  ])('behindFlag', ({ name, kind, machines, releases, expected }) => {
    it(name, () => {
      expect(behindFlag(kind, machines, releases)).toEqual(expected);
    });
  });

  describe('releaseShas', () => {
    const on = (sha: string | undefined, id = 'm1'): MachineInput => ({
      id,
      state: 'started',
      region: 'arn',
      config: { env: sha ? { GIT_SHA: sha } : {} }
    });

    it('lists the commits of a host app and of a tenant app by project', () => {
      expect(
        releaseShas([
          flyApp('cdwr-cms', { machines: ok([on(old)]) }),
          flyApp('cdwr-headless-acme-dep', { machines: ok([on(tagged)]) })
        ])
      ).toEqual({ cms: [old], headless: [tagged] });
    });

    it('lists a commit once across the apps of a project', () => {
      expect(
        releaseShas([
          flyApp('cdwr-cms', { machines: ok([on(old), on(old, 'm2')]) }),
          flyApp('cdwr-cms-acme-dep', {
            machines: ok([on(old), on(newer, 'm3')])
          })
        ])
      ).toEqual({ cms: [old, newer] });
    });

    it('skips preview apps', () => {
      expect(
        releaseShas([
          flyApp('cdwr-cms', { machines: ok([on(old)]) }),
          flyApp('cdwr-cms-pr-12', { preview: 12, machines: ok([on(newer)]) })
        ])
      ).toEqual({ cms: [old] });
    });

    it('skips failed machine reads, other kinds and machines without a sha', () => {
      expect(
        releaseShas([
          flyApp('cdwr-cms', { machines: failed('down') }),
          flyApp('cdwr-umami-x', { machines: ok([on(old)]) }),
          flyApp('cdwr-thing', { machines: ok([on(old)]) }),
          flyApp('cdwr-headless', {
            machines: ok([
              on(undefined),
              on('not a sha!', 'm2'),
              on(tagged, 'm3')
            ])
          })
        ])
      ).toEqual({ umami: [old], headless: [tagged] });
    });
  });

  it('puts the flag, the latest tag and each machine version on the app', () => {
    const { rows } = buildRows(
      readings({
        fly: ok([
          flyApp('cdwr-cms', {
            machines: ok([
              { ...machine, config: { env: { GIT_SHA: old } } },
              { ...machine, id: 'm2', config: { env: { GIT_SHA: newer } } },
              { ...machine, id: 'm3', config: { env: { GIT_SHA: tagged } } },
              { id: 'm4', state: 'stopped', region: 'arn' }
            ])
          })
        ]),
        releases: {
          fetchError: null,
          projects: release({
            [old]: stale,
            [newer]: current('cms-1.1.0'),
            [tagged]: failed('unknown commit')
          })
        }
      })
    );
    expect(row(rows, SHARED_KEY).apps).toMatchObject([
      {
        behind: true,
        latest: 'cms-1.1.0',
        machines: [
          { version: 'cms-1.0.0' },
          { version: 'cms-1.1.0' },
          { version: null },
          { version: null }
        ]
      }
    ]);
    expect(row(rows, SHARED_KEY).errors).toEqual({});
  });

  it('leaves latest and versions null when nothing was read, noting an unread project', () => {
    const { rows } = buildRows(
      readings({ releases: { fetchError: null, projects: {} } })
    );
    expect(row(rows, SHARED_KEY).apps).toMatchObject([
      { behind: null, latest: null, machines: [{ version: null }] }
    ]);
    expect(row(rows, SHARED_KEY).errors).toEqual({
      behind: 'cdwr-cms: not read'
    });
  });

  it('names the reason in errors of the app row when the project read failed', () => {
    const { rows } = buildRows(
      readings({
        releases: {
          fetchError: null,
          projects: { cms: failed('git tag failed (128)') }
        }
      })
    );
    expect(row(rows, SHARED_KEY).apps).toMatchObject([
      { behind: null, latest: null }
    ]);
    expect(row(rows, 'acme').errors).toMatchObject({
      behind: expect.stringContaining('cdwr-cms-acme-dep: git tag failed (128)')
    });
  });

  it('notes a failed fetch of the tags on the shared row', () => {
    const { rows } = buildRows(
      readings({
        releases: {
          ...readings().releases,
          fetchError: 'git fetch failed (128), local tags used'
        }
      })
    );
    expect(row(rows, SHARED_KEY).errors).toEqual({
      behind: 'git fetch failed (128), local tags used'
    });
  });
});

describe('the vanished-tenant delete rule', () => {
  it('keeps exactly the current tenants and the shared row', () => {
    const { prune } = buildRows(readings());
    expect(vanishedFilter(prune ?? [])).toBe(
      'not.in.("acme","beta","_shared")'
    );
  });

  it('prunes only when the tenants were read', () => {
    expect(buildRows(readings()).prune).not.toBeNull();
    expect(buildRows(readings({ tenants: failed('x') })).prune).toBeNull();
  });

  it('prunes with an empty but successful tenants read, keeping the shared row', () => {
    const { prune } = buildRows(readings({ tenants: ok([]) }));
    expect(prune).toEqual([SHARED_KEY]);
  });

  it('quotes keys', () => {
    expect(vanishedFilter(['a"b', 'c\\d'])).toBe('not.in.("a\\"b","c\\\\d")');
  });
});

describe('switchRecords', () => {
  it('flattens what the deploy ships and skips, without secrets', () => {
    const records = switchRecords(
      'production',
      {
        cms: [{ env: { A: '1' }, secrets: { TOKEN: 'shh' } }],
        headless: [{ tenant: 'acme-dep', secrets: { TOKEN: 'shh' } }]
      },
      [{ app: 'headless', tenant: 'beta', reason: 'flag-off' }]
    );
    expect(records).toContainEqual({
      app: 'cms',
      environment: 'production',
      tenant: null,
      flag: 'on'
    });
    expect(records).toContainEqual({
      app: 'headless',
      environment: 'production',
      tenant: 'acme-dep',
      flag: 'on',
      gated: false
    });
    expect(records).toContainEqual({
      app: 'headless',
      environment: 'production',
      tenant: 'beta',
      flag: 'off'
    });
    expect(JSON.stringify(records)).not.toContain('shh');
  });

  it('records whether a tenant app holds the gate, never its value', () => {
    const records = switchRecords(
      'production',
      {
        cms: [
          { secrets: { SITE_GATE_PASSWORD: 'hunter2' } },
          { tenant: 'acme-dep', secrets: { SITE_GATE_PASSWORD: 'hunter2' } },
          { tenant: 'beta', secrets: { TOKEN: 'shh' } }
        ],
        headless: [{ tenant: 'acme-dep' }]
      },
      [{ app: 'headless', tenant: 'beta', reason: 'flag-off' }]
    );
    const gated = (app: string, tenant: string | null) =>
      records.find((r) => r.app === app && r.tenant === tenant)?.gated;
    expect(gated('cms', 'acme-dep')).toBe(true);
    expect(gated('cms', 'beta')).toBe(false);
    expect(gated('headless', 'acme-dep')).toBe(false);
    // A host app and a skipped deployment were not read
    expect(gated('cms', null)).toBeUndefined();
    expect(gated('headless', 'beta')).toBeUndefined();
    expect(JSON.stringify(records)).not.toContain('hunter2');
  });
});

describe('mergePeak', () => {
  const previous = {
    day: '2026-11-18',
    connections: 41,
    counted: true,
    at: '2026-11-18T10:50:00.000Z',
    sessionsOpened: 900
  };

  it('starts the peak on the first tick, with no sessions opened yet', () => {
    expect(
      mergePeak(null, {
        at: '2026-11-18T09:00:00.000Z',
        connections: 12,
        sessionsOpened: 500
      })
    ).toEqual({
      peak: {
        day: '2026-11-18',
        connections: 12,
        counted: true,
        at: '2026-11-18T09:00:00.000Z',
        sessionsOpened: 500
      },
      opened: null
    });
  });

  it('keeps the peak of the day when the sample could not count, and still counts the sessions opened', () => {
    expect(
      mergePeak(previous, {
        at: '2026-11-18T11:00:00.000Z',
        connections: null,
        sessionsOpened: 1040
      })
    ).toEqual({ peak: { ...previous, sessionsOpened: 1040 }, opened: 140 });
  });

  it('has no peak on a day whose ticks could not count', () => {
    expect(
      mergePeak(previous, {
        at: '2026-11-19T00:10:00.000Z',
        connections: null,
        sessionsOpened: 1040
      })
    ).toEqual({
      peak: {
        day: '2026-11-19',
        connections: null,
        counted: false,
        at: '2026-11-19T00:10:00.000Z',
        sessionsOpened: 1040
      },
      opened: 140
    });
  });

  it('drops a peak the old code wrote on the first sample that could not count', () => {
    expect(
      mergePeak(
        { ...previous, connections: 1, counted: false },
        {
          at: '2026-11-18T11:00:00.000Z',
          connections: null,
          sessionsOpened: 1040
        }
      ).peak
    ).toMatchObject({ connections: null, counted: false });
  });

  it('keeps a higher peak of the same day and counts the sessions opened', () => {
    expect(
      mergePeak(previous, {
        at: '2026-11-18T11:00:00.000Z',
        connections: 12,
        sessionsOpened: 1040
      })
    ).toEqual({
      peak: { ...previous, sessionsOpened: 1040 },
      opened: 140
    });
  });

  it('takes a new high of the same day', () => {
    expect(
      mergePeak(previous, {
        at: '2026-11-18T11:00:00.000Z',
        connections: 50,
        sessionsOpened: 950
      }).peak
    ).toEqual({
      day: '2026-11-18',
      connections: 50,
      counted: true,
      at: '2026-11-18T11:00:00.000Z',
      sessionsOpened: 950
    });
  });

  it('starts over on a new UTC day', () => {
    expect(
      mergePeak(previous, {
        at: '2026-11-19T00:05:00.000Z',
        connections: 8,
        sessionsOpened: 1000
      })
    ).toEqual({
      peak: {
        day: '2026-11-19',
        connections: 8,
        counted: true,
        at: '2026-11-19T00:05:00.000Z',
        sessionsOpened: 1000
      },
      opened: 100
    });
  });

  it('counts no sessions opened when the counter went down (a restart)', () => {
    const { peak, opened } = mergePeak(previous, {
      at: '2026-11-18T11:00:00.000Z',
      connections: 5,
      sessionsOpened: 20
    });
    expect(opened).toBeNull();
    expect(peak.sessionsOpened).toBe(20);
    expect(peak.connections).toBe(41);
  });
});

describe('parseSql', () => {
  it('reads the query output', () => {
    const parsed = parseSql(JSON.stringify({ tenants: [acme], db }) + '\n');
    expect(parsed.tenants[0]?.slug).toBe('acme');
    expect(parsed.db.sessions).toBe(3);
    expect(parsed.db.poolerSessions).toBe(2);
    expect(parsed.db.connections).toBe(12);
    expect(parsed.db.maxConnections).toBe(60);
    expect(parsed.db.reservedConnections).toBe(3);
    expect(parsed.db.sessionsOpened).toBe(900);
  });

  it('drops fields it does not name', () => {
    const parsed = parseSql(
      JSON.stringify({
        tenants: [{ ...acme, apiKey: 'k-123', salt: 's' }],
        db: { ...db, DATABASE_URL: 'postgres://u:pw@h/db' }
      })
    );
    expect(JSON.stringify(parsed)).not.toMatch(/k-123|apiKey|salt|postgres/);
  });

  it('throws without echoing the output', () => {
    expect(() => parseSql('postgres://u:pw@h/db not json')).toThrow(
      'psql did not print the expected JSON'
    );
    expect(() => parseSql('{"tenants":[]}')).toThrow(/expected JSON/);
  });
});

describe('oneLine', () => {
  it('makes one short line without urls', () => {
    const line = oneLine(
      new Error('connect to postgres://u:pw@db.example:5432/x failed\n  retry')
    );
    expect(line).toBe('connect to [url] failed retry');
    expect(oneLine('x'.repeat(500))).toHaveLength(200);
    expect(oneLine('')).toBe('unknown error');
  });
});

describe.each(['platform.sql', 'platform-showcase.sql', 'platform-mail.sql'])(
  '%s',
  (file) => {
    const sql = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), file),
      'utf8'
    );
    const statements = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');

    it('is one read-only SELECT', () => {
      expect(statements.trim().startsWith('SELECT')).toBe(true);
      expect(statements).not.toMatch(
        /\b(insert|update|delete|drop|alter|create|truncate|grant)\b/i
      );
      expect(statements.trim().split(';').filter(Boolean)).toHaveLength(1);
    });

    it('never reads a credential column', () => {
      expect(statements).not.toMatch(
        /api_?key|salt|hash|token|secret|password/i
      );
    });
  }
);

describe('what leaves the machine', () => {
  const planted = {
    keys: [
      'DATABASE_URL',
      'PAYLOAD_API_KEY',
      'apiKey',
      'api_key',
      'enableAPIKey',
      'secrets',
      'INFISICAL_CLIENT_SECRET'
    ],
    values: [
      'postgres://user:pw@db.internal:5432/cms',
      'sk_live_abcdef0123456789',
      'tok_9f8e7d6c5b4a',
      'hunter2-secret'
    ]
  };

  it('keeps every secret-shaped key and value out of the rows', () => {
    const stuffed = {
      ...machine,
      config: {
        env: {
          GIT_SHA: 'abc1234def',
          DATABASE_URL: planted.values[0] as string,
          PAYLOAD_API_KEY: planted.values[1] as string,
          apiKey: planted.values[2] as string
        },
        guest: { memory_mb: 256 },
        secrets: { x: planted.values[3] }
      },
      apiKey: planted.values[1],
      token: planted.values[2]
    };
    const stuffedTenant = {
      ...acme,
      apiKey: planted.values[2],
      salt: planted.values[3],
      domains: [{ ...(acme.domains[0] as object), token: planted.values[2] }]
    } as unknown as TenantRecord;
    const { rows } = buildRows(
      readings({
        tenants: ok([stuffedTenant, beta]),
        db: ok({
          ...db,
          DATABASE_URL: planted.values[0]
        } as unknown as typeof db),
        fly: ok([
          flyApp('cdwr-cms-acme-dep', {
            machines: ok([stuffed]),
            certs: failed(
              new Error(`cert read at ${planted.values[0] as string} failed`)
            ),
            health: {
              ok: false,
              status: null,
              ms: 1,
              reason: null,
              asleep: false,
              probe: {
                ok: false,
                status: null,
                ms: 1,
                at: AT,
                error: planted.values[0]
              }
            }
          })
        ]),
        switches: ok([
          {
            app: 'cms',
            environment: 'production',
            tenant: 'acme-dep',
            flag: 'on',
            value: planted.values[3],
            secrets: { PAYLOAD_API_KEY: planted.values[1] }
          } as never
        ]),
        sentry: ok({
          org: 'cdwr',
          day: { acme: 1 },
          week: { acme: 1 },
          open: { acme: 1 },
          fresh: {},
          tops: {
            acme: ok({
              shortId: 'CDWR-1',
              level: 'error',
              count: 1,
              title: `connect ${planted.values[0] as string} failed`,
              apiKey: planted.values[1],
              token: planted.values[2]
            } as never)
          }
        }),
        visitors: {
          acme: ok({
            today: 1,
            days: [],
            apiKey: planted.values[1]
          } as never)
        },
        deploy: ok({
          ...deploy,
          secrets: { PAYLOAD_API_KEY: planted.values[1] }
        } as never),
        backup: {
          newest: {
            name: 'cms-production-2026-11-15T03-00-00',
            takenAt: '2026-11-15T03:00:00Z',
            bytes: 10,
            apiKey: planted.values[1]
          },
          count: 1,
          lastRun: ok({
            at: AT,
            ok: false,
            error: `dump of ${planted.values[0] as string} failed`,
            token: planted.values[2]
          })
        } as never
      })
    );
    const text = JSON.stringify(rows);
    for (const key of planted.keys) expect(text).not.toContain(key);
    for (const value of planted.values) expect(text).not.toContain(value);
    // A wrongly spread source would also bring the extra named fields
    expect(text).not.toContain('"token"');
    expect(text).not.toContain('"salt"');
    expect(text).not.toContain('"value"');
  });
});
