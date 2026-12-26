import { SHARED_KEY, type TenantStateInput } from './model';

export type Json = unknown;

// Rows as the NUC writes them, for the specs

export const NOW = new Date('2026-11-15T12:00:00.000Z');
export const MAIN = 'a'.repeat(40);
export const BEHIND = 'b'.repeat(40);
/** The newest cms release, and the one before it that a machine behind still runs */
export const LATEST = 'cms-1.65.4';
export const OLDER = 'cms-1.65.3';

export const minutesAgo = (min: number): string =>
  new Date(NOW.getTime() - min * 6e4).toISOString();

export const machine = (over: Record<string, Json> = {}): Json => ({
  id: 'm1',
  state: 'started',
  region: 'arn',
  memoryMb: 512,
  image: 'registry.fly.io/cdwr:deployment-1',
  sha: MAIN,
  ...over
});

/** An app's `health` as the NUC writes it: Fly's checks pass, no nightly request yet */
export const health = (over: Record<string, Json> = {}): Json => ({
  ok: true,
  status: 200,
  ms: 120,
  reason: null,
  asleep: false,
  probe: null,
  ...over
});

export const flyApp = (
  app: string,
  kind: string,
  over: Record<string, Json> = {}
): Json => ({
  app,
  kind,
  machines: [machine()],
  certs: [{ hostname: 'x.example.com', state: 'Ready' }],
  health: health(),
  ...over
});

export const domain = (
  hostname: string,
  over: Record<string, Json> = {}
): Json => ({
  hostname,
  app: 'cdwr-cms-acme',
  primary: true,
  certificate: 'Ready',
  recordedCertificate: 'ready',
  ...over
});

export const flag = (
  tenant: string | null,
  value: string,
  app = 'cms'
): Json => ({ app, environment: 'production', tenant, flag: value });

/** A healthy tenant, on main, with a ready certificate and its switch on */
export const tenant = (
  key: string,
  over: Partial<TenantStateInput> = {}
): TenantStateInput => ({
  key,
  at: minutesAgo(3),
  name: key.toUpperCase(),
  deployment: key,
  status: 'active',
  apps: [
    flyApp(`cdwr-cms-${key}`, 'cms'),
    flyApp(`cdwr-headless-${key}`, 'headless')
  ],
  domains: [domain(`${key}.example.com`)],
  switches: [flag(key, 'on')],
  db: {},
  sentry: {},
  visitors: {},
  deploy: {},
  backup: {},
  drift: {},
  showcase: {},
  mail: {},
  errors: {},
  ...over
});

/** A tenant's `sentry` column; a quiet week unless told otherwise */
export const sentry = (over: Record<string, Json> = {}): Json => ({
  org: 'cdwr',
  count24h: 2,
  open24h: 2,
  count7d: 14,
  top: null,
  fresh: [],
  ...over
});

export const freshIssue = (over: Record<string, Json> = {}): Json => ({
  shortId: 'CMS-12',
  level: 'error',
  title: 'TypeError: x is undefined',
  firstSeen: '2026-11-22T09:30:00Z',
  ...over
});

export const topIssue = (over: Record<string, Json> = {}): Json => ({
  shortId: 'CMS-4F',
  level: 'error',
  count: 31,
  title: 'TypeError: x is undefined',
  ...over
});

/** A tenant's `visitors` column: today, and seven days before it, oldest first */
export const visitors = (
  today = 12,
  days: number[] = [8, 9, 11, 10, 14, 9, 12]
): Json => ({
  today,
  days: days.map((n, i) => ({ date: `2026-11-0${i + 8}`, visitors: n }))
});

/** The shared row's `deploy` column */
export const deployRun = (over: Record<string, Json> = {}): Json => ({
  runId: 4242,
  sha: MAIN,
  conclusion: 'success',
  url: 'https://github.com/codeware/cdwr/actions/runs/4242',
  at: '2026-11-15T11:30:00.000Z',
  ...over
});

/** One app's result in a deploy run's `apps`: a tenant's cms, deployed unless told otherwise */
export const deployApp = (over: Record<string, Json> = {}): Json => ({
  name: 'cms (acme)',
  app: 'cdwr-cms-acme',
  tenant: 'acme',
  project: 'cms',
  row: 'acme',
  outcome: 'deployed',
  failureClass: null,
  errorLine: null,
  stillServing: null,
  ...over
});

/** Run 51864122801: cms failed for ks-vininfo on a transient error and still serves its old release */
export const KS_VININFO_RUN = 51864122801;

export const ksVininfoRows = (): TenantStateInput[] => [
  shared({
    deploy: deployRun({
      runId: KS_VININFO_RUN,
      conclusion: 'failure',
      url: `https://github.com/codeware/cdwr/actions/runs/${KS_VININFO_RUN}`,
      apps: [
        deployApp({
          name: 'cms',
          app: 'cdwr-cms',
          tenant: null,
          row: '_shared'
        }),
        deployApp(),
        deployApp({
          name: 'cms (ks-vininfo)',
          app: 'cdwr-cms-ks-vininfo',
          tenant: 'ks-vininfo',
          row: 'ks-vininfo',
          outcome: 'failed',
          failureClass: 'transient',
          errorLine: 'Error: timeout waiting for machine to become healthy',
          stillServing: true
        })
      ]
    })
  }),
  tenant('ks-vininfo'),
  tenant('acme')
];

/** A showcase tenant's `showcase` column: reset `ageH` hours before NOW, and how it went */
export const showcaseState = (
  ageH = 3,
  outcome: string | null = 'ok'
): Json => ({
  resetAt: new Date(NOW.getTime() - ageH * 36e5).toISOString(),
  outcome
});

/** One cms app's recorded mail: enabled, last sent 10 minutes before NOW, no failure */
export const mailApp = (
  name = 'cdwr-cms-acme',
  over: Record<string, Json> = {}
): Json => ({
  name,
  enabled: true,
  relayHost: 'smtp-relay.brevo.com',
  relayPort: 587,
  sender: 'ACME <info@acme.example.com>',
  bootedAt: minutesAgo(600),
  lastSuccessAt: minutesAgo(10),
  lastFailureAt: null,
  lastFailureCode: null,
  day: '2026-11-15',
  sentDay: 4,
  failedDay: 0,
  ...over
});

/** A tenant's `mail` column: its app on the default sender unless told otherwise */
export const tenantMail = (over: Record<string, Json> = {}): Json => ({
  app: mailApp(),
  sender: { kind: 'default', address: null, domain: null },
  ...over
});

/** The shared row's `mail` column: the host app, and `dayTotal` sends today */
export const sharedMail = (
  dayTotal = 12,
  over: Record<string, Json> = {}
): Json => ({
  app: mailApp('cdwr-cms', { sender: 'CDWR <noreply@cdwr.example.com>' }),
  day: '2026-11-15',
  dayTotal,
  dayLimit: 300,
  ...over
});

/** The shared row's `backup` column: a dump made `ageH` hours before NOW */
export const backupState = (
  ageH = 10,
  over: Record<string, Json> = {}
): Json => ({
  newest: 'cms-production-2026-11-15T02-05-11',
  newestAt: new Date(NOW.getTime() - ageH * 36e5).toISOString(),
  count: 7,
  bytes: 48 * 2 ** 20,
  lastRun: { at: minutesAgo(ageH * 60), ok: true, error: null },
  ...over
});

/** One finding of the shared row's `drift` column */
export const driftFinding = (over: Record<string, Json> = {}): Json => ({
  key: 'orphan-app:cdwr-cms-pr-12',
  rule: 'orphan-app',
  subject: 'cdwr-cms-pr-12',
  message: 'Preview app cdwr-cms-pr-12 outlived its closed pull request 12',
  fix: 'fly apps destroy cdwr-cms-pr-12 --yes',
  ...over
});

/** The shared row's `drift` column: a sweep this morning */
export const driftState = (
  findings: Json[] = [driftFinding()],
  over: Record<string, Json> = {}
): Json => ({
  at: '2026-11-15T03:10:00.000Z',
  findings,
  unchecked: [],
  ...over
});

/** The shared row: the host apps and the database */
export const shared = (
  over: Partial<TenantStateInput> = {}
): TenantStateInput => ({
  key: SHARED_KEY,
  at: minutesAgo(3),
  name: null,
  deployment: null,
  status: null,
  apps: [flyApp('cdwr-cms', 'cms')],
  domains: [],
  switches: [flag(null, 'on')],
  db: {
    sizeBytes: 120 * 2 ** 20,
    sessions: 5,
    poolerSessions: 3,
    byApplication: { 'cdwr-cms': 3 },
    connections: 3,
    limit: 57,
    peak: { connections: 9, at: '2026-10-29T08:15:00.000Z' },
    opened: 4
  },
  sentry: {},
  visitors: {},
  deploy: {},
  backup: {},
  drift: {},
  showcase: {},
  mail: {},
  errors: {},
  ...over
});
