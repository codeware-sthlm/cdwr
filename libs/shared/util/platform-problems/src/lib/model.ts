/** A `tenant_state` row as read: the shape of the desk's generated row, without its types */
export type TenantStateInput = {
  key: string;
  at: string;
  name: string | null;
  deployment: string | null;
  status: string | null;
  apps: unknown;
  domains: unknown;
  switches: unknown;
  db: unknown;
  sentry: unknown;
  visitors: unknown;
  deploy: unknown;
  backup: unknown;
  drift: unknown;
  /** Absent on a row read before the column existed */
  changed_at?: unknown;
  /** Absent on a row read before the column existed */
  showcase?: unknown;
  /** Absent on a row read before the column existed */
  mail?: unknown;
  errors: unknown;
};

// The tenant view's rows: a `tenant_state` row with its jsonb columns parsed. The NUC's
// platform step writes them (tools/cdwr/src/commands/agent/platform.logic.ts); nothing is
// trusted, so a field of another shape reads as absent rather than failing the page.

/** The row of what belongs to no tenant: the host apps and the database */
export const SHARED_KEY = '_shared';

/** One Fly machine of an app */
export type TenantMachine = {
  id: string;
  state: string;
  region: string;
  memoryMb: number | null;
  /** ISO times, as Fly gives them; absent on a row from before they were kept */
  createdAt?: string;
  updatedAt?: string;
  /** `repository:tag` */
  image: string | null;
  /** The commit the machine was deployed from; null when it carries none */
  sha: string | null;
  /** The newest release tag the machine's commit holds, e.g. `cms-1.65.3`; null when unknown */
  version: string | null;
};

export type TenantCert = { hostname: string; state: string };

/** The nightly `GET` of an app's health path: what it answered and when (ISO) */
export type TenantProbe = {
  ok: boolean;
  status: number | null;
  ms: number | null;
  at: string;
};

/** An app's health, from Fly's checks on its machines and the nightly request; `status` and `ms` are the request's */
export type TenantHealth = {
  ok: boolean;
  status: number | null;
  ms: number | null;
  /** Why Fly's checks say it is down; null when they don't, and on a row from before Fly's checks were read */
  reason: string | null;
  /** Every machine is suspended or stopped: up, and asleep */
  asleep: boolean;
  /** The last nightly request; null when none was made yet, and on an old row */
  probe: TenantProbe | null;
};

/** One Fly app, with what was read of it; null where the read failed */
export type TenantApp = {
  app: string;
  /** `cms`, `headless`, `builder`, `umami` or `other` */
  kind: string;
  /** The pull request number of a preview app; absent on a production app */
  preview?: number;
  machines: TenantMachine[] | null;
  certs: TenantCert[] | null;
  health: TenantHealth | null;
  /** The project's newest production release tag on main, e.g. `cms-1.65.4`; null when unknown */
  latest: string | null;
  /** Some machine's commit does not hold the `latest` tag; null when unknown */
  behind: boolean | null;
  /** Whether the site gate is closed; null when the NUC did not read it */
  gated: boolean | null;
};

export type TenantDomain = {
  hostname: string;
  app: string | null;
  primary: boolean;
  /** The Fly certificate's state, or `unknown` when Fly was not read and `missing` when the app has none */
  certificate: string;
};

/** A deploy switch: `flag` is `on`, `off`, `no flag` or `invalid name` */
export type TenantSwitch = {
  app: string;
  environment: string;
  tenant: string | null;
  flag: string;
};

/** The database, on the shared row only */
export type TenantDb = {
  sizeBytes: number | null;
  sessions: number;
  /** The sessions that take a slot in the pool (Supavisor's); null on a row written before it was read */
  pooler: number | null;
  /** Client backends across the whole server, by application name; on an old row, the cms database's only */
  byApplication: Record<string, number>;
  /** Client backends across the server; null on a row written before it was read */
  connections: number | null;
  /** The usable connection limit: max_connections less the reserved slots; null on an old row */
  limit: number | null;
  /** The most connections seen at a tick this UTC day, and when (ISO time) */
  peak: { connections: number; at: string } | null;
  /** Sessions opened since the previous tick, all databases; null on the first tick or an old row */
  opened: number | null;
};

/** The clock time of an ISO time in UTC, `HH:MM`; the input as it came when it does not parse */
export const utcClock = (iso: string): string => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(11, 16) : iso;
};

/** An unresolved issue first seen on production in the last 24 hours */
export type TenantFreshIssue = {
  shortId: string;
  level: string;
  title: string;
  /** ISO time, as Sentry gave it */
  firstSeen: string;
};

/** A tenant's Sentry read: the event counts of the last day (all, and of unresolved issues; null on a row from before the open count) and week, the busiest issue, and the issues first seen in the last day (null when not read: an old row, or a failed read) */
export type TenantSentry = {
  org: string;
  count24h: number;
  open24h: number | null;
  count7d: number;
  top: { shortId: string; level: string; count: number; title: string } | null;
  fresh: TenantFreshIssue[] | null;
};

/** A tenant's Umami read: visitors today and the seven days before, oldest first */
export type TenantVisitors = {
  today: number;
  days: { date: string; visitors: number }[];
};

/** The newest deploy run of main, on the shared row */
export type TenantDeploy = {
  runId: number;
  sha: string;
  /** The deploy job's conclusion: success, failure, skipped, cancelled or none */
  conclusion: string;
  url: string;
  at: string;
  /** What each app of the run did, its newest attempt; empty for a run from before the per-app results */
  apps: TenantDeployApp[];
};

/** One app's result in a deploy run, placed on the row it belongs to */
export type TenantDeployApp = {
  /** `project`, or `project (tenant)` */
  name: string;
  app: string | null;
  tenant: string | null;
  project: string;
  /** The row's key: a tenant's slug or `_shared`; null when the collector could not place it */
  row: string | null;
  outcome: 'deployed' | 'failed' | 'skipped';
  failureClass: 'transient' | 'needs-fix' | null;
  errorLine: string | null;
  /** Whether a failed app still serves its old release; null when not checked */
  stillServing: boolean | null;
};

/** The NUC's database backup, on the shared row; null when none is configured or none ran yet */
export type TenantBackup = {
  /** The newest dump's folder name */
  newest: string | null;
  /** When the newest dump was made, ISO */
  newestAt: string | null;
  /** Dumps kept on the NUC */
  count: number;
  /** The newest dump's size */
  bytes: number | null;
  lastRun: { at: string; ok: boolean; error: string | null } | null;
};

/** One thing the daily sweep found that doesn't hold */
export type DriftFinding = {
  /** `<rule>:<subject>`, stable across runs */
  key: string;
  rule: string;
  subject: string;
  message: string;
  /** The command that fixes it */
  fix: string;
};

/** What the last `cdwr agent sweep` found, on the shared row; null when it never ran */
export type TenantDrift = {
  /** When the sweep ran, ISO */
  at: string;
  findings: DriftFinding[];
  /** The rules it could not check, kept for a later view */
  unchecked: { rule: string; reason: string }[];
};

/** How a showcase tenant's nightly reset went; the cms job records it */
export type TenantShowcase = {
  /** When it was last reset, ISO; null when never */
  resetAt: string | null;
  /** `ok` or `failed: <message>`; null when not recorded */
  outcome: string | null;
};

/** What one cms app recorded of its mail: the relay, the default sender and today's sends */
export type MailApp = {
  name: string;
  enabled: boolean;
  relayHost: string | null;
  relayPort: number | null;
  /** The default sender, `Name <address>` */
  sender: string | null;
  /** ISO times, UTC */
  bootedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
  /** The UTC date the day counts are for */
  day: string | null;
  sentDay: number;
  failedDay: number;
};

/** A tenant's sender: the platform's default, or one of its own */
export type MailSender = {
  kind: 'default' | 'own';
  address: string | null;
  domain: string | null;
};

/** The mail of a row: a tenant's own app and sender, or on the shared row the host app and the day's total over all cms apps; the collector writes it */
export type TenantMail = {
  app: MailApp | null;
  /** A tenant row only */
  sender: MailSender | null;
  /** UTC date YYYY-MM-DD, on the shared row only */
  day: string | null;
  dayTotal: number | null;
  dayLimit: number | null;
};

/** When the row's status last changed and when each open problem was first seen, in ms; the NUC's platform step keeps them */
export type TenantChangedAt = {
  status: number | null;
  /** By problem key */
  problems: Record<string, number>;
};

export type TenantRow = {
  /** The tenant's slug, or `_shared` */
  key: string;
  /** When the row was last written, ms; NaN when it does not parse */
  at: number;
  name: string | null;
  deployment: string | null;
  status: string | null;
  /** Production apps only: every rule and status reads these */
  apps: TenantApp[];
  /** The preview apps stored with the apps, marked `preview`; no rule reads them */
  previews: (TenantApp & { preview: number })[];
  domains: TenantDomain[];
  switches: TenantSwitch[];
  db: TenantDb | null;
  sentry: TenantSentry | null;
  visitors: TenantVisitors | null;
  deploy: TenantDeploy | null;
  backup: TenantBackup | null;
  drift: TenantDrift | null;
  /** Null on a tenant that is not a showcase, or a row from before the column */
  showcase: TenantShowcase | null;
  /** Null while the collector has not written it, or when it does not parse */
  mail: TenantMail | null;
  /** Null on a row from before the NUC kept it */
  changedAt: TenantChangedAt | null;
  /** Source -> the one line a failed read left */
  errors: Record<string, string>;
};

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const records = (value: unknown): Rec[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const str = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** A release tag such as `cms-1.65.4`; anything else reads as absent */
const releaseTag = (value: unknown): string | null =>
  typeof value === 'string' && /^[a-z][a-z0-9-]*-\d+\.\d+\.\d+$/.test(value)
    ? value
    : null;

/** Whether a stored app entry is a preview app: it carries its pull request number */
export const isPreviewEntry = (raw: unknown): boolean =>
  isRecord(raw) && num(raw['preview']) !== null;

const machine = (r: Rec): TenantMachine => {
  const createdAt = str(r['createdAt']);
  const updatedAt = str(r['updatedAt']);
  return {
    id: str(r['id']) ?? '',
    state: str(r['state']) ?? 'unknown',
    region: str(r['region']) ?? '',
    memoryMb: num(r['memoryMb']),
    ...(createdAt === null ? {} : { createdAt }),
    ...(updatedAt === null ? {} : { updatedAt }),
    image: str(r['image']),
    sha: str(r['sha']),
    version: releaseTag(r['version'])
  };
};

const app = (r: Rec): TenantApp | null => {
  const name = str(r['app']);
  if (!name) return null;
  const health = r['health'];
  const probe = isRecord(health) ? health['probe'] : null;
  const preview = num(r['preview']);
  return {
    app: name,
    kind: str(r['kind']) ?? 'other',
    ...(preview === null ? {} : { preview }),
    machines: Array.isArray(r['machines'])
      ? records(r['machines']).map(machine)
      : null,
    certs: Array.isArray(r['certs'])
      ? records(r['certs']).flatMap((c) => {
          const hostname = str(c['hostname']);
          return hostname
            ? [{ hostname, state: str(c['state']) ?? 'unknown' }]
            : [];
        })
      : null,
    health:
      isRecord(health) && typeof health['ok'] === 'boolean'
        ? {
            ok: health['ok'],
            status: num(health['status']),
            ms: num(health['ms']),
            reason: str(health['reason']),
            asleep: health['asleep'] === true,
            probe:
              isRecord(probe) &&
              typeof probe['ok'] === 'boolean' &&
              typeof probe['at'] === 'string'
                ? {
                    ok: probe['ok'],
                    status: num(probe['status']),
                    ms: num(probe['ms']),
                    at: probe['at']
                  }
                : null
          }
        : null,
    latest: releaseTag(r['latest']),
    behind: typeof r['behind'] === 'boolean' ? r['behind'] : null,
    gated: typeof r['gated'] === 'boolean' ? r['gated'] : null
  };
};

const freshIssues = (value: unknown): TenantFreshIssue[] | null =>
  Array.isArray(value)
    ? records(value).flatMap((r) => {
        const shortId = str(r['shortId']);
        return shortId
          ? [
              {
                shortId,
                level: str(r['level']) ?? 'error',
                title: str(r['title']) ?? '',
                firstSeen: str(r['firstSeen']) ?? ''
              }
            ]
          : [];
      })
    : null;

const sentry = (value: unknown): TenantSentry | null => {
  if (!isRecord(value)) return null;
  const org = str(value['org']);
  const count24h = num(value['count24h']);
  const count7d = num(value['count7d']);
  // The org becomes a host name, so only a slug passes
  if (
    !org ||
    !/^[a-z0-9][a-z0-9-]*$/i.test(org) ||
    count24h === null ||
    count7d === null
  )
    return null;
  const top = value['top'];
  const shortId = isRecord(top) ? str(top['shortId']) : null;
  const count = isRecord(top) ? num(top['count']) : null;
  return {
    org,
    count24h,
    // A row from before the open count has none; a malformed value reads the same way, so the
    // rule falls back on the total rather than dropping the whole sentry read
    open24h: num(value['open24h']),
    count7d,
    top:
      isRecord(top) && shortId && count !== null
        ? {
            shortId,
            level: str(top['level']) ?? 'error',
            count,
            title: str(top['title']) ?? ''
          }
        : null,
    fresh: freshIssues(value['fresh'])
  };
};

const visitors = (value: unknown): TenantVisitors | null => {
  if (!isRecord(value)) return null;
  const today = num(value['today']);
  if (today === null) return null;
  return {
    today,
    days: records(value['days']).flatMap((d) => {
      const date = str(d['date']);
      const n = num(d['visitors']);
      return date && n !== null ? [{ date, visitors: n }] : [];
    })
  };
};

const deployRun = (value: unknown): TenantDeploy | null => {
  if (!isRecord(value)) return null;
  const runId = num(value['runId']);
  const conclusion = str(value['conclusion']);
  if (runId === null || !conclusion) return null;
  return {
    runId,
    sha: str(value['sha']) ?? '',
    conclusion,
    url: str(value['url']) ?? '',
    at: str(value['at']) ?? '',
    apps: records(value['apps']).flatMap(deployApp)
  };
};

const OUTCOMES = ['deployed', 'failed', 'skipped'] as const;
const FAILURE_CLASSES = ['transient', 'needs-fix'] as const;

/** An entry without a name, project or known outcome is left out */
const deployApp = (value: Rec): TenantDeployApp[] => {
  const name = str(value['name']);
  const project = str(value['project']);
  const outcome = OUTCOMES.find((o) => o === value['outcome']);
  if (!name || !project || !outcome) return [];
  const serving = value['stillServing'];
  return [
    {
      name,
      app: str(value['app']),
      tenant: str(value['tenant']),
      project,
      row: str(value['row']),
      outcome,
      failureClass:
        FAILURE_CLASSES.find((c) => c === value['failureClass']) ?? null,
      errorLine: str(value['errorLine']),
      stillServing: typeof serving === 'boolean' ? serving : null
    }
  ];
};

const backupOf = (value: unknown): TenantBackup | null => {
  if (!isRecord(value)) return null;
  const count = num(value['count']);
  if (count === null) return null;
  const run = value['lastRun'];
  const at = isRecord(run) ? str(run['at']) : null;
  return {
    newest: str(value['newest']),
    newestAt: str(value['newestAt']),
    count,
    bytes: num(value['bytes']),
    lastRun:
      isRecord(run) && at && typeof run['ok'] === 'boolean'
        ? { at, ok: run['ok'], error: str(run['error']) }
        : null
  };
};

const driftOf = (value: unknown): TenantDrift | null => {
  if (!isRecord(value)) return null;
  const at = str(value['at']);
  if (!at) return null;
  return {
    at,
    findings: records(value['findings']).flatMap((f) => {
      const key = str(f['key']);
      const message = str(f['message']);
      return key && message
        ? [
            {
              key,
              rule: str(f['rule']) ?? '',
              subject: str(f['subject']) ?? '',
              message,
              fix: str(f['fix']) ?? ''
            }
          ]
        : [];
    }),
    unchecked: records(value['unchecked']).flatMap((u) => {
      const rule = str(u['rule']);
      return rule ? [{ rule, reason: str(u['reason']) ?? '' }] : [];
    })
  };
};

const showcaseOf = (value: unknown): TenantShowcase | null => {
  if (!isRecord(value)) return null;
  const resetAt = str(value['resetAt']);
  const outcome = str(value['outcome']);
  return resetAt === null && outcome === null ? null : { resetAt, outcome };
};

const mailAppOf = (value: unknown): MailApp | null => {
  if (!isRecord(value)) return null;
  const name = str(value['name']);
  if (!name || typeof value['enabled'] !== 'boolean') return null;
  return {
    name,
    enabled: value['enabled'],
    relayHost: str(value['relayHost']),
    relayPort: num(value['relayPort']),
    sender: str(value['sender']),
    bootedAt: str(value['bootedAt']),
    lastSuccessAt: str(value['lastSuccessAt']),
    lastFailureAt: str(value['lastFailureAt']),
    lastFailureCode: str(value['lastFailureCode']),
    day: str(value['day']),
    sentDay: num(value['sentDay']) ?? 0,
    failedDay: num(value['failedDay']) ?? 0
  };
};

const mailSenderOf = (value: unknown): MailSender | null => {
  if (!isRecord(value)) return null;
  const kind = value['kind'];
  if (kind !== 'default' && kind !== 'own') return null;
  return {
    kind,
    address: str(value['address']),
    domain: str(value['domain'])
  };
};

const mailOf = (value: unknown): TenantMail | null => {
  if (!isRecord(value)) return null;
  const mail: TenantMail = {
    app: mailAppOf(value['app']),
    sender: mailSenderOf(value['sender']),
    day: str(value['day']),
    dayTotal: num(value['dayTotal']),
    dayLimit: num(value['dayLimit'])
  };
  // `{}` and a value of no known part read as never written
  return mail.app === null &&
    mail.sender === null &&
    mail.dayTotal === null &&
    mail.dayLimit === null
    ? null
    : mail;
};

/** An ISO time as ms; null when it does not parse */
const timeOf = (value: unknown): number | null => {
  const t = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? t : null;
};

const changedAtOf = (value: unknown): TenantChangedAt | null => {
  if (!isRecord(value)) return null;
  const problems = value['problems'];
  return {
    status: timeOf(value['status']),
    problems: isRecord(problems)
      ? Object.fromEntries(
          Object.entries(problems).flatMap(([k, v]) => {
            const t = timeOf(v);
            return t === null ? [] : [[k, t]];
          })
        )
      : {}
  };
};

const database = (value: unknown): TenantDb | null => {
  if (!isRecord(value)) return null;
  const sessions = num(value['sessions']);
  if (sessions === null) return null;
  const by = value['byApplication'];
  const peak = value['peak'];
  const peakConnections = isRecord(peak) ? num(peak['connections']) : null;
  const peakAt = isRecord(peak) ? str(peak['at']) : null;
  return {
    connections: num(value['connections']),
    limit: num(value['limit']),
    peak:
      peakConnections !== null && peakAt
        ? { connections: peakConnections, at: peakAt }
        : null,
    opened: num(value['opened']),
    sizeBytes: num(value['sizeBytes']),
    sessions,
    pooler: num(value['poolerSessions']),
    byApplication: isRecord(by)
      ? Object.fromEntries(
          Object.entries(by).flatMap(([k, v]) => {
            const n = num(v);
            return n === null ? [] : [[k, n]];
          })
        )
      : {}
  };
};

/** A `tenant_state` row with its columns parsed */
export const parseTenantRow = (row: TenantStateInput): TenantRow => {
  const raw = records(row.apps);
  return {
    ...parseRest(row),
    apps: raw.filter((r) => !isPreviewEntry(r)).flatMap((r) => app(r) ?? []),
    previews: raw.filter(isPreviewEntry).flatMap((r) => {
      const parsed = app(r);
      return parsed?.preview === undefined
        ? []
        : [{ ...parsed, preview: parsed.preview }];
    })
  };
};

const parseRest = (
  row: TenantStateInput
): Omit<TenantRow, 'apps' | 'previews'> => ({
  key: row.key,
  at: Date.parse(row.at),
  name: row.name,
  deployment: row.deployment,
  status: row.status,
  domains: records(row.domains).flatMap((r) => {
    const hostname = str(r['hostname']);
    return hostname
      ? [
          {
            hostname,
            app: str(r['app']),
            primary: r['primary'] === true,
            certificate: str(r['certificate']) ?? 'unknown'
          }
        ]
      : [];
  }),
  switches: records(row.switches).flatMap((r) => {
    const name = str(r['app']);
    const flag = str(r['flag']);
    return name && flag
      ? [
          {
            app: name,
            environment: str(r['environment']) ?? '',
            tenant: str(r['tenant']),
            flag
          }
        ]
      : [];
  }),
  db: database(row.db),
  sentry: sentry(row.sentry),
  visitors: visitors(row.visitors),
  deploy: deployRun(row.deploy),
  backup: backupOf(row.backup),
  drift: driftOf(row.drift),
  showcase: showcaseOf(row.showcase),
  mail: mailOf(row.mail),
  changedAt: changedAtOf(row.changed_at),
  errors: isRecord(row.errors)
    ? Object.fromEntries(
        Object.entries(row.errors).flatMap(([k, v]) => {
          const text = str(v);
          return text === null ? [] : [[k, text]];
        })
      )
    : {}
});
