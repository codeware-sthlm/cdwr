import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { backupsRoot, listBackups } from '../../services/backups';
import {
  belongsTo,
  fly,
  listAppNames,
  pullRequestOf
} from '../../services/fly';
import { CommandError, childEnv, run } from '../../services/shell';
import { deployments, tenancyConfig } from '../../services/tenancy';
import { websiteDays, websiteStats } from '../../services/umami';
import { APPS } from '../infisical/analysis.logic';

import { type PlatformAlerts, PlatformAlertsSchema } from './platform.alerts';
import {
  type BackupRead,
  type DbPeak,
  DbPeakSchema,
  type DbRecord,
  type DeployAppResultRow,
  type DeployRead,
  type FlyAppRead,
  type MachineInput,
  type MachineRelease,
  type MailRead,
  type PlatformHealth,
  PlatformHealthSchema,
  type ProbeInput,
  type ProbeRecord,
  type Reading,
  type ReleaseRead,
  type ReleasesRead,
  SHARED_KEY,
  STATS_TIMEZONE,
  type SentryFresh,
  type SentryRead,
  type SentryTop,
  type ShowcaseRecord,
  SweepFileSchema,
  type SweepRead,
  type SwitchRecord,
  type TenantRecord,
  VISITOR_DAYS,
  type VisitorsRead,
  dayStart,
  daysBefore,
  deployConclusion,
  deployResultRows,
  emptyHealth,
  failed,
  failedApps,
  healthChecksOf,
  healthPath,
  isPreviewRun,
  libpqEnv,
  machineState,
  ok,
  oneLine,
  parseDeployEntries,
  parseMailSql,
  parseShowcaseSql,
  parseSql,
  releaseTag,
  stillServingVerdict,
  stockholmDay,
  switchRecords
} from './platform.logic';
import { SWEEP_FILE } from './sweep';
import { readZipEntry } from './unzip';

export const DATABASE_URL_ENV = 'PLATFORM_DATABASE_URL';
export const INFISICAL_ENVS = [
  'PLATFORM_INFISICAL_CLIENT_ID',
  'PLATFORM_INFISICAL_CLIENT_SECRET',
  'PLATFORM_INFISICAL_PROJECT_ID'
] as const;

const SQL_DIR = dirname(fileURLToPath(import.meta.url));
const SQL_FILE = join(SQL_DIR, 'platform.sql');
const SHOWCASE_SQL_FILE = join(SQL_DIR, 'platform-showcase.sql');
const MAIL_SQL_FILE = join(SQL_DIR, 'platform-mail.sql');
const HEALTH_TIMEOUT_MS = 10_000;
const PSQL_TIMEOUT_MS = 30_000;
const HTTP_TIMEOUT_MS = 15_000;

/** The stdout of one read-only query file through psql; the failure is a one-line reason */
async function psql(
  env: NodeJS.ProcessEnv,
  file: string
): Promise<Reading<string>> {
  const url = env[DATABASE_URL_ENV];
  if (!url) return failed(`${DATABASE_URL_ENV} is not set`);
  try {
    // The connection string goes through the child's env, never its arguments or our output
    const { stdout } = await run(
      'psql',
      [
        '--no-psqlrc',
        '-X',
        '-q',
        '-A',
        '-t',
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        file
      ],
      {
        env: childEnv(env, { ...libpqEnv(url), PGCONNECT_TIMEOUT: '10' }),
        timeout: PSQL_TIMEOUT_MS
      }
    );
    return ok(stdout);
  } catch (error) {
    // A CommandError names the command and its stderr, which can quote the connection
    return failed(
      error instanceof CommandError
        ? `psql failed (${error.code}): ${error.stderr}`
        : error
    );
  }
}

/** Tenants and database figures, from the read-only query beside this file */
export async function readDatabase(
  env: NodeJS.ProcessEnv
): Promise<Reading<{ tenants: TenantRecord[]; db: DbRecord }>> {
  const read = await psql(env, SQL_FILE);
  if (!read.ok) return read;
  try {
    return ok(parseSql(read.value));
  } catch (error) {
    return failed(error);
  }
}

/** How the nightly reset went for each showcase tenant, from a query of its own: a role not yet granted its columns fails this read alone */
export async function readShowcase(
  env: NodeJS.ProcessEnv
): Promise<Reading<ShowcaseRecord[]>> {
  const read = await psql(env, SHOWCASE_SQL_FILE);
  if (!read.ok) return read;
  try {
    return ok(parseShowcaseSql(read.value));
  } catch (error) {
    return failed(error);
  }
}

/** Each cms app's mail as it recorded it and each tenant's sender, from a query of its own: a role not yet granted its columns fails this read alone */
export async function readMail(
  env: NodeJS.ProcessEnv
): Promise<Reading<MailRead>> {
  const read = await psql(env, MAIL_SQL_FILE);
  if (!read.ok) return read;
  try {
    return ok(parseMailSql(read.value));
  } catch (error) {
    return failed(error);
  }
}

/** The fly.toml of each app folder as raw text; an unreadable one is left out */
export function readTomls(root: string): Record<string, string> {
  const tomls: Record<string, string> = {};
  let folders: string[] = [];
  try {
    folders = readdirSync(join(root, 'apps'));
  } catch {
    return tomls;
  }
  for (const folder of folders) {
    try {
      tomls[folder] = readFileSync(
        join(root, 'apps', folder, 'fly.toml'),
        'utf8'
      );
    } catch {
      continue;
    }
  }
  return tomls;
}

/** `GET` of an app's health check path (its `fly.toml`'s): down is a result, not a failed read */
export async function readHealth(
  app: string,
  path: string
): Promise<ProbeInput> {
  const started = Date.now();
  try {
    const response = await fetch(`https://${app}.fly.dev${path}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
    });
    await response.body?.cancel();
    return {
      ok: response.ok,
      status: response.status,
      ms: Date.now() - started
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      ms: Date.now() - started,
      error: oneLine(error)
    };
  }
}

/** Every app name on Fly, previews and other apps included, unfiltered */
export async function readFlyNames(): Promise<Reading<string[]>> {
  try {
    return ok(await listAppNames());
  } catch (error) {
    return failed(error);
  }
}

/** The production `cdwr-*` apps among all the names on Fly */
export const productionApps = (names: string[]): string[] =>
  names.filter(
    (name) => name.startsWith('cdwr-') && belongsTo(name, 'production')
  );

/** The preview `cdwr-*` apps among all the names on Fly */
export const previewApps = (names: string[]): string[] =>
  names.filter(
    (name) => name.startsWith('cdwr-') && pullRequestOf(name) !== undefined
  );

/** Previews read at once: each is one `fly status`, and a repo has a handful */
const PREVIEW_CONCURRENCY = 4;

/**
 * `fn` over `items` with at most `limit` running at once, results in item order.
 * A worker starts its next item only once the `settled` of its last has, so a
 * call still running after its reading was given (a timeout) keeps its slot; the
 * result is returned as soon as every item has its reading.
 */
function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<{ value: R; settled: Promise<unknown> }>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let done = 0;
  return new Promise((resolve) => {
    if (items.length === 0) return resolve(results);
    const worker = async (): Promise<void> => {
      while (next < items.length) {
        const index = next++;
        const { value, settled } = await fn(items[index] as T);
        results[index] = value;
        if (++done === items.length) resolve(results);
        await settled;
      }
    };
    for (let i = 0; i < Math.min(limit, items.length); i++) void worker();
  });
}

/** No new preview read starts after this, so the command's deadline holds; the rest read again next run */
const PREVIEW_BUDGET_MS = 60_000;
/** One preview's `fly status`; the call itself has no timeout */
const PREVIEW_CALL_MS = 20_000;
const PREVIEW_OUT_OF_TIME = 'out of time, read again next run';

/** `work` or a failed reading after `ms`; fly-node cannot stop the call, so the caller waits on `work` itself before starting another */
const withinMs = async <T>(
  work: Promise<Reading<T>>,
  ms: number
): Promise<Reading<T>> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<Reading<T>>((resolve) => {
        timer = setTimeout(() => resolve(failed(`no answer in ${ms} ms`)), ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** The machines of each preview app, a few at a time, none started once the budget is spent */
async function readPreviews(
  names: string[],
  budgetMs: number,
  callMs: number
): Promise<FlyAppRead[]> {
  const started = Date.now();
  return mapLimit(previewApps(names), PREVIEW_CONCURRENCY, async (name) => {
    const preview = pullRequestOf(name);
    const work: Promise<Reading<MachineInput[]>> | null =
      Date.now() - started > budgetMs
        ? null
        : fly()
            .status({ app: name })
            .then((status) =>
              status ? ok(status.machines) : failed(`${name} was not found`)
            )
            .catch(failed);
    const machines = work
      ? await withinMs(work, callMs)
      : failed(PREVIEW_OUT_OF_TIME);
    const value: FlyAppRead = {
      name,
      ...(preview === undefined ? {} : { preview }),
      machines,
      certs: failed('not read')
    };
    return { value, settled: work ?? Promise.resolve() };
  });
}

/**
 * Machines (with the result of Fly's checks on each) and certificates of every
 * production `cdwr-*` app among the names read, and alongside them the machines
 * of every preview app, a few at a time, without certificates and within a
 * budget of their own. No request goes to an app, so a suspended one stays
 * asleep.
 */
export async function readFly(
  allNames: Reading<string[]>,
  { budgetMs = PREVIEW_BUDGET_MS, callMs = PREVIEW_CALL_MS } = {}
): Promise<Reading<FlyAppRead[]>> {
  if (!allNames.ok) return failed(allNames.reason);
  const previews = readPreviews(allNames.value, budgetMs, callMs);
  const apps: FlyAppRead[] = [];
  for (const name of productionApps(allNames.value)) {
    const [machines, certs] = await Promise.all([
      fly()
        .status({ app: name })
        .then((status) =>
          status ? ok(status.machines) : failed(`${name} was not found`)
        )
        .catch(failed),
      fly()
        .certs.list({ app: name })
        .then((list) =>
          ok(
            list.map(({ hostname, clientStatus }) => ({
              hostname,
              clientStatus
            }))
          )
        )
        .catch(failed)
    ]);
    apps.push({ name, machines, certs });
  }
  return ok([...apps, ...(await previews)]);
}

/**
 * The nightly `GET` of each app's health path, in parallel, each stamped with
 * its time. A failed one is asked once more: the first may have only woken a
 * stopped machine that boots slower than the timeout.
 */
export async function probeApps(
  root: string,
  apps: string[]
): Promise<Record<string, ProbeRecord>> {
  if (apps.length === 0) return {};
  const checks = healthChecksOf(readTomls(root));
  return Object.fromEntries(
    await Promise.all(
      apps.map(async (name): Promise<[string, ProbeRecord]> => {
        const path = healthPath(name, checks);
        let at = new Date().toISOString();
        let probe = await readHealth(name, path);
        if (!probe.ok || probe.status !== 200) {
          at = new Date().toISOString();
          probe = await readHealth(name, path);
        }
        return [name, { ...probe, at }];
      })
    )
  );
}

// --- sentry ---

export const SENTRY_ENVS = [
  'PLATFORM_SENTRY_AUTH_TOKEN',
  'PLATFORM_SENTRY_ORG'
] as const;
const SENTRY_BASE = 'https://sentry.io/api/0';

const GroupedSchema = z.object({
  data: z.array(
    z.object({ tenant: z.string().nullish(), 'count()': z.number() })
  )
});

const IssuesSchema = z.array(
  z.object({
    shortId: z.string(),
    level: z.string(),
    count: z.union([z.string(), z.number()]).transform(Number),
    title: z.string()
  })
);

const FreshSchema = z.array(
  z.object({
    shortId: z.string(),
    level: z.string(),
    title: z.string(),
    firstSeen: z.string()
  })
);

/** The most new issues kept per row */
const FRESH_LIMIT = '25';

/** One Sentry read; a refusal is named by its status, never by its body or the token */
export async function sentryGet<T>(
  token: string,
  path: string,
  params: Array<[string, string]>,
  schema: z.ZodType<T>
): Promise<T> {
  const query = new URLSearchParams(params);
  const response = await fetch(`${SENTRY_BASE}${path}?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Sentry answered ${response.status}`);
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new Error('Sentry answered an unexpected shape');
  return parsed.data;
}

/** Errors per tenant tag (untagged events on the shared key) over 24 hours and 7 days, the open (unresolved) ones of the 24 hours, and the top and the newest (first seen on production in the last 24 hours) unresolved issues of every tenant with open errors */
export async function readSentry(
  env: NodeJS.ProcessEnv
): Promise<Reading<SentryRead>> {
  const [token, org] = SENTRY_ENVS.map((n) => env[n]);
  if (!token || !org) return failed('not configured');
  try {
    const events = `/organizations/${encodeURIComponent(org)}/events/`;
    const grouped = (statsPeriod: string, query?: string) =>
      sentryGet(
        token,
        events,
        [
          ['field', 'tenant'],
          ['field', 'count()'],
          ['dataset', 'errors'],
          ['statsPeriod', statsPeriod],
          ['per_page', '100'],
          ...(query ? [['query', query] satisfies [string, string]] : [])
        ],
        GroupedSchema
      );
    const [day, week, open] = await Promise.all([
      grouped('24h'),
      grouped('7d'),
      grouped('24h', 'is:unresolved')
    ]);
    // Untagged rows come as '' or null, and both fold onto the shared key
    const counts = (g: z.infer<typeof GroupedSchema>) =>
      g.data.reduce<Record<string, number>>((acc, r) => {
        const key = r.tenant || SHARED_KEY;
        acc[key] = (acc[key] ?? 0) + r['count()'];
        return acc;
      }, {});
    const dayCounts = counts(day);
    const openCounts = counts(open);

    const issuesPath = `/organizations/${encodeURIComponent(org)}/issues/`;
    const tenantQuery = (slug: string, base: string) =>
      `${base} ${slug === SHARED_KEY ? '!has:tenant' : `tenant:${slug}`}`;
    const withOpenEvents = Object.entries(openCounts).filter(
      ([, count]) => count > 0
    );

    const tops: SentryRead['tops'] = Object.fromEntries(
      await Promise.all(
        withOpenEvents.map(
          async ([slug]): Promise<[string, Reading<SentryTop | null>]> => {
            try {
              const [issue] = await sentryGet(
                token,
                issuesPath,
                [
                  ['query', tenantQuery(slug, 'is:unresolved')],
                  ['statsPeriod', '24h'],
                  ['sort', 'freq'],
                  ['limit', '1']
                ],
                IssuesSchema
              );
              return [
                slug,
                ok(
                  issue
                    ? {
                        shortId: issue.shortId,
                        level: issue.level,
                        count: issue.count,
                        title: issue.title
                      }
                    : null
                )
              ];
            } catch (error) {
              return [slug, failed(error)];
            }
          }
        )
      )
    );
    const fresh: SentryRead['fresh'] = Object.fromEntries(
      await Promise.all(
        withOpenEvents.map(
          async ([slug]): Promise<[string, Reading<SentryFresh[]>]> => {
            try {
              const issues = await sentryGet(
                token,
                issuesPath,
                [
                  [
                    'query',
                    tenantQuery(
                      slug,
                      'is:unresolved firstSeen:-24h environment:production level:[error,fatal]'
                    )
                  ],
                  ['sort', 'new'],
                  ['limit', FRESH_LIMIT]
                ],
                FreshSchema
              );
              return [slug, ok(issues)];
            } catch (error) {
              return [slug, failed(error)];
            }
          }
        )
      )
    );
    return ok({
      org,
      day: dayCounts,
      week: counts(week),
      open: openCounts,
      tops,
      fresh
    });
  } catch (error) {
    return failed(error);
  }
}

const LastingSchema = z.array(
  z.object({
    shortId: z.string(),
    firstSeen: z.string().nullish(),
    lastSeen: z.string().nullish(),
    count: z.union([z.string(), z.number()]).transform(Number)
  })
);

export type SentryLasting = {
  at: string;
  issues: Record<
    string,
    {
      reason: 'regressed' | 'escalating' | 'ongoing';
      firstSeen: string | null;
      lastSeen: string | null;
      count: number;
    }
  >;
};

const LASTING_FILE = 'sentry-lasting.json';

/** The unresolved production error issues seen in the last 24 hours that regressed, escalate, or began over a day ago with at least 50 events; any failed read fails the whole */
export async function readLastingIssues(
  env: NodeJS.ProcessEnv,
  now: Date
): Promise<Reading<SentryLasting>> {
  const [token, org] = SENTRY_ENVS.map((n) => env[n]);
  if (!token || !org) return failed('not configured');
  try {
    const path = `/organizations/${encodeURIComponent(org)}/issues/`;
    const base =
      'is:unresolved environment:production level:[error,fatal] lastSeen:-24h';
    const read = (extra: string) =>
      sentryGet(
        token,
        path,
        [
          ['query', `${base}${extra}`],
          // Sentry's page maximum: the gate orders by firstSeen, so a short page could starve the oldest
          ['limit', '100'],
          ['sort', 'date'],
          ['statsPeriod', '14d']
        ],
        LastingSchema
      );
    const [regressed, escalating, ongoing] = await Promise.all([
      read(' is:regressed'),
      read(' is:escalating'),
      read(' firstSeen:+24h times_seen:>=50')
    ]);
    const issues: SentryLasting['issues'] = {};
    // Later groups win, so the order is the reverse of the precedence
    for (const [reason, list] of [
      ['ongoing', ongoing],
      ['escalating', escalating],
      ['regressed', regressed]
    ] as const) {
      for (const issue of list) {
        issues[issue.shortId] = {
          reason,
          firstSeen: issue.firstSeen ?? null,
          lastSeen: issue.lastSeen ?? null,
          count: issue.count
        };
      }
    }
    return ok({ at: now.toISOString(), issues });
  } catch (error) {
    return failed(error);
  }
}

/** Keeps the lasting issues for the triage gate; a no-op without a queue home */
export function writeSentryLasting(
  env: NodeJS.ProcessEnv,
  value: SentryLasting
): void {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return;
  const file = join(home, LASTING_FILE);
  writeFileSync(`${file}.partial`, `${JSON.stringify(value)}\n`);
  renameSync(`${file}.partial`, file);
}

// --- umami ---

export const UMAMI_ENVS = [
  'PLATFORM_UMAMI_URL',
  'PLATFORM_UMAMI_API_KEY'
] as const;

/** Visitors of today so far and of the 7 days before, for every tenant with a statistics website */
export async function readVisitors(
  env: NodeJS.ProcessEnv,
  tenants: TenantRecord[] | null,
  now: Date
): Promise<Record<string, Reading<VisitorsRead>>> {
  const withSite = (tenants ?? []).flatMap((t) =>
    t.statsWebsiteId ? [{ slug: t.slug, id: t.statsWebsiteId }] : []
  );
  const [url, apiKey] = UMAMI_ENVS.map((n) => env[n]);
  if (!url || !apiKey) {
    return Object.fromEntries(
      withSite.map((t) => [t.slug, failed('not configured')])
    );
  }
  const conn = { url, apiKey };
  const today = stockholmDay(now.getTime());
  const todayStart = dayStart(today);
  const first = daysBefore(today, VISITOR_DAYS)[0] ?? today;
  const entries = await Promise.all(
    withSite.map(
      async ({ slug, id }): Promise<[string, Reading<VisitorsRead>]> => {
        try {
          const [stats, days] = await Promise.all([
            websiteStats(conn, id, {
              startAt: todayStart,
              endAt: now.getTime()
            }),
            websiteDays(conn, id, {
              startAt: dayStart(first),
              endAt: todayStart - 1,
              timezone: STATS_TIMEZONE
            })
          ]);
          return [slug, ok({ today: stats.visitors, days })];
        } catch (error) {
          // A zod error would quote the answer
          return [
            slug,
            failed(
              error instanceof z.ZodError
                ? 'Umami answered an unexpected shape'
                : error
            )
          ];
        }
      }
    )
  );
  return Object.fromEntries(entries);
}

// --- github ---

const REPO = 'codeware-sthlm/cdwr';
const RunsSchema = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number(),
      head_sha: z.string(),
      html_url: z.string(),
      updated_at: z.string()
    })
  )
});
const JobsSchema = z.object({
  jobs: z.array(
    z.object({ name: z.string(), conclusion: z.string().nullable() })
  )
});

/** A read-only token run.sh mints for the step; without it the reads draw on the IP's anonymous 60 an hour */
export const GITHUB_TOKEN_ENV = 'PLATFORM_GITHUB_TOKEN';

export async function githubGet<T>(
  path: string,
  schema: z.ZodType<T>,
  token: string | undefined
): Promise<T> {
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`GitHub answered ${response.status}`);
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new Error('GitHub answered an unexpected shape');
  return parsed.data;
}

/**
 * The last completed deploy run of main (public repository, signed when run.sh gave a token) and
 * what its deploy job concluded. A manual run on main counts as well as a push: it is how a
 * production redeploy starts.
 */
export async function readDeploy(
  env: NodeJS.ProcessEnv
): Promise<Reading<DeployRead>> {
  const token = env[GITHUB_TOKEN_ENV] || undefined;
  try {
    const { workflow_runs } = await githubGet(
      '/actions/workflows/fly-deployment.yml/runs?branch=main&status=completed&per_page=1',
      RunsSchema,
      token
    );
    const latest = workflow_runs[0];
    if (!latest) return failed('no completed deploy run of main');
    const { jobs } = await githubGet(
      `/actions/runs/${latest.id}/jobs?per_page=100`,
      JobsSchema,
      token
    );
    return ok({
      runId: latest.id,
      sha: latest.head_sha,
      conclusion: deployConclusion(jobs),
      url: latest.html_url,
      at: latest.updated_at
    });
  } catch (error) {
    return failed(error);
  }
}

// --- the per-app results of the deploy runs ---

const DEPLOY_RUNS_KEPT = 5;
/** No new run is read after this, like the releases' budget; the rest wait for the next tick */
const DEPLOY_RESULTS_BUDGET_MS = 60_000;
const DEPLOY_ARTIFACT_FILE = 'fly-projects.json';

const DeployRunsSchema = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number(),
      run_attempt: z.number().default(1),
      head_sha: z.string(),
      event: z.string()
    })
  )
});
const ArtifactsSchema = z.object({
  artifacts: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      expired: z.boolean(),
      created_at: z.string()
    })
  )
});

/**
 * The artifact's zip bytes. GitHub answers the signed request with a redirect to
 * blob storage, which must not get the token, so the redirect is followed by hand.
 */
async function downloadArtifact(id: number, token: string): Promise<Buffer> {
  const first = await fetch(
    `https://api.github.com/repos/${REPO}/actions/artifacts/${id}/zip`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${token}`
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    }
  );
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    await first.body?.cancel();
    const location = first.headers.get('location');
    if (!location) throw new Error('GitHub redirected with no location');
    response = await fetch(location, {
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`the artifact download answered ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Whether a failed deploy's app still serves the old release; null when it could not be told */
async function stillServing(
  app: string,
  runSha: string,
  checks: Map<string, string>
): Promise<boolean | null> {
  try {
    const status = await fly().status({ app });
    if (!status) return null;
    const machines = status.machines.map((m) => {
      const { state, sha } = machineState(m);
      return { state, sha };
    });
    const probe = await readHealth(app, healthPath(app, checks));
    return stillServingVerdict({ runSha, machines, probe });
  } catch {
    return null;
  }
}

/**
 * The per-app results of the newest completed production deploy runs of main
 * (push or manual) that `stored` does not hold yet, read from each run's
 * `fly-deployed-projects-<id>` artifact; a run that deployed preview apps (a
 * manual dispatch to preview) records nothing. A failed entry with an app is checked
 * for still serving the old release (a request to the app, so none in a dry
 * run: `probe` false). A run whose artifact or download fails is left out whole,
 * so the next tick asks again; the read fails only when every run did.
 */
export async function readDeployResults(
  env: NodeJS.ProcessEnv,
  root: string,
  stored: (runId: number, attempt: number) => boolean,
  { budgetMs = DEPLOY_RESULTS_BUDGET_MS, probe = true } = {}
): Promise<Reading<DeployAppResultRow[]>> {
  const token = env[GITHUB_TOKEN_ENV] || undefined;
  if (!token) return failed('no GitHub token for the deploy artifacts');
  let runs: z.infer<typeof DeployRunsSchema>['workflow_runs'];
  try {
    const list = await githubGet(
      '/actions/workflows/fly-deployment.yml/runs?branch=main&status=completed&per_page=30',
      DeployRunsSchema,
      token
    );
    // Stored runs first, so they never use up the newest five
    runs = list.workflow_runs
      .filter((r) => r.event === 'push' || r.event === 'workflow_dispatch')
      .filter((r) => !stored(r.id, r.run_attempt))
      .slice(0, DEPLOY_RUNS_KEPT);
  } catch (error) {
    return failed(error);
  }

  const checks = healthChecksOf(readTomls(root));
  const started = Date.now();
  const rows: DeployAppResultRow[] = [];
  let read = 0;
  let lastError: unknown = null;
  for (const run of runs) {
    if (Date.now() - started > budgetMs) break;
    try {
      const name = `fly-deployed-projects-${run.id}`;
      const { artifacts } = await githubGet(
        `/actions/runs/${run.id}/artifacts?name=${name}&per_page=10`,
        ArtifactsSchema,
        token
      );
      const artifact = artifacts
        .filter((a) => a.name === name && !a.expired)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      // A preview-only or a build-failed run uploads none: nothing to record
      if (!artifact) {
        read++;
        continue;
      }
      const file = readZipEntry(
        await downloadArtifact(artifact.id, token),
        DEPLOY_ARTIFACT_FILE
      );
      if (!file) throw new Error(`the artifact has no ${DEPLOY_ARTIFACT_FILE}`);
      const entries = parseDeployEntries(JSON.parse(file.toString('utf8')));
      // A manual dispatch on main may target preview: no production result
      if (isPreviewRun(entries)) {
        read++;
        continue;
      }
      const serving: Record<string, boolean | null> = Object.fromEntries(
        await Promise.all(
          failedApps(entries).map(
            async (app): Promise<[string, boolean | null]> => [
              app,
              probe ? await stillServing(app, run.head_sha, checks) : null
            ]
          )
        )
      );
      rows.push(
        ...deployResultRows(
          { runId: run.id, runAttempt: run.run_attempt },
          entries,
          new Date().toISOString(),
          serving
        )
      );
      read++;
    } catch (error) {
      lastError = error;
    }
  }
  if (read === 0 && lastError !== null) return failed(lastError);
  return ok(rows);
}

// --- behind the release ---

const FETCH_TIMEOUT_MS = 30_000;
const GIT_TIMEOUT_MS = 10_000;
/** After the fetch; a read started just before it can add three git timeouts */
const RELEASES_BUDGET_MS = 60_000;
const OUT_OF_TIME = 'out of time, read again next run';

/** A git read in the checkout; the command line and stderr are not for the table */
const git = (root: string, args: string[]) =>
  run('git', ['-C', root, ...args], { timeout: GIT_TIMEOUT_MS });

const codeOf = (error: unknown) =>
  error instanceof CommandError ? error.code : 'unknown';

/** The newest production release tag of a project on main */
async function latestTag(
  root: string,
  project: string
): Promise<string | null> {
  const { stdout } = await git(root, [
    'tag',
    '--list',
    `${project}-*`,
    '--merged',
    'origin/main',
    '--sort=-v:refname'
  ]).catch((error: unknown) => {
    throw new Error(`git tag failed (${codeOf(error)})`);
  });
  for (const line of stdout.split('\n')) {
    const tag = releaseTag(project, line.trim());
    if (tag) return tag;
  }
  return null;
}

/** What a machine's commit holds of a project's releases, against the latest tag */
async function machineRelease(
  root: string,
  project: string,
  sha: string,
  latest: string | null
): Promise<Reading<MachineRelease>> {
  try {
    await git(root, ['cat-file', '-e', `${sha}^{commit}`]).catch(() => {
      throw new Error('the commit is not in the local git');
    });
    // No production tag in its history is a version of null, not a failure
    const version = await git(root, [
      'describe',
      '--tags',
      '--abbrev=0',
      '--match',
      `${project}-*`,
      '--exclude',
      '*-preview.*',
      sha
    ]).then(
      ({ stdout }) => releaseTag(project, stdout.trim()),
      () => null
    );
    if (latest === null) return ok({ version, current: true });
    // Exit 1 is "not an ancestor"; anything else is a failed read
    const current = await git(root, [
      'merge-base',
      '--is-ancestor',
      `refs/tags/${latest}`,
      sha
    ]).then(
      () => true,
      (error: unknown) => {
        if (codeOf(error) === 1) return false;
        throw new Error(`git merge-base failed (${codeOf(error)})`);
      }
    );
    return ok({ version, current });
  } catch (error) {
    return failed(error);
  }
}

/**
 * Per project, its newest production release tag on main, and for each commit
 * its machines run the newest tag that commit holds and whether it holds the
 * latest. Tags are fetched first, since a paused tick skips the checkout's own
 * fetch; when that fails the local tags are used and the reason is returned.
 * No new read starts after `budgetMs`, so the command's deadline holds; what
 * is left is a failed read, asked again next run.
 */
export async function readReleases(
  root: string,
  shas: Record<string, string[]>,
  budgetMs = RELEASES_BUDGET_MS
): Promise<ReleasesRead> {
  const projects: ReleasesRead['projects'] = {};
  if (Object.keys(shas).length === 0) return { fetchError: null, projects };
  const fetchError = await run(
    'git',
    // Origin owns the release tags, so a differing local tag is overwritten
    ['-C', root, 'fetch', '--tags', '--force', '-q', 'origin'],
    { timeout: FETCH_TIMEOUT_MS }
  ).then(
    () => null,
    (error: unknown) => `git fetch failed (${codeOf(error)}), local tags used`
  );
  const started = Date.now();
  const late = () => Date.now() - started > budgetMs;
  for (const [project, list] of Object.entries(shas)) {
    if (late()) {
      projects[project] = failed(OUT_OF_TIME);
      continue;
    }
    try {
      const latest = await latestTag(root, project);
      const machines: ReleaseRead['machines'] = {};
      for (const sha of list) {
        machines[sha] = late()
          ? failed(OUT_OF_TIME)
          : await machineRelease(root, project, sha, latest);
      }
      projects[project] = ok({ latest, machines });
    } catch (error) {
      projects[project] = failed(error);
    }
  }
  return { fetchError, projects };
}

// --- backup ---

const BackupStatusSchema = z.object({
  at: z.string(),
  ok: z.boolean(),
  error: z.string().nullable()
});

/**
 * What `cdwr agent backup` left under AGENT_QUEUE_HOME: the dumps, the size of
 * the newest, and its status file. Null when the home is unset or holds
 * neither; an unreadable status file is a failed reading of its own.
 */
export function readBackup(env: NodeJS.ProcessEnv): BackupRead | null {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return null;
  const dumps = listBackups(home);
  const statusFile = join(home, 'backup-status.json');

  let lastRun: BackupRead['lastRun'] = ok(null);
  if (existsSync(statusFile)) {
    try {
      const parsed = BackupStatusSchema.safeParse(
        JSON.parse(readFileSync(statusFile, 'utf8'))
      );
      lastRun = parsed.success
        ? ok(parsed.data)
        : failed('backup-status.json has an unexpected shape');
    } catch {
      // The parse error would quote the file
      lastRun = failed('backup-status.json could not be read');
    }
  } else if (dumps.length === 0) {
    return null;
  }

  const [first] = dumps;
  let bytes: number | null = null;
  if (first) {
    try {
      const dir = join(backupsRoot(home), first.name);
      bytes =
        statSync(join(dir, 'schema.sql')).size +
        statSync(join(dir, 'data.sql')).size;
    } catch {
      bytes = null;
    }
  }
  return {
    newest: first ? { name: first.name, takenAt: first.takenAt, bytes } : null,
    count: dumps.length,
    lastRun
  };
}

// --- sweep ---

/**
 * What the last `cdwr agent sweep` left under AGENT_QUEUE_HOME. Null when the
 * home is unset or the sweep never ran; a file that doesn't parse is a failed
 * reading, never "no findings".
 */
export function readSweep(env: NodeJS.ProcessEnv): Reading<SweepRead> | null {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return null;
  const file = join(home, SWEEP_FILE);
  if (!existsSync(file)) return null;
  try {
    const parsed = SweepFileSchema.safeParse(
      JSON.parse(readFileSync(file, 'utf8'))
    );
    return parsed.success
      ? ok(parsed.data)
      : failed(`${SWEEP_FILE} has an unexpected shape`);
  } catch {
    // The parse error would quote the file
    return failed(`${SWEEP_FILE} could not be read`);
  }
}

// --- the day's connection peak ---

const DB_PEAK_FILE = 'db-peak.json';

/**
 * The peak the last tick left under AGENT_QUEUE_HOME. Null when the home is
 * unset, or the file is missing or unreadable: the tick then starts afresh.
 */
export function readDbPeak(env: NodeJS.ProcessEnv): DbPeak | null {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return null;
  try {
    const parsed = DbPeakSchema.safeParse(
      JSON.parse(readFileSync(join(home, DB_PEAK_FILE), 'utf8'))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Keeps this tick's peak for the next one; a no-op without a queue home */
export function writeDbPeak(env: NodeJS.ProcessEnv, peak: DbPeak): void {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return;
  // A rename, so a tick killed mid-write leaves the old file whole
  const file = join(home, DB_PEAK_FILE);
  writeFileSync(`${file}.partial`, `${JSON.stringify(peak)}\n`);
  renameSync(`${file}.partial`, file);
}

// --- the nightly request and the machines seen replacing ---

const HEALTH_FILE = 'platform-health.json';

/**
 * What the last tick left of the apps' health under AGENT_QUEUE_HOME. Null
 * when the home is unset: then no request goes out. A missing or unreadable
 * file starts afresh.
 */
export function readPlatformHealth(
  env: NodeJS.ProcessEnv
): PlatformHealth | null {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return null;
  try {
    const parsed = PlatformHealthSchema.safeParse(
      JSON.parse(readFileSync(join(home, HEALTH_FILE), 'utf8'))
    );
    return parsed.success ? parsed.data : emptyHealth();
  } catch {
    return emptyHealth();
  }
}

/** Keeps the apps' health for the next tick; a no-op without a queue home */
export function writePlatformHealth(
  env: NodeJS.ProcessEnv,
  state: PlatformHealth
): void {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return;
  const file = join(home, HEALTH_FILE);
  writeFileSync(`${file}.partial`, `${JSON.stringify(state)}\n`);
  renameSync(`${file}.partial`, file);
}

// --- the urgent problems already told ---

const ALERTS_FILE = 'platform-alerts.json';

/**
 * The problem keys the last tick told about, under AGENT_QUEUE_HOME. Null when the home is
 * unset, or the file is missing or unreadable: the tick then seeds it, silently.
 */
export function readPlatformAlerts(
  env: NodeJS.ProcessEnv
): PlatformAlerts | null {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return null;
  try {
    const parsed = PlatformAlertsSchema.safeParse(
      JSON.parse(readFileSync(join(home, ALERTS_FILE), 'utf8'))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Keeps the keys told for the next tick; a no-op without a queue home */
export function writePlatformAlerts(
  env: NodeJS.ProcessEnv,
  alerts: PlatformAlerts
): void {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return;
  const file = join(home, ALERTS_FILE);
  writeFileSync(`${file}.partial`, `${JSON.stringify(alerts)}\n`);
  renameSync(`${file}.partial`, file);
}

const NOTIFY_TIMEOUT_MS = 30_000;

/** What notify.sh reads: nothing of the collector's credentials */
const NOTIFY_ENV = [
  'PATH',
  'HOME',
  'AGENT_QUEUE_HOME',
  'AGENT_QUEUE_NOTIFY_SPOOL',
  'AGENT_QUEUE_CURL_CMD',
  'SLACK_WEBHOOK_URL',
  'CLAUDE_SLACK_WEBHOOK'
] as const;

/** The environment notify.sh runs with, picked from `env` */
export const notifyEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    NOTIFY_ENV.flatMap((name) =>
      env[name] === undefined ? [] : [[name, env[name]]]
    )
  );

/**
 * One urgent notice through the queue home's notify.sh (no shell); false when it did not exit 0.
 * `push` marks it for the phone (`--push`)
 */
export async function sendNotice(
  env: NodeJS.ProcessEnv,
  text: string,
  push?: 'sentry'
): Promise<boolean> {
  const home = env['AGENT_QUEUE_HOME'];
  if (!home) return false;
  try {
    await run(
      join(home, 'notify.sh'),
      [
        '--level',
        'urgent',
        '--source',
        'platform',
        ...(push ? ['--push', push] : []),
        text
      ],
      // Strict through the environment, which a notify.sh older than the flag ignores
      {
        env: { ...notifyEnv(env), AGENT_QUEUE_NOTIFY_STRICT: '1' },
        timeout: NOTIFY_TIMEOUT_MS
      }
    );
    return true;
  } catch {
    return false;
  }
}

/** The deploy switches of production, through the Infisical tenancy lib; never a secret value */
export async function readSwitches(
  env: NodeJS.ProcessEnv
): Promise<Reading<SwitchRecord[]>> {
  const [clientId, clientSecret, projectId] = INFISICAL_ENVS.map((n) => env[n]);
  if (!clientId || !clientSecret || !projectId) {
    return failed(`${INFISICAL_ENVS.join(', ')} are not all set`);
  }
  try {
    // The tenancy config is passed whole instead of putting these into process.env
    const config = tenancyConfig(
      {
        INFISICAL_CLIENT_ID: clientId,
        INFISICAL_CLIENT_SECRET: clientSecret,
        INFISICAL_PROJECT_ID: projectId
      },
      'production'
    );
    const plan = await deployments(config, [...APPS]);
    return ok(switchRecords('production', plan.deployments, plan.skipped));
  } catch (error) {
    return failed(error);
  }
}
