import {
  deployErrorLine,
  deployFailureClass,
  getAppName
} from '@codeware/shared/util/pure';
import * as TOML from 'smol-toml';
import { z } from 'zod';

import { pullRequestOf } from '../../services/fly';
import { libpqEnv } from '../../services/libpq';
import { APPS, summarize } from '../infisical/analysis.logic';
import { GATE_KEY } from '../tenant/gate.logic';

import type { Database } from './supabase.types';

/** The row for what belongs to no tenant: the host apps and the database */
export const SHARED_KEY = '_shared';

export type TenantStateRow =
  Database['public']['Tables']['tenant_state']['Insert'];

/** What one read gave: its value, or a one-line reason it gave none (never "none found") */
export type Reading<T> = { ok: true; value: T } | { ok: false; reason: string };

export const ok = <T>(value: T): Reading<T> => ({ ok: true, value });

/**
 * One line, short, with anything shaped like a url (a connection string with a
 * password) removed: an error message ends up in a table the desk shows.
 */
export const oneLine = (error: unknown): string =>
  plainText(error instanceof Error ? error.message : String(error), 200) ||
  'unknown error';

/** `text` on one line, urls removed, cut to `max` characters; for text from a third party */
export const plainText = (text: string, max: number): string =>
  text
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[url]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export const failed = (error: unknown): Reading<never> => ({
  ok: false,
  reason: oneLine(error)
});

// --- the database read ---

export { libpqEnv };

const SqlSchema = z.object({
  tenants: z.array(
    z.object({
      slug: z.string(),
      name: z.string().nullable(),
      deployment: z.string().nullable(),
      status: z.string().nullable(),
      statsWebsiteId: z.string().nullable(),
      domains: z.array(
        z.object({
          hostname: z.string(),
          app: z.string().nullable(),
          primary: z.boolean(),
          certificateStatus: z.string().nullable()
        })
      )
    })
  ),
  db: z.object({
    sizeBytes: z.number().nullable(),
    sessions: z.number(),
    poolerSessions: z.number(),
    seesAllSessions: z.boolean(),
    connections: z.number(),
    maxConnections: z.number(),
    reservedConnections: z.number(),
    sessionsOpened: z.number(),
    byApplication: z.record(z.string(), z.number())
  })
});

export type TenantRecord = z.infer<typeof SqlSchema>['tenants'][number];
export type DbRecord = z.infer<typeof SqlSchema>['db'];

/** What `platform.sql` printed; throws without echoing any of it */
export const parseSql = (
  stdout: string
): { tenants: TenantRecord[]; db: DbRecord } => {
  try {
    return SqlSchema.parse(JSON.parse(stdout.trim()));
  } catch {
    throw new Error('psql did not print the expected JSON');
  }
};

const ShowcaseSqlSchema = z.array(
  z.object({
    slug: z.string(),
    resetAt: z.string().nullable(),
    outcome: z.string().nullable()
  })
);

export type ShowcaseRecord = z.infer<typeof ShowcaseSqlSchema>[number];

/** What `platform-showcase.sql` printed; throws without echoing any of it */
export const parseShowcaseSql = (stdout: string): ShowcaseRecord[] => {
  try {
    return ShowcaseSqlSchema.parse(JSON.parse(stdout.trim()));
  } catch {
    throw new Error('psql did not print the expected JSON');
  }
};

const MailSqlSchema = z.object({
  apps: z.array(
    z.object({
      name: z.string(),
      enabled: z.boolean(),
      relayHost: z.string().nullable(),
      relayPort: z.number().nullable(),
      sender: z.string().nullable(),
      bootedAt: z.string().nullable(),
      lastSuccessAt: z.string().nullable(),
      lastFailureAt: z.string().nullable(),
      lastFailureCode: z.string().nullable(),
      day: z.string().nullable(),
      sentDay: z.number(),
      failedDay: z.number()
    })
  ),
  senders: z.array(
    z.object({
      slug: z.string(),
      kind: z.string().nullable(),
      address: z.string().nullable(),
      domain: z.string().nullable()
    })
  )
});

export type MailRead = z.infer<typeof MailSqlSchema>;
export type MailAppRecord = MailRead['apps'][number];

/** What `platform-mail.sql` printed; throws without echoing any of it */
export const parseMailSql = (stdout: string): MailRead => {
  try {
    return MailSqlSchema.parse(JSON.parse(stdout.trim()));
  } catch {
    throw new Error('psql did not print the expected JSON');
  }
};

// --- the fly and health reads ---

const DEFAULT_HEALTH_PATH = '/api/health';

const FlyTomlSchema = z.object({
  app: z.string(),
  http_service: z.object({
    checks: z.array(
      z.object({ method: z.string().optional(), path: z.string().optional() })
    )
  })
});

/**
 * The GET health check path of each app, by the base app name in its fly.toml
 * (raw text, keyed by anything). A file that does not parse or names no app or
 * GET check is skipped.
 */
export const healthChecksOf = (
  tomls: Record<string, string>
): Map<string, string> => {
  const checks = new Map<string, string>();
  for (const text of Object.values(tomls)) {
    let parsed: unknown;
    try {
      parsed = TOML.parse(text);
    } catch {
      continue;
    }
    const config = FlyTomlSchema.safeParse(parsed);
    if (!config.success) continue;
    const path = config.data.http_service.checks.find(
      (c) => (c.method ?? 'GET').toUpperCase() === 'GET' && c.path
    )?.path;
    if (path) checks.set(config.data.app, path);
  }
  return checks;
};

/** The health path of a Fly app: that of the longest base name it is or extends with `-` */
export const healthPath = (
  app: string,
  checks: Map<string, string>
): string => {
  let best: string | undefined;
  for (const base of checks.keys()) {
    if (
      (app === base || app.startsWith(`${base}-`)) &&
      (best === undefined || base.length > best.length)
    ) {
      best = base;
    }
  }
  return (
    (best !== undefined ? checks.get(best) : undefined) ?? DEFAULT_HEALTH_PATH
  );
};

/** The part of a Fly machine that is read; the rest of it is never looked at */
export type MachineInput = {
  id: string;
  state: string;
  region: string;
  /** ISO times, as Fly gives them */
  createdAt?: string;
  updatedAt?: string;
  imageRef?: { repository?: string; tag?: string };
  config?: {
    env?: Record<string, string>;
    guest?: { memory_mb?: number };
  };
  /** The result of each `fly.toml` check Fly ran on the machine */
  checks?: Array<{ name: string; status: string }>;
};

export type CertInput = { hostname: string; clientStatus: string };

/** What one `GET` of an app's health path gave */
export type ProbeInput = {
  ok: boolean;
  status: number | null;
  ms: number;
  error?: string;
};

/** A nightly `GET` as it is kept: what it gave and when */
export type ProbeRecord = ProbeInput & { at: string };

/**
 * An app's health: `ok` false when Fly's checks say it is down (`reason`) or
 * its last nightly request failed (`probe`). `status` and `ms` are the
 * probe's, for a desk that reads no more than those.
 */
export type HealthInput = {
  ok: boolean;
  status: number | null;
  ms: number | null;
  /** Why Fly says it is down; null when it doesn't */
  reason: string | null;
  /** Every machine is suspended or stopped */
  asleep: boolean;
  /** The last nightly request; null when none was made yet */
  probe: ProbeRecord | null;
};

/** What Fly reports of an app; its health is worked out from it afterwards */
export type FlyAppRead = {
  name: string;
  /** The pull request number of a preview app; absent on a production app */
  preview?: number;
  machines: Reading<MachineInput[]>;
  certs: Reading<CertInput[]>;
};

export type FlyAppReading = FlyAppRead & { health: HealthInput };

export type SwitchRecord = {
  app: string;
  environment: string;
  tenant: string | null;
  flag: string;
  /** Whether the tenant app's secrets name the site gate password; absent when the app was not read */
  gated?: boolean;
};

/** A deployed commit; anything else in `GIT_SHA` is not taken */
const SHA = /^[0-9a-f]{7,40}$/;

export const machineState = (m: MachineInput) => ({
  id: m.id,
  state: m.state,
  region: m.region,
  ...(m.createdAt ? { createdAt: m.createdAt } : {}),
  ...(m.updatedAt ? { updatedAt: m.updatedAt } : {}),
  memoryMb: m.config?.guest?.memory_mb ?? null,
  image: m.imageRef?.repository
    ? m.imageRef.tag
      ? `${m.imageRef.repository}:${m.imageRef.tag}`
      : m.imageRef.repository
    : null,
  sha: SHA.test(m.config?.env?.['GIT_SHA'] ?? '')
    ? (m.config?.env?.['GIT_SHA'] ?? null)
    : null
});

/** A machine's state with the release its commit holds; null when that wasn't read */
const machineWithVersion = (m: MachineInput, release: ReleaseRead | null) => {
  const state = machineState(m);
  const read = state.sha ? release?.machines[state.sha] : undefined;
  return { ...state, version: read?.ok ? read.value.version : null };
};

const appState = (
  reading: FlyAppReading,
  kind: string,
  behind: boolean | null,
  release: ReleaseRead | null,
  gated?: boolean
) => ({
  app: reading.name,
  kind,
  ...(reading.preview === undefined ? {} : { preview: reading.preview }),
  ...(gated === undefined ? {} : { gated }),
  machines: reading.machines.ok
    ? reading.machines.value.map((m) => machineWithVersion(m, release))
    : null,
  behind,
  latest: release?.latest ?? null,
  certs: reading.certs.ok
    ? reading.certs.value.map((c) => ({
        hostname: c.hostname,
        state: c.clientStatus
      }))
    : null,
  health: {
    ok: reading.health.ok,
    status: reading.health.status,
    ms: reading.health.ms,
    reason:
      reading.health.reason === null
        ? null
        : plainText(reading.health.reason, 200),
    asleep: reading.health.asleep,
    probe: reading.health.probe
      ? {
          ok: reading.health.probe.ok,
          status: reading.health.probe.status,
          ms: reading.health.probe.ms,
          at: plainText(reading.health.probe.at, 40)
        }
      : null
  }
});

type AppState = ReturnType<typeof appState>;

/**
 * What a Fly app is: `cdwr-<app>` is a host app and `cdwr-<app>-<tenant>` a
 * tenant's, the suffix being the tenant's deployment name (or slug). A host app
 * and an app of no known tenant belong to the shared row; with the tenants
 * unread, a suffixed app can't be placed and is left out. A preview app has
 * `pr-<n>` before the tenant suffix.
 */
export const appOwner = (
  app: string,
  tenants: TenantRecord[] | null
): { key: string; kind: string } | null => {
  for (const base of APPS) {
    const prefix = `cdwr-${base}`;
    if (app === prefix) return { key: SHARED_KEY, kind: base };
    if (app.startsWith(`${prefix}-`)) {
      // A preview's `pr-<n>` is no part of the tenant's name
      const suffix = app.slice(prefix.length + 1).replace(/^pr-\d+(?:-|$)/, '');
      if (suffix === '') return { key: SHARED_KEY, kind: base };
      if (!tenants) return null;
      const tenant = tenantOf(suffix, tenants);
      return { key: tenant?.slug ?? SHARED_KEY, kind: base };
    }
  }
  return { key: SHARED_KEY, kind: 'other' };
};

const tenantOf = (
  name: string,
  tenants: TenantRecord[]
): TenantRecord | undefined =>
  tenants.find((t) => t.deployment === name) ??
  tenants.find((t) => t.slug === name);

/** The deploy switches as the tenancy lib reports them, named fields only */
export const switchRecords = (
  environment: string,
  deployments: Parameters<typeof summarize>[1],
  skipped: Parameters<typeof summarize>[2]
): SwitchRecord[] => {
  const records: SwitchRecord[] = [];
  const analysis = summarize(
    environment as Parameters<typeof summarize>[0],
    deployments,
    skipped,
    {}
  );
  for (const { app, host, tenants } of analysis.apps) {
    if (host !== null) {
      records.push({ app, environment, tenant: null, flag: host });
    }
    for (const { tenant, flag } of tenants) {
      records.push({ app, environment, tenant, flag });
    }
  }
  // Only the secret names are looked at, and only for whether the gate is among them
  for (const record of records) {
    const shipped = record.tenant
      ? deployments[record.app]?.find(({ tenant }) => tenant === record.tenant)
      : undefined;
    if (shipped) record.gated = GATE_KEY in (shipped.secrets ?? {});
  }
  return records;
};

// --- the sentry read ---

export type SentryTop = {
  shortId: string;
  level: string;
  count: number;
  title: string;
};

/** An unresolved issue first seen on production in the last 24 hours */
export type SentryFresh = {
  shortId: string;
  level: string;
  title: string;
  firstSeen: string;
};

/** Errors per tenant slug over 24 hours and 7 days, the open (unresolved) ones of the 24 hours, and the top and the newest unresolved issues of each tenant with open errors */
export type SentryRead = {
  org: string;
  day: Record<string, number>;
  week: Record<string, number>;
  open: Record<string, number>;
  tops: Record<string, Reading<SentryTop | null>>;
  fresh: Record<string, Reading<SentryFresh[]>>;
};

const TITLE_MAX = 120;

/** The top issue as a row field: strings from Sentry are one line, urlless and short */
export const sentryTop = (top: SentryTop): SentryTop => ({
  shortId: plainText(top.shortId, 40),
  level: plainText(top.level, 20),
  count: top.count,
  title: plainText(top.title, TITLE_MAX)
});

/** A new issue as a row field, cleaned as the top issue is */
export const sentryFresh = (issue: SentryFresh): SentryFresh => ({
  shortId: plainText(issue.shortId, 40),
  level: plainText(issue.level, 20),
  title: plainText(issue.title, TITLE_MAX),
  firstSeen: plainText(issue.firstSeen, 40)
});

/** The `sentry` column of a tenant; a tenant absent from the grouped result has none */
export const sentrySignal = (read: SentryRead, slug: string) => {
  const top = read.tops[slug];
  // A tenant with no open events has no new issue; null only where the read failed
  const fresh = read.fresh[slug];
  return {
    org: plainText(read.org, 80),
    count24h: read.day[slug] ?? 0,
    open24h: read.open[slug] ?? 0,
    count7d: read.week[slug] ?? 0,
    top: top?.ok && top.value ? sentryTop(top.value) : null,
    fresh:
      fresh === undefined ? [] : fresh.ok ? fresh.value.map(sentryFresh) : null
  };
};

// --- the umami read ---

export const STATS_TIMEZONE = 'Europe/Stockholm';
export const VISITOR_DAYS = 7;

/** The visitors of today so far and the per-day series as Umami answered it */
export type VisitorsRead = {
  today: number;
  days: Array<{ date: string; visitors: number }>;
};

/** Milliseconds the timezone is ahead of UTC at this instant */
const offsetAt = (ms: number): number => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: STATS_TIMEZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric'
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, Number(p.value)])
  ) as Record<string, number>;
  const wall = Date.UTC(
    parts['year'] ?? 0,
    (parts['month'] ?? 1) - 1,
    parts['day'] ?? 1,
    parts['hour'] ?? 0,
    parts['minute'] ?? 0,
    parts['second'] ?? 0
  );
  return wall - Math.floor(ms / 1000) * 1000;
};

/** The calendar day (`YYYY-MM-DD`) in Stockholm at this instant */
export const stockholmDay = (ms: number): string =>
  new Date(ms + offsetAt(ms)).toISOString().slice(0, 10);

/** The instant Stockholm's `day` (`YYYY-MM-DD`) starts, in epoch milliseconds */
export const dayStart = (day: string): number => {
  const utc = Date.parse(`${day}T00:00:00Z`);
  // Midnight comes before a switch of summer time, so the second step settles the day of the switch
  const first = utc - offsetAt(utc);
  return utc - offsetAt(first);
};

/** The `count` days before `today`, oldest first */
export const daysBefore = (today: string, count: number): string[] => {
  const start = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(start - (count - i) * 86_400_000).toISOString().slice(0, 10)
  );
};

/** The `visitors` column: today and each of `days`, a day Umami didn't list counting 0 */
export const visitorsSignal = (read: VisitorsRead, days: string[]) => {
  const per = new Map(read.days.map((d) => [d.date, d.visitors]));
  return {
    today: read.today,
    days: days.map((date) => ({ date, visitors: per.get(date) ?? 0 }))
  };
};

// --- health from Fly's checks and the nightly request ---

/** Minutes past Stockholm midnight from which the nightly request is due: after the 03:30 showcase reset, when the showcases are awake */
export const PROBE_FROM_MINUTES = 3 * 60 + 40;

/** Minutes past midnight in Stockholm at this instant */
export const stockholmMinutes = (ms: number): number => {
  const wall = new Date(ms + offsetAt(ms));
  return wall.getUTCHours() * 60 + wall.getUTCMinutes();
};

const ProbeRecordSchema = z.object({
  ok: z.boolean(),
  status: z.number().nullable(),
  ms: z.number(),
  at: z.string(),
  error: z.string().optional()
});

/** `platform-health.json` in the queue home, as the last tick left it */
export const PlatformHealthSchema = z.object({
  /** The Stockholm day whose nightly request went out; null before the first */
  day: z.string().nullable(),
  /** The last request per app */
  probes: z.record(z.string(), ProbeRecordSchema),
  /** Per app, the machines seen `replacing` and when each was first seen so */
  replacing: z.record(z.string(), z.record(z.string(), z.string())),
  /**
   * Per app, the started machines seen failing a check and when each was first
   * seen so. Defaults empty, so a file from before it parses and keeps its day
   */
  critical: z.record(z.string(), z.record(z.string(), z.string())).default({})
});

export type PlatformHealth = z.infer<typeof PlatformHealthSchema>;

export const emptyHealth = (): PlatformHealth => ({
  day: null,
  probes: {},
  replacing: {},
  critical: {}
});

/** One app's machines seen replacing or critical, each with its first time */
export type MachinesSince = {
  replacing: Record<string, string>;
  critical: Record<string, string>;
};

/** Machine states that hold no running app: one that scaled to zero */
const ASLEEP = new Set(['suspended', 'stopped']);

/**
 * An app's health as Fly reports it, without a request to the app: down when a
 * machine `failed`, or when one reads `replacing`, or is started and fails a
 * check (`critical`), on two ticks in a row. A machine coming up in a rolling
 * deploy can read critical for a tick, so one tick is no reason. `since` holds
 * the machines seen replacing or critical before, and the returned maps what
 * the next tick gets. Unread machines tell nothing, so they are no reason, and
 * `since` carries over unchanged.
 */
export const flyHealth = (
  machines: Reading<MachineInput[]>,
  since: MachinesSince,
  at: string
): MachinesSince & {
  reason: string | null;
  asleep: boolean;
} => {
  // Keep what the tick before saw, so a failed read doesn't restart the count
  if (!machines.ok) return { reason: null, asleep: false, ...since };
  const replacing: Record<string, string> = {};
  const critical: Record<string, string> = {};
  const reasons: string[] = [];
  for (const m of machines.value) {
    if (m.state === 'failed') reasons.push(`Machine ${m.id} failed`);
    if (m.state === 'replacing') {
      const first = since.replacing[m.id] ?? at;
      replacing[m.id] = first;
      if (first !== at) {
        reasons.push(`Machine ${m.id} has been replacing since ${first}`);
      }
    }
    if (m.state === 'started') {
      const failing = (m.checks ?? []).filter((c) => c.status === 'critical');
      if (failing.length === 0) continue;
      const first = since.critical[m.id] ?? at;
      critical[m.id] = first;
      if (first === at) continue;
      const names = failing.map((c) => c.name).join(', ');
      reasons.push(
        `Machine ${m.id} fails its ${failing.length > 1 ? 'checks' : 'check'} ${names} since ${first}`
      );
    }
  }
  return {
    reason: reasons.length > 0 ? reasons.join('; ') : null,
    asleep:
      machines.value.length > 0 &&
      machines.value.every((m) => ASLEEP.has(m.state)),
    replacing,
    critical
  };
};

/**
 * The apps to send a `GET` this tick: every one on the first tick from 03:40
 * Stockholm time of a day the state doesn't name yet, else those whose last
 * request failed (already down, so waking them costs nothing). `all` says
 * whether the nightly round is due.
 */
export const probeTargets = (
  names: string[],
  state: PlatformHealth,
  nowMs: number
): { all: boolean; apps: string[] } => {
  const all =
    state.day !== stockholmDay(nowMs) &&
    stockholmMinutes(nowMs) >= PROBE_FROM_MINUTES;
  return {
    all,
    apps: names.filter((name) => {
      const last = state.probes[name];
      // Down is anything but 200, as the desk's rule reads it
      return all || (last !== undefined && (!last.ok || last.status !== 200));
    })
  };
};

/**
 * Each app with its health, and the state the next tick reads. `probes` are
 * this tick's requests; an app not asked keeps its last one. A failed request
 * makes the app down until one passes, its status as the evidence. `round`
 * says whether the nightly round went out this tick.
 */
export const withHealth = (
  apps: FlyAppRead[],
  state: PlatformHealth,
  probes: Record<string, ProbeRecord>,
  round: boolean,
  nowMs: number
): { apps: FlyAppReading[]; next: PlatformHealth } => {
  const at = new Date(nowMs).toISOString();
  const next: PlatformHealth = {
    day: round ? stockholmDay(nowMs) : state.day,
    probes: {},
    replacing: {},
    critical: {}
  };
  const read = apps.map((app): FlyAppReading => {
    const fly = flyHealth(
      app.machines,
      {
        replacing: state.replacing[app.name] ?? {},
        critical: state.critical[app.name] ?? {}
      },
      at
    );
    const probe = probes[app.name] ?? state.probes[app.name] ?? null;
    if (probe) next.probes[app.name] = probe;
    if (Object.keys(fly.replacing).length > 0) {
      next.replacing[app.name] = fly.replacing;
    }
    if (Object.keys(fly.critical).length > 0) {
      next.critical[app.name] = fly.critical;
    }
    return {
      ...app,
      health: {
        // As the desk's rules read it: no machine is down, and so is a request answered but not with 200
        ok:
          fly.reason === null &&
          !(app.machines.ok && app.machines.value.length === 0) &&
          (probe === null || (probe.ok && probe.status === 200)),
        status: probe?.status ?? null,
        ms: probe?.ms ?? null,
        reason: fly.reason,
        asleep: fly.asleep,
        probe
      }
    };
  });
  return { apps: read, next };
};

// --- the deploy read and behind main ---

/** The last completed deploy of main */
export type DeployRead = {
  runId: number;
  sha: string;
  conclusion: string;
  url: string;
  at: string;
};

/**
 * What the deploy job of a run concluded; a matrix names its jobs `deploy (x)`
 * and one failure fails them all. `none` when the run has no deploy job.
 */
export const deployConclusion = (
  jobs: Array<{ name: string; conclusion: string | null }>
): string => {
  const own = jobs.filter(
    (j) => j.name === 'deploy' || j.name.startsWith('deploy (')
  );
  if (own.length === 0) return 'none';
  const seen = own.map((j) => j.conclusion ?? 'unknown');
  if (seen.some((c) => c === 'failure' || c === 'timed_out')) return 'failure';
  for (const c of ['cancelled', 'success', 'skipped']) {
    if (seen.includes(c)) return c;
  }
  return seen[0] ?? 'none';
};

/** The Nx project an app kind is deployed from; the apps share their names with their projects */
export const projectOf = (kind: string): string | null =>
  (APPS as readonly string[]).includes(kind) ? kind : null;

/** A production release tag of a project, `<project>-<x.y.z>`; previews and anything else are not taken */
export const releaseTag = (project: string, tag: string): string | null =>
  new RegExp(`^${project}-\\d+\\.\\d+\\.\\d+$`).test(tag) ? tag : null;

/** What a machine's commit holds: the newest release tag it contains, and whether that is the latest */
export type MachineRelease = { version: string | null; current: boolean };

/** A project's newest release tag on main, and per machine commit what it runs */
export type ReleaseRead = {
  latest: string | null;
  machines: Record<string, Reading<MachineRelease>>;
};

export type ReleasesRead = {
  /** Why fetching the tags failed; the local tags were used */
  fetchError: string | null;
  /** By project */
  projects: Record<string, Reading<ReleaseRead>>;
};

/** The commits the machines of each project run, each once, for the release read */
export const releaseShas = (
  apps: FlyAppReading[]
): Record<string, string[]> => {
  const shas: Record<string, Set<string>> = {};
  for (const app of apps) {
    if (app.preview !== undefined) continue;
    const project = projectOf(appOwner(app.name, [])?.kind ?? '');
    if (!project || !app.machines.ok) continue;
    for (const m of app.machines.value) {
      const sha = machineState(m).sha;
      if (sha) (shas[project] ??= new Set()).add(sha);
    }
  }
  return Object.fromEntries(
    Object.entries(shas).map(([project, set]) => [project, [...set]])
  );
};

/**
 * Whether an app is behind, by the rule that decides a deploy: some machine's
 * commit doesn't contain the project's newest release tag. The tag is set on
 * the deployed commit, so a machine on that commit or a newer one is current.
 * `behind` is null when that can't be told (no project, no machines, no tag);
 * `error` says why when a read failed rather than there being nothing to compare.
 */
export const behindFlag = (
  kind: string,
  machines: Array<{ sha: string | null }> | null,
  releases: Record<string, Reading<ReleaseRead>>
): { behind: boolean | null; error?: string } => {
  const project = projectOf(kind);
  if (!project || !machines) return { behind: null };
  const shas = machines.flatMap((m) => (m.sha ? [m.sha] : []));
  if (shas.length === 0) return { behind: null };
  const read = releases[project];
  if (!read) return { behind: null, error: 'not read' };
  if (!read.ok) return { behind: null, error: read.reason };
  if (read.value.latest === null) return { behind: null };
  let error: string | undefined;
  for (const sha of shas) {
    const machine = read.value.machines[sha];
    if (!machine) {
      error ??= 'not read';
    } else if (!machine.ok) {
      error ??= machine.reason;
    } else if (!machine.value.current) {
      return { behind: true };
    }
  }
  return error === undefined ? { behind: false } : { behind: null, error };
};

// --- the backup read ---

/** How the last `cdwr agent backup` run went, as it wrote it */
export type BackupRun = { at: string; ok: boolean; error: string | null };

/**
 * What `cdwr agent backup` left under the queue's home: the newest dump (with
 * the size of its two files, null when they can't be read), how many dumps
 * there are, and the status file, which is a reading of its own so an
 * unreadable one is named instead of passing for "never ran".
 */
export type BackupRead = {
  newest: { name: string; takenAt: string; bytes: number | null } | null;
  count: number;
  lastRun: Reading<BackupRun | null>;
};

// --- the sweep read ---

/** `sweep.json` in the queue home, as far as the desk needs it; `cdwr agent sweep` writes it */
export const SweepFileSchema = z.object({
  at: z.string(),
  findings: z.array(
    z.object({
      key: z.string(),
      rule: z.string(),
      subject: z.string(),
      message: z.string(),
      fix: z.string()
    })
  ),
  unchecked: z.array(z.object({ rule: z.string(), reason: z.string() }))
});

/** What the last `cdwr agent sweep` found, and the rules it could not check */
export type SweepRead = z.infer<typeof SweepFileSchema>;

// --- the day's connection peak ---

/** `db-peak.json` in the queue home, as the last tick left it */
export const DbPeakSchema = z.object({
  /** The UTC day the peak belongs to, `YYYY-MM-DD` */
  day: z.string(),
  /** Null while no tick of the day could count every session */
  connections: z.number().nullable(),
  at: z.string(),
  /** Set by a tick that counted every session; a file older than this flag reads as not */
  counted: z.boolean().default(false),
  /** `sessionsOpened` at the last tick, for the next tick's delta */
  sessionsOpened: z.number()
});

export type DbPeak = z.infer<typeof DbPeakSchema>;

/**
 * The tick's sample merged into the day's peak. A tick samples once every 10
 * minutes and misses a short burst, so `opened` (sessions opened since the last
 * tick) shows one anyway. It is null on the first tick, and when the counter
 * went down (a restart or a statistics reset).
 */
export const mergePeak = (
  previous: DbPeak | null,
  sample: { at: string; connections: number | null; sessionsOpened: number }
): { peak: DbPeak; opened: number | null } => {
  const day = sample.at.slice(0, 10);
  // A sample that could not count every session never lowers or sets the
  // peak, and keeps only a peak that was counted: one the old code wrote while
  // the role saw its own session alone is dropped
  const keep =
    previous !== null &&
    previous.day === day &&
    previous.connections !== null &&
    previous.counted &&
    (sample.connections === null || previous.connections >= sample.connections);
  return {
    peak: {
      day,
      connections: keep ? previous.connections : sample.connections,
      at: keep ? previous.at : sample.at,
      counted: keep || sample.connections !== null,
      sessionsOpened: sample.sessionsOpened
    },
    opened:
      previous !== null && sample.sessionsOpened >= previous.sessionsOpened
        ? sample.sessionsOpened - previous.sessionsOpened
        : null
  };
};

// --- the rows ---

export interface PlatformReadings {
  at: string;
  tenants: Reading<TenantRecord[]>;
  /** Comes from the same query as the tenants */
  db: Reading<DbRecord>;
  /** From a query of its own: a failed read leaves `showcase` under the shared row's errors and no data */
  showcase: Reading<ShowcaseRecord[]>;
  /** From a query of its own, as `showcase`: a failed read leaves `mail` under the shared row's errors */
  mail: Reading<MailRead>;
  fly: Reading<FlyAppReading[]>;
  /** All Fly app names, previews included, for checking the sweep's orphan-app findings */
  flyNames: Reading<string[]>;
  switches: Reading<SwitchRecord[]>;
  sentry: Reading<SentryRead>;
  /** By tenant slug, for the tenants that have a statistics website */
  visitors: Record<string, Reading<VisitorsRead>>;
  deploy: Reading<DeployRead>;
  /** Release tags by project, for the commits `releaseShas` named */
  releases: ReleasesRead;
  /** null: no backups folder and no status file, or no queue home */
  backup: BackupRead | null;
  /** null: no `sweep.json` (the sweep never ran) or no queue home; a file that doesn't parse is a failed reading */
  sweep: Reading<SweepRead> | null;
  /** `mergePeak` of this tick; null when the database wasn't read */
  dbPeak: { peak: DbPeak; opened: number | null } | null;
  /** The per-app results of the deploy run `deploy` names (its newest attempt); empty when none were read */
  deployApps?: DeployAppResultRow[];
}

type Errors = Record<string, string>;

/**
 * The `apps` of the shared row's `deploy` column: each per-app result of the run, with the
 * row it belongs to (by its Fly app as `appOwner` places it, else its tenant; a host app and an
 * app of no known tenant are `_shared`). `row` is null when the tenants weren't read, or an app-less
 * result names an unknown tenant; the problems put those on `_shared` too.
 */
const deployAppsSignal = (
  results: DeployAppResultRow[],
  tenants: TenantRecord[] | null
) =>
  results.map((r) => ({
    name: r.name,
    app: r.app,
    tenant: r.tenant,
    project: r.project,
    row: r.app
      ? (appOwner(r.app, tenants)?.key ?? null)
      : r.tenant
        ? tenants
          ? (tenantOf(r.tenant, tenants)?.slug ?? null)
          : null
        : SHARED_KEY,
    outcome: r.outcome,
    failureClass: r.failure_class,
    errorLine: r.error_line,
    stillServing: r.still_serving
  }));

/** The `backup` column of the shared row; the desk parses exactly these fields */
const backupSignal = (read: BackupRead) => {
  const run = read.lastRun.ok ? read.lastRun.value : null;
  return {
    newest: read.newest ? plainText(read.newest.name, 80) : null,
    newestAt: read.newest ? plainText(read.newest.takenAt, 40) : null,
    count: read.count,
    bytes: read.newest?.bytes ?? null,
    lastRun: run
      ? {
          at: plainText(run.at, 40),
          ok: run.ok,
          error: run.error === null ? null : plainText(run.error, 200)
        }
      : null
  };
};

/**
 * The sweep's findings without the `orphan-app` ones whose app is no longer on Fly: the sweep
 * runs once a day, so an app destroyed since still reads as left over. With the names unread
 * nothing is known, and the sweep stands as it was.
 */
export const liveFindings = (
  read: SweepRead,
  names: Reading<string[]>
): SweepRead => {
  if (!names.ok) return read;
  const live = new Set(names.value);
  return {
    ...read,
    findings: read.findings.filter(
      (f) => f.rule !== 'orphan-app' || live.has(f.subject)
    )
  };
};

/** The most findings the `drift` column holds; the sweep finds a handful at most */
const DRIFT_FINDINGS = 50;

/** The `drift` column of the shared row; the desk parses exactly these fields */
const driftSignal = (read: SweepRead) => ({
  at: plainText(read.at, 40),
  findings: read.findings.slice(0, DRIFT_FINDINGS).map((f) => ({
    key: plainText(f.key, 200),
    rule: plainText(f.rule, 80),
    subject: plainText(f.subject, 120),
    message: plainText(f.message, 200),
    fix: plainText(f.fix, 300)
  })),
  unchecked: read.unchecked.map((u) => ({
    rule: plainText(u.rule, 80),
    reason: plainText(u.reason, 200)
  }))
});

/** The `showcase` column of a tenant's row: empty for a tenant that is not a showcase. After a failed read the column is not sent */
const showcaseSignal = (read: Reading<ShowcaseRecord[]>, slug: string) => {
  const found = read.ok ? read.value.find((s) => s.slug === slug) : undefined;
  return found
    ? {
        resetAt: found.resetAt === null ? null : plainText(found.resetAt, 40),
        outcome: found.outcome === null ? null : plainText(found.outcome, 200)
      }
    : {};
};

/** Brevo's free plan: sends a day over every tenant, counted from UTC midnight (an assumption) */
export const MAIL_DAY_LIMIT = 300;

/** One cms app's mail as it recorded it, named fields only */
const mailAppSignal = (app: MailAppRecord) => ({
  name: plainText(app.name, 80),
  enabled: app.enabled,
  relayHost: app.relayHost === null ? null : plainText(app.relayHost, 120),
  relayPort: app.relayPort,
  sender: app.sender === null ? null : plainText(app.sender, 200),
  bootedAt: app.bootedAt === null ? null : plainText(app.bootedAt, 40),
  lastSuccessAt:
    app.lastSuccessAt === null ? null : plainText(app.lastSuccessAt, 40),
  lastFailureAt:
    app.lastFailureAt === null ? null : plainText(app.lastFailureAt, 40),
  lastFailureCode:
    app.lastFailureCode === null ? null : plainText(app.lastFailureCode, 40),
  day: app.day === null ? null : plainText(app.day, 10),
  sentDay: app.sentDay,
  failedDay: app.failedDay
});

/**
 * The `mail` column of each row, by row key: a tenant's own cms app and its
 * sender, and on the shared row the host cms with the day's sends over every
 * app. After a failed read the column is not sent.
 */
const mailSignals = (
  read: MailRead,
  known: TenantRecord[] | null,
  at: string
) => {
  const day = at.slice(0, 10);
  const appOf = new Map<string, ReturnType<typeof mailAppSignal>>();
  for (const app of read.apps) {
    if (pullRequestOf(app.name) !== undefined) continue;
    const owner = appOwner(app.name, known);
    if (owner?.kind !== 'cms') continue;
    if (owner.key === SHARED_KEY && app.name !== 'cdwr-cms') continue;
    appOf.set(owner.key, mailAppSignal(app));
  }
  const senderOf = (slug: string) => {
    const s = read.senders.find((x) => x.slug === slug);
    return s
      ? {
          kind: s.kind === 'own' ? 'own' : 'default',
          address: s.address === null ? null : plainText(s.address, 200),
          domain: s.domain === null ? null : plainText(s.domain, 200)
        }
      : null;
  };
  return {
    tenant: (slug: string) => ({
      app: appOf.get(slug) ?? null,
      sender: senderOf(slug)
    }),
    shared: {
      app: appOf.get(SHARED_KEY) ?? null,
      day,
      dayTotal: read.apps
        .filter((a) => a.day === day)
        .reduce((sum, a) => sum + a.sentDay, 0),
      dayLimit: MAIL_DAY_LIMIT
    }
  };
};

const note = (errors: Errors, source: string, reason: string): void => {
  errors[source] = errors[source] ? `${errors[source]}; ${reason}` : reason;
};

const certificateIn = (
  hostname: string,
  apps: AppState[]
): string | undefined => {
  for (const app of apps) {
    const found = app.certs?.find((c) => c.hostname === hostname);
    if (found) return found.state;
  }
  return undefined;
};

/**
 * A domain's certificate, looked up on the app the domain names (any app read,
 * the host app included). When the domain names no app, or one that wasn't
 * read, the tenant's own apps are searched instead. Returns a `certs` reason
 * for the row when the lookup could not be made.
 */
const certificateOf = (
  domain: { hostname: string; app: string | null },
  own: AppState[],
  byName: Map<string, AppState>,
  flyRead: boolean
): { state: string; error?: string } => {
  if (!flyRead) return { state: 'unknown' };
  const named = domain.app ? byName.get(domain.app) : undefined;
  if (named) {
    if (named.certs === null) return { state: 'unknown' };
    return {
      state: certificateIn(domain.hostname, [named]) ?? 'missing'
    };
  }
  const found = certificateIn(domain.hostname, own);
  if (found) return { state: found };
  if (domain.app) {
    return {
      state: 'unknown',
      error: `${domain.hostname}: ${domain.app} was not read`
    };
  }
  return {
    state: own.some((app) => app.certs === null) ? 'unknown' : 'missing'
  };
};

/**
 * The certificates of the host apps (`cdwr-<app>`), as Fly reports them; there is no recorded domain
 * to match. A hostname a tenant claims stays on that tenant's row only.
 */
const hostDomains = (apps: AppState[], claimed: ReadonlySet<string>) =>
  apps
    .filter((app) => app.app === `cdwr-${app.kind}`)
    .flatMap((app) =>
      (app.certs ?? [])
        .filter((c) => !claimed.has(c.hostname))
        .map((c) => ({
          hostname: c.hostname,
          app: app.kind,
          primary: false,
          certificate: c.state,
          recordedCertificate: null
        }))
    );

/**
 * One row per tenant plus the shared row, from what was read. A failed read
 * leaves an entry under its source name in `errors` of every row it would have
 * filled, so an empty list never reads as "none". The rows are built field by
 * field: nothing a source returns is spread into one.
 */
export const buildRows = (
  readings: PlatformReadings
): { rows: TenantStateRow[]; prune: string[] | null } => {
  const {
    at,
    tenants,
    db,
    showcase,
    mail,
    fly,
    flyNames,
    switches,
    sentry,
    visitors,
    deploy,
    releases,
    backup,
    sweep,
    dbPeak,
    deployApps = []
  } = readings;
  const known = tenants.ok ? tenants.value : null;
  const mailOf = mail.ok ? mailSignals(mail.value, known, at) : null;

  const errors = new Map<string, Errors>();
  const errorsOf = (key: string): Errors => {
    let own = errors.get(key);
    if (!own) errors.set(key, (own = {}));
    return own;
  };
  const apps = new Map<string, AppState[]>();
  // Preview apps by owner, kept apart from `apps` so domains and certificates see production only
  const previews = new Map<string, AppState[]>();
  // Every app read, by name, with its owner and why its certificates weren't read
  const byName = new Map<string, AppState>();
  const appInfo = new Map<string, { key: string; certsReason?: string }>();
  const switchList = new Map<string, SwitchRecord[]>();
  const visitorDays = daysBefore(stockholmDay(Date.parse(at)), VISITOR_DAYS);

  // Failures of a whole source show on every row it feeds
  const keys = [...(known?.map((t) => t.slug) ?? []), SHARED_KEY];
  for (const key of keys) errorsOf(key);
  if (!tenants.ok) note(errorsOf(SHARED_KEY), 'tenants', tenants.reason);
  if (!db.ok) note(errorsOf(SHARED_KEY), 'db', db.reason);
  else if (!db.value.seesAllSessions) {
    note(
      errorsOf(SHARED_KEY),
      'db',
      'platform role lacks pg_read_all_stats: connections counts only its own sessions'
    );
  }
  if (!showcase.ok) note(errorsOf(SHARED_KEY), 'showcase', showcase.reason);
  if (!mail.ok) note(errorsOf(SHARED_KEY), 'mail', mail.reason);
  if (!fly.ok) for (const key of keys) note(errorsOf(key), 'fly', fly.reason);
  if (!switches.ok) {
    for (const key of keys) note(errorsOf(key), 'switches', switches.reason);
  }
  if (!sentry.ok) {
    for (const key of keys) note(errorsOf(key), 'sentry', sentry.reason);
  } else {
    for (const [slug, top] of Object.entries(sentry.value.tops)) {
      if (
        !top.ok &&
        (slug === SHARED_KEY || known?.some((t) => t.slug === slug))
      ) {
        note(errorsOf(slug), 'sentry', `top issue: ${top.reason}`);
      }
    }
    for (const [slug, fresh] of Object.entries(sentry.value.fresh)) {
      if (
        !fresh.ok &&
        (slug === SHARED_KEY || known?.some((t) => t.slug === slug))
      ) {
        note(errorsOf(slug), 'sentry', `new issues: ${fresh.reason}`);
      }
    }
  }
  if (!deploy.ok) note(errorsOf(SHARED_KEY), 'github', deploy.reason);
  if (releases.fetchError !== null) {
    note(errorsOf(SHARED_KEY), 'behind', releases.fetchError);
  }
  if (backup && !backup.lastRun.ok) {
    note(errorsOf(SHARED_KEY), 'backup', backup.lastRun.reason);
  }
  if (sweep && !sweep.ok) note(errorsOf(SHARED_KEY), 'sweep', sweep.reason);

  // Whether each tenant's app holds the gate password, by tenant slug and app kind
  const gated = new Map<string, boolean>();
  if (switches.ok && known) {
    for (const record of switches.value) {
      if (record.tenant === null || record.gated === undefined) continue;
      const tenant = tenantOf(record.tenant, known);
      if (tenant) gated.set(`${tenant.slug}\u0000${record.app}`, record.gated);
    }
  }

  if (fly.ok) {
    for (const reading of fly.value) {
      const owner = appOwner(reading.name, known);
      if (!owner) continue;
      if (reading.preview !== undefined) {
        // A preview rides along in the row's apps, marked; it has no release to be behind. A failed read is noted under a key of its own, which no problem rule reads
        if (!reading.machines.ok) {
          note(
            errorsOf(owner.key),
            'previews',
            `${reading.name}: ${reading.machines.reason}`
          );
        }
        const state = appState(reading, owner.kind, null, null);
        previews.set(owner.key, [...(previews.get(owner.key) ?? []), state]);
        continue;
      }
      const own = errorsOf(owner.key);
      const { behind, error } = behindFlag(
        owner.kind,
        reading.machines.ok ? reading.machines.value.map(machineState) : null,
        releases.projects
      );
      const project = projectOf(owner.kind);
      const release = project ? releases.projects[project] : undefined;
      if (error !== undefined) note(own, 'behind', `${reading.name}: ${error}`);
      if (!reading.machines.ok) {
        note(own, 'fly', `${reading.name}: ${reading.machines.reason}`);
      }
      if (!reading.certs.ok) {
        note(own, 'certs', `${reading.name}: ${reading.certs.reason}`);
      }
      const state = appState(
        reading,
        owner.kind,
        behind,
        release?.ok ? release.value : null,
        owner.key === SHARED_KEY
          ? undefined
          : gated.get(`${owner.key}\u0000${owner.kind}`)
      );
      apps.set(owner.key, [...(apps.get(owner.key) ?? []), state]);
      byName.set(reading.name, state);
      appInfo.set(reading.name, {
        key: owner.key,
        ...(reading.certs.ok ? {} : { certsReason: reading.certs.reason })
      });
    }
  }

  if (switches.ok) {
    for (const record of switches.value) {
      // A tenant's switch can't be placed while the tenants are unread
      if (record.tenant !== null && !known) continue;
      const tenant =
        record.tenant !== null && known
          ? tenantOf(record.tenant, known)
          : undefined;
      const key = tenant?.slug ?? SHARED_KEY;
      switchList.set(key, [...(switchList.get(key) ?? []), record]);
    }
  }

  const switchState = (key: string) =>
    (switchList.get(key) ?? []).map((s) => ({
      app: s.app,
      environment: s.environment,
      tenant: s.tenant,
      flag: s.flag
    }));

  const rows: TenantStateRow[] = (known ?? [])
    .slice()
    .sort((a, b) => a.slug.localeCompare(b.slug))
    .map((t) => {
      const own = apps.get(t.slug) ?? [];
      const seen = t.statsWebsiteId ? visitors[t.slug] : undefined;
      if (t.statsWebsiteId) {
        if (!seen) note(errorsOf(t.slug), 'umami', 'not read');
        else if (!seen.ok) note(errorsOf(t.slug), 'umami', seen.reason);
      }
      // A named app on another row whose certificates weren't read: its
      // reason shows here too, once per app
      const noted = new Set<string>();
      const domains = t.domains.map((d) => {
        const { state, error } = certificateOf(d, own, byName, fly.ok);
        if (error !== undefined) note(errorsOf(t.slug), 'certs', error);
        const info = d.app ? appInfo.get(d.app) : undefined;
        if (
          d.app &&
          info?.certsReason !== undefined &&
          info.key !== t.slug &&
          !noted.has(d.app)
        ) {
          noted.add(d.app);
          note(errorsOf(t.slug), 'certs', `${d.app}: ${info.certsReason}`);
        }
        return {
          hostname: d.hostname,
          app: d.app,
          primary: d.primary,
          certificate: state,
          recordedCertificate: d.certificateStatus
        };
      });
      return {
        key: t.slug,
        at,
        name: t.name,
        deployment: t.deployment,
        status: t.status,
        apps: [...own, ...(previews.get(t.slug) ?? [])],
        domains,
        switches: switchState(t.slug),
        db: {},
        sentry: sentry.ok ? sentrySignal(sentry.value, t.slug) : {},
        visitors: seen?.ok ? visitorsSignal(seen.value, visitorDays) : {},
        deploy: {},
        backup: {},
        drift: {},
        showcase: showcaseSignal(showcase, t.slug),
        mail: mailOf ? mailOf.tenant(t.slug) : {},
        errors: errorsOf(t.slug)
      };
    });

  rows.push({
    key: SHARED_KEY,
    at,
    name: null,
    deployment: null,
    status: null,
    apps: [
      ...(apps.get(SHARED_KEY) ?? []),
      ...(previews.get(SHARED_KEY) ?? [])
    ],
    domains: hostDomains(
      apps.get(SHARED_KEY) ?? [],
      new Set((known ?? []).flatMap((t) => t.domains.map((d) => d.hostname)))
    ),
    switches: switchState(SHARED_KEY),
    db: db.ok
      ? {
          sizeBytes: db.value.sizeBytes,
          sessions: db.value.sessions,
          poolerSessions: db.value.poolerSessions,
          // Unknown rather than the role's own session, which would read as fine
          connections: db.value.seesAllSessions ? db.value.connections : null,
          // What a role without superuser can use
          limit: db.value.maxConnections - db.value.reservedConnections,
          peak:
            dbPeak && dbPeak.peak.connections !== null
              ? {
                  connections: dbPeak.peak.connections,
                  at: plainText(dbPeak.peak.at, 40)
                }
              : null,
          opened: dbPeak?.opened ?? null,
          byApplication: db.value.seesAllSessions
            ? Object.fromEntries(Object.entries(db.value.byApplication))
            : {}
        }
      : {},
    sentry: sentry.ok ? sentrySignal(sentry.value, SHARED_KEY) : {},
    visitors: {},
    deploy: deploy.ok
      ? {
          runId: deploy.value.runId,
          sha: deploy.value.sha,
          conclusion: deploy.value.conclusion,
          url: deploy.value.url,
          at: deploy.value.at,
          apps: deployAppsSignal(deployApps, known)
        }
      : {},
    backup: backup ? backupSignal(backup) : {},
    drift: sweep?.ok ? driftSignal(liveFindings(sweep.value, flyNames)) : {},
    showcase: {},
    mail: mailOf ? mailOf.shared : {},
    errors: errorsOf(SHARED_KEY)
  });

  // A vanished tenant's row goes only when the tenants were read: a failed read is not "none"
  return { rows, prune: known ? rows.map((r) => r.key) : null };
};

/** The value of PostgREST's `key=` filter that selects the rows whose key is none of `keep` */
export const vanishedFilter = (keep: string[]): string =>
  `not.in.(${keep
    .map((k) => `"${k.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',')})`;

// --- the per-app results of a production deploy run ---

/**
 * One entry of a run's `fly-projects.json`. Lenient: the optional fields of a
 * failed entry are new, an old artifact lacks them, and extra fields pass.
 */
const DeployEntrySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('deploy'),
    app: z.string(),
    name: z.string(),
    projectName: z.string()
  }),
  z.object({
    action: z.literal('failed'),
    appOrProject: z.string(),
    error: z.string(),
    failureClass: z.enum(['transient', 'needs-fix']).nullish(),
    errorLine: z.string().nullish(),
    app: z.string().nullish(),
    projectName: z.string().nullish(),
    tenant: z.string().nullish()
  }),
  z.object({
    action: z.literal('skipped'),
    appOrProject: z.string(),
    reason: z.string()
  }),
  z.object({ action: z.literal('destroy') })
]);

export type DeployEntry = z.infer<typeof DeployEntrySchema>;

/** The entries of a run's artifact; one of an unknown shape is left out, a non-array throws */
export const parseDeployEntries = (json: unknown): DeployEntry[] => {
  if (!Array.isArray(json)) throw new Error('the deploy artifact is no array');
  return json.flatMap((raw: unknown) => {
    const parsed = DeployEntrySchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
};

export type DeployAppResultRow = {
  run_id: number;
  run_attempt: number;
  /** The display label: `project`, or `project (tenant)` when scoped */
  name: string;
  app: string | null;
  tenant: string | null;
  project: string;
  outcome: 'deployed' | 'failed' | 'skipped';
  failure_class: 'transient' | 'needs-fix' | null;
  error_line: string | null;
  still_serving: boolean | null;
  checked_at: string;
};

/** `project (tenant)` as the deploy writes a scoped project; a plain name has no tenant */
const splitLabel = (
  label: string
): { project: string; tenant: string | null } => {
  const match = /^(.+) \((.+)\)$/.exec(label);
  return match
    ? { project: match[1] as string, tenant: match[2] as string }
    : { project: label, tenant: null };
};

/**
 * The Fly app of a failed entry an old artifact gave no app for: production
 * names are the config's app name, with `-<tenant>` for a tenant, and a deployed
 * entry of the same project tells the config's name. Null without such a sibling.
 */
const siblingApp = (
  entries: DeployEntry[],
  project: string,
  tenant: string | null
): string | null => {
  for (const entry of entries) {
    if (entry.action !== 'deploy' || entry.projectName !== project) continue;
    const siblingTenant = splitLabel(entry.name).tenant;
    const configAppName =
      siblingTenant && entry.app.endsWith(`-${siblingTenant}`)
        ? entry.app.slice(0, -(siblingTenant.length + 1))
        : entry.app;
    return getAppName({
      environment: 'production',
      configAppName,
      ...(tenant ? { tenantId: tenant } : {})
    });
  }
  return null;
};

/**
 * The rows of one run's artifact for `deploy_app_results`: what each project
 * (and tenant) of the run did. `stillServing` is the check of each failed
 * entry's app, by app name. Two entries of one name keep the last, since one
 * upsert may not hold a key twice; destroy entries are no result.
 */
export const deployResultRows = (
  run: { runId: number; runAttempt: number },
  entries: DeployEntry[],
  checkedAt: string,
  stillServing: Record<string, boolean | null>
): DeployAppResultRow[] => {
  const base = {
    run_id: run.runId,
    run_attempt: run.runAttempt,
    checked_at: checkedAt
  };
  const rows = new Map<string, DeployAppResultRow>();
  for (const entry of entries) {
    if (entry.action === 'deploy') {
      rows.set(entry.name, {
        ...base,
        name: entry.name,
        app: entry.app,
        tenant: splitLabel(entry.name).tenant,
        project: entry.projectName,
        outcome: 'deployed',
        failure_class: null,
        error_line: null,
        still_serving: null
      });
    } else if (entry.action === 'skipped') {
      const { project, tenant } = splitLabel(entry.appOrProject);
      rows.set(entry.appOrProject, {
        ...base,
        name: entry.appOrProject,
        app: null,
        tenant,
        project,
        outcome: 'skipped',
        failure_class: null,
        error_line: entry.reason,
        still_serving: null
      });
    } else if (entry.action === 'failed') {
      const label = splitLabel(entry.appOrProject);
      const project = entry.projectName ?? label.project;
      const tenant = entry.tenant ?? label.tenant;
      const app = entry.app ?? siblingApp(entries, project, tenant);
      rows.set(entry.appOrProject, {
        ...base,
        name: entry.appOrProject,
        app,
        tenant,
        project,
        outcome: 'failed',
        failure_class: entry.failureClass ?? deployFailureClass(entry.error),
        // The artifact is not masked like the run log, and anon reads the table
        error_line: plainText(
          entry.errorLine ?? deployErrorLine(entry.error),
          200
        ),
        still_serving: app ? (stillServing[app] ?? null) : null
      });
    }
  }
  return [...rows.values()];
};

/** The rows of one run's newest attempt among `rows`; none when the run has none */
export const runResults = (
  rows: DeployAppResultRow[],
  runId: number
): DeployAppResultRow[] => {
  const own = rows.filter((r) => r.run_id === runId);
  const newest = Math.max(...own.map((r) => r.run_attempt));
  return own.filter((r) => r.run_attempt === newest);
};

/** The apps a run's failed entries name, which the collector checks for still serving */
export const failedApps = (entries: DeployEntry[]): string[] => {
  const apps = new Set<string>();
  for (const row of deployResultRows(
    { runId: 0, runAttempt: 0 },
    entries,
    '',
    {}
  )) {
    if (row.outcome === 'failed' && row.app) apps.add(row.app);
  }
  return [...apps];
};

/**
 * Whether a run deployed preview apps (`<app>-pr-<n>`, with `-<tenant>` after):
 * the runs API doesn't tell a manual dispatch's environment, its app names do.
 */
export const isPreviewRun = (entries: DeployEntry[]): boolean =>
  entries.some(
    (entry) =>
      (entry.action === 'deploy' || entry.action === 'failed') &&
      /-pr-\d+(?:-|$)/.test(entry.app ?? '')
  );

/** Machine states that serve a request, or wake for one */
const WAKEABLE = ['started', 'suspended', 'stopped'];

/**
 * Whether a failed deploy left its app serving the old release: the health
 * request answered 200, a machine is started or can wake (suspended, stopped),
 * and none runs the run's commit.
 */
export const stillServingVerdict = (input: {
  runSha: string;
  machines: { state: string; sha: string | null }[];
  probe: ProbeInput;
}): boolean => {
  const { runSha, machines, probe } = input;
  const wanted = runSha.toLowerCase();
  const runs = (sha: string | null) => {
    const have = sha?.toLowerCase();
    return !!have && (have.startsWith(wanted) || wanted.startsWith(have));
  };
  return (
    probe.status === 200 &&
    machines.some((m) => WAKEABLE.includes(m.state)) &&
    !machines.some((m) => runs(m.sha))
  );
};

/** The one query's reading as the two readings `buildRows` takes */
export const splitDatabase = (
  reading: Reading<{ tenants: TenantRecord[]; db: DbRecord }>
): { tenants: Reading<TenantRecord[]>; db: Reading<DbRecord> } =>
  reading.ok
    ? {
        tenants: ok(reading.value.tenants),
        db: ok(reading.value.db)
      }
    : { tenants: reading, db: reading };
