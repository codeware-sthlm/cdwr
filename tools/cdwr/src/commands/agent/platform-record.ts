import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { keyHeaders } from '../../services/supabase-rest';

import {
  type AlertNotice,
  type PlatformAlerts,
  alertsToRaise,
  parseRows,
  urgentProblems
} from './platform.alerts';
import {
  type RowNow,
  readStored,
  rowsNow,
  trackChanges
} from './platform.changed';
import {
  DATABASE_URL_ENV,
  probeApps,
  productionApps,
  readBackup,
  readDatabase,
  readDbPeak,
  readDeploy,
  readDeployResults,
  readFly,
  readFlyNames,
  readLastingIssues,
  readMail,
  readPlatformAlerts,
  readPlatformHealth,
  readReleases,
  readSentry,
  readShowcase,
  readSweep,
  readSwitches,
  readVisitors,
  sendNotice,
  writeDbPeak,
  writePlatformAlerts,
  writePlatformHealth,
  writeSentryLasting
} from './platform.collect';
import {
  type DbPeak,
  type DeployAppResultRow,
  type FlyAppReading,
  type Reading,
  type TenantStateRow,
  buildRows,
  emptyHealth,
  failed,
  mergePeak,
  ok,
  oneLine,
  probeTargets,
  releaseShas,
  runResults,
  splitDatabase,
  vanishedFilter,
  withHealth
} from './platform.logic';

const URL_ENV = 'AGENT_SUPABASE_URL';
const KEY_ENV = 'AGENT_SUPABASE_SERVICE_KEY';
const TABLE = 'tenant_state';
const RESULTS_TABLE = 'deploy_app_results';
const DEADLINE_MS = 240_000;

const StoredResultsSchema = z.array(
  z.object({ run_id: z.number(), run_attempt: z.number() })
);

/**
 * The runs `deploy_app_results` already holds, as `<run id>:<attempt>`: its newest rows,
 * which cover the few runs asked about. A failed read, a table not there included, is a reason.
 */
async function readStoredResults(
  base: string,
  key: string
): Promise<Reading<Set<string>>> {
  try {
    const response = await fetch(
      `${base}/rest/v1/${RESULTS_TABLE}?select=run_id,run_attempt&order=run_id.desc&limit=2000`,
      {
        method: 'GET',
        headers: keyHeaders(key),
        signal: AbortSignal.timeout(15_000)
      }
    );
    if (!response.ok) {
      await response.body?.cancel();
      return failed(`Supabase answered ${response.status}`);
    }
    const parsed = StoredResultsSchema.safeParse(await response.json());
    if (!parsed.success) return failed('Supabase answered an unexpected shape');
    return ok(new Set(parsed.data.map((r) => `${r.run_id}:${r.run_attempt}`)));
  } catch (error) {
    return failed(error);
  }
}

const RunResultsSchema = z.array(
  z.object({
    run_id: z.number(),
    run_attempt: z.number(),
    name: z.string(),
    app: z.string().nullable(),
    tenant: z.string().nullable(),
    project: z.string(),
    outcome: z.enum(['deployed', 'failed', 'skipped']),
    failure_class: z.enum(['transient', 'needs-fix']).nullable(),
    error_line: z.string().nullable(),
    still_serving: z.boolean().nullable(),
    checked_at: z.string()
  })
);

/**
 * The per-app results of the deploy run the shared row reports, newest attempt: from this
 * tick's read when it has the run, else from `deploy_app_results`. Any failure is none,
 * which the problems read as a run without per-app rows (on `_shared`, as before).
 */
async function readRunResults(
  base: string,
  key: string,
  runId: number,
  fresh: DeployAppResultRow[]
): Promise<DeployAppResultRow[]> {
  const own = runResults(fresh, runId);
  if (own.length > 0) return own;
  try {
    const response = await fetch(
      `${base}/rest/v1/${RESULTS_TABLE}?run_id=eq.${runId}&select=*`,
      {
        method: 'GET',
        headers: keyHeaders(key),
        signal: AbortSignal.timeout(15_000)
      }
    );
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const parsed = RunResultsSchema.safeParse(await response.json());
    return parsed.success ? runResults(parsed.data, runId) : [];
  } catch {
    return [];
  }
}

interface Data {
  rows: TenantStateRow[];
  /** Keys that stay; null when the tenants weren't read, which deletes nothing */
  prune: string[] | null;
  url: string;
  key: string;
  /** Kept for the next tick once the rows are sent; null when the database wasn't read */
  peak: DbPeak | null;
  /** What each row is now, for the times of its status change and problems */
  current: RowNow[];
  /** The run's time, which a change that begins now is stamped with */
  at: string;
  /** The urgent notices to send and the keys to remember afterwards; null without a queue home */
  alerts: {
    notices: AlertNotice[];
    next: PlatformAlerts;
  } | null;
  /** Whether `platform-showcase.sql` was read; without it the `showcase` column is not sent */
  showcaseRead: boolean;
  /** Whether `platform-mail.sql` was read; without it the `mail` column is not sent */
  mailRead: boolean;
  /** The per-app results of deploy runs not yet stored; sent after the tenant rows */
  deployResults: DeployAppResultRow[];
}

const none = (): Data => ({
  rows: [],
  prune: null,
  url: '',
  key: '',
  peak: null,
  current: [],
  at: '',
  alerts: null,
  showcaseRead: false,
  mailRead: false,
  deployResults: []
});

export default defineCommand({
  summary: 'Send the platform state to the telemetry database',
  description: `Reads the tenants and database figures (psql, read-only), the Fly apps with their machines and certificates (a preview app, \`-pr-<n>\`, with its machines only, marked \`preview\` and never counted as a production problem), each app's health from Fly's own checks on its machines (no request to the app, so a suspended one stays asleep: an app whose machines are all suspended or stopped is up and asleep, and it is down when a machine failed, or when the same machine is started and fails a check, or reads replacing, on two runs in a row, a first such run being no reason), and the deploy switches (Infisical), and upserts one row per tenant plus a shared row into the tenant_state table of the agent-queue Supabase project, through PostgREST with the service key. A source that fails is named in that row's errors and never recorded as empty; rows of tenants that no longer exist are deleted only when the tenants were read. Needs ${URL_ENV}, ${KEY_ENV} and ${DATABASE_URL_ENV}; without them it does nothing. The Fly CLI reads FLY_API_TOKEN, the switches PLATFORM_INFISICAL_CLIENT_ID, PLATFORM_INFISICAL_CLIENT_SECRET and PLATFORM_INFISICAL_PROJECT_ID. A tenant going down, and a new Sentry issue on production, each send one urgent notice (notify.sh in the queue home, source platform) the first time the problem is seen (a down app on the second tick in a row) and again only after it has cleared; the keys already told are kept in platform-alerts.json there, and the first run seeds it without sending. Without AGENT_QUEUE_HOME no notice is sent. It also lists the lasting production issues (unresolved error or fatal seen in the last 24 hours that regressed, escalate, or were first seen over a day ago with at least 50 events) in sentry-lasting.json there, for the triage gate; a failed read leaves the file as it was. It also reads the errors per tenant from Sentry (PLATFORM_SENTRY_AUTH_TOKEN, PLATFORM_SENTRY_ORG), the visitors per tenant from Umami (PLATFORM_UMAMI_URL, PLATFORM_UMAMI_API_KEY), the last deploy of main from GitHub (public, signed with PLATFORM_GITHUB_TOKEN when run.sh minted one), and the release each app's machines run: the newest \`<project>-<version>\` tag their commit holds in this checkout (tags fetched first). An app is behind when some machine's commit doesn't hold the project's newest release tag on main, the rule that decides a deploy. The backups \`cdwr agent backup\` left there (the newest, how many, its size and how the last run went) go on the shared row, and so do the findings of the last \`cdwr agent sweep\` (sweep.json there, with the rules it could not check), the client connections against the usable limit, the day's peak and the sessions opened since the last run, kept in db-peak.json there. Once a night, on the first run from 03:40 Stockholm time, it sends a GET to the health path (its fly.toml check) of every app, and on each run after that to an app whose last one failed; a failed request makes the app down, and a request more than 26 hours old is stale. Those requests and the machines seen replacing or failing a check are kept in platform-health.json there; without AGENT_QUEUE_HOME no request goes out. Each row's changed_at says when its status last changed and when each open problem was first seen, carried over from the row as the database holds it (a failed read starts at the run's time, with a warning; a row whose source failed keeps its times; a database without the column gets rows without it, with a warning). A showcase tenant's row says how its nightly reset went (its showcase column, read from the cms database by a query of its own, platform-showcase.sql, so a role not yet granted those columns fails only that read: the shared row's errors then name showcase and the column is not sent, so the rows keep what the last read stored; a database without the column gets rows without it, with a warning). Each row's mail column holds its cms app's mail as the app recorded it (enabled, relay, last delivery and failure, the day's counts) and the tenant's sender, and the shared row the host cms and the day's sends over every app against Brevo's limit, read the same way by platform-mail.sql. The newest completed production deploy runs of main it has not stored yet go into the deploy_app_results table, one row per project and tenant of the run (deployed, failed with its error line and whether a rerun or a fix is needed, or skipped), read from the run's fly-deployed-projects artifact (needs PLATFORM_GITHUB_TOKEN); a failed app also gets whether it still serves its old release, from its machines and one request to its health path; a dry run reads none of this. A table or run that cannot be read or written is a warning, and the run is read again next time. Only states, names and counts leave the machine, never a secret value.`,
  danger: 'mutate',
  // The scheduler runs it every run
  history: false,
  inputs: {},

  async plan(ctx) {
    const url = ctx.env[URL_ENV];
    const key = ctx.env[KEY_ENV];
    const missing = [URL_ENV, KEY_ENV, DATABASE_URL_ENV].filter(
      (name) => !ctx.env[name]
    );
    if (!url || !key || missing.length > 0) {
      return {
        steps: [],
        nothing: `${missing.join(', ')} not set; nothing recorded`,
        data: none()
      };
    }
    // One deadline: a hung CLI would otherwise hold the scheduler's tick
    const guard = setTimeout(() => process.exit(1), DEADLINE_MS);
    guard.unref();

    const database = await readDatabase(ctx.env);
    const now = new Date();
    const split = splitDatabase(database);
    // A role that sees only its own sessions would record a peak of 1 for the
    // day; the sessions opened are counted from pg_stat_database all the same
    const dbPeak = split.db.ok
      ? mergePeak(readDbPeak(ctx.env), {
          at: now.toISOString(),
          connections: split.db.value.seesAllSessions
            ? split.db.value.connections
            : null,
          sessionsOpened: split.db.value.sessionsOpened
        })
      : null;
    // Read once: the app read takes the names, and the sweep's findings are checked against them
    const names = readFlyNames();
    // Health comes from Fly's checks; a `GET` goes out only in the nightly round, or to an app whose last one failed
    const healthState = readPlatformHealth(ctx.env);
    // A dry run sends nothing, so it wakes no app either
    const targets = names.then((n) =>
      healthState && n.ok && !ctx.flags.dryRun
        ? probeTargets(productionApps(n.value), healthState, now.getTime())
        : { all: false, apps: [] }
    );
    const endpoint = url.replace(/\/$/, '');
    // A dry run reads nothing from Supabase, so it has no stored runs to compare with and reads none.
    // Nothing is downloaded against a table that is not there: a failed read of it skips the reading
    const deployResults = async (): Promise<DeployAppResultRow[]> => {
      if (ctx.flags.dryRun) return [];
      const known = await readStoredResults(endpoint, key);
      if (!known.ok) {
        ctx.ui.warn(
          `${RESULTS_TABLE} not read, deploy results skipped: ${known.reason}`
        );
        return [];
      }
      const read = await readDeployResults(
        ctx.env,
        ctx.root,
        (runId, attempt) => known.value.has(`${runId}:${attempt}`)
      );
      if (!read.ok) {
        ctx.ui.warn(`deploy results not read: ${read.reason}`);
        return [];
      }
      return read.value;
    };
    const [
      flyNames,
      showcase,
      mail,
      flyRead,
      probes,
      switches,
      sentry,
      visitors,
      deploy,
      lasting,
      deployRows
    ] = await Promise.all([
      names,
      readShowcase(ctx.env),
      readMail(ctx.env),
      names.then(readFly),
      targets.then((t) => probeApps(ctx.root, t.apps)),
      readSwitches(ctx.env),
      readSentry(ctx.env),
      readVisitors(ctx.env, split.tenants.ok ? split.tenants.value : null, now),
      readDeploy(ctx.env),
      ctx.env['AGENT_QUEUE_HOME'] ? readLastingIssues(ctx.env, now) : null,
      deployResults()
    ]);
    const read = flyRead.ok
      ? withHealth(
          flyRead.value,
          healthState ?? emptyHealth(),
          probes,
          (await targets).all,
          now.getTime()
        )
      : null;
    const fly: Reading<FlyAppReading[]> = flyRead.ok
      ? ok(read?.apps ?? [])
      : flyRead;
    // Kept only when the apps were read (a failed read is not "no apps"), and at once, not after the
    // upsert: a database outage must not send the nightly round again on every tick. A dry run keeps nothing
    if (healthState && read && !ctx.flags.dryRun) {
      writePlatformHealth(ctx.env, read.next);
    }
    // A failed read writes nothing: the old file stays, and the gate ignores it once over 2 hours old
    if (lasting?.ok && !ctx.flags.dryRun) {
      writeSentryLasting(ctx.env, lasting.value);
    } else if (lasting && !lasting.ok && lasting.reason !== 'not configured') {
      ctx.ui.warn(`sentry-lasting.json not written: ${lasting.reason}`);
    }
    // Only a failed run's are placed on rows; a dry run reads nothing from Supabase
    const deployApps =
      deploy.ok && deploy.value.conclusion === 'failure' && !ctx.flags.dryRun
        ? await readRunResults(endpoint, key, deploy.value.runId, deployRows)
        : [];
    // Behind the release needs the machines' commits
    const releases = await readReleases(
      ctx.root,
      fly.ok ? releaseShas(fly.value) : {}
    );
    const built = buildRows({
      at: now.toISOString(),
      ...split,
      showcase,
      mail,
      fly,
      flyNames,
      switches,
      sentry,
      visitors,
      deploy,
      releases,
      backup: readBackup(ctx.env),
      sweep: readSweep(ctx.env),
      dbPeak,
      deployApps
    });
    clearTimeout(guard);

    const parsed = parseRows(built.rows);
    const { prune, rows } = built;
    const current = rowsNow(parsed, now.getTime());

    if (ctx.flags.dryRun) {
      ctx.ui.table(
        ['key', 'apps', 'domains', 'switches', 'errors'],
        rows.map((r) => [
          r.key,
          String(Array.isArray(r.apps) ? r.apps.length : 0),
          String(Array.isArray(r.domains) ? r.domains.length : 0),
          String(Array.isArray(r.switches) ? r.switches.length : 0),
          Object.keys(r.errors ?? {}).join(', ') || '—'
        ])
      );
    }
    // Without a queue home there is no state to keep, so no notices
    const alerts = ctx.env['AGENT_QUEUE_HOME']
      ? alertsToRaise(
          readPlatformAlerts(ctx.env),
          urgentProblems(parsed, now.getTime()),
          parsed,
          now.toISOString(),
          prune !== null
        )
      : null;
    const steps = [
      {
        label: `Upsert ${rows.length} ${TABLE} rows`,
        detail: `${endpoint}/rest/v1/${TABLE}`
      }
    ];
    if (deployRows.length > 0) {
      steps.push({
        label: `Upsert ${deployRows.length} ${RESULTS_TABLE} rows`,
        detail: `${endpoint}/rest/v1/${RESULTS_TABLE}`
      });
    }
    if (prune) {
      steps.push({
        label: `Delete ${TABLE} rows of tenants that are gone`,
        detail: `${endpoint}/rest/v1/${TABLE}`
      });
    }
    for (const notice of alerts?.notices ?? []) {
      steps.push({ label: 'Send urgent notice', detail: notice.text });
    }
    return {
      steps,
      data: {
        rows,
        prune,
        url,
        key,
        peak: dbPeak?.peak ?? null,
        current,
        at: now.toISOString(),
        alerts,
        showcaseRead: showcase.ok,
        mailRead: mail.ok,
        deployResults: deployRows
      }
    };
  },

  async apply(
    ctx,
    {
      rows,
      prune,
      url,
      key,
      peak,
      current,
      at,
      alerts,
      showcaseRead,
      mailRead,
      deployResults
    }
  ) {
    const deadline = AbortSignal.timeout(60_000);
    const base = url.replace(/\/$/, '');
    const headers = keyHeaders(key);

    // The times come from the rows as stored; a failed read stamps the run's time and never fails it
    const stored = await readStored(base, key, deadline);
    if (!stored.ok) {
      ctx.ui.warn(`changed_at not carried over: ${stored.reason}`);
    }
    const changedAt = trackChanges(stored.ok ? stored.value : {}, current, at);
    const send = (body: unknown) =>
      fetch(`${base}/rest/v1/${TABLE}?on_conflict=key`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(body),
        signal: deadline
      });
    // A database the migrations have not reached lacks a column, and PostgREST names one at a time:
    // drop the named column and send again, until the rows go or another refusal comes
    // A failed showcase read sends no showcase at all, so the rows keep what
    // the last read stored rather than lose a failed reset's outcome
    // The same for a failed mail read
    const optional = {
      changed_at: true,
      showcase: showcaseRead,
      mail: mailRead
    };
    let upsert: Response;
    let refusal: string;
    for (;;) {
      upsert = await send(
        rows.map(({ showcase, mail, ...row }) => ({
          ...row,
          ...(optional.showcase ? { showcase } : {}),
          ...(optional.mail ? { mail } : {}),
          ...(optional.changed_at ? { changed_at: changedAt[row.key] } : {})
        }))
      );
      refusal = upsert.ok ? '' : await upsert.text();
      const missing =
        upsert.status === 400
          ? (['changed_at', 'showcase', 'mail'] as const).find(
              // Quoted, as PostgREST names it, so `email` in a refusal is no `mail`
              (column) => optional[column] && refusal.includes(`'${column}'`)
            )
          : undefined;
      if (!missing) break;
      ctx.ui.warn(`tenant_state has no ${missing} column; sent without it`);
      optional[missing] = false;
    }
    if (!upsert.ok) {
      throw new Error(
        `Supabase answered ${upsert.status} for the ${TABLE} rows: ${refusal.slice(0, 200)}`
      );
    }
    // Only once the rows are sent, so a dry run or a failed upsert keeps the last peak
    if (peak) writeDbPeak(ctx.env, peak);
    // Only after the upsert, and only with the tenants read: a failed read is not "no tenants".
    // A failed cleanup is reported after the notices, which it must not stop
    let pruneError: Error | null = null;
    if (prune) {
      const remove = await fetch(
        `${base}/rest/v1/${TABLE}?key=${encodeURIComponent(vanishedFilter(prune))}`,
        {
          method: 'DELETE',
          headers: { ...headers, Prefer: 'return=minimal' },
          signal: deadline
        }
      ).catch((error: unknown) => error);
      if (remove instanceof Response) {
        if (!remove.ok) {
          pruneError = new Error(
            `Supabase answered ${remove.status} for the ${TABLE} cleanup: ${(await remove.text()).slice(0, 200)}`
          );
        }
      } else {
        pruneError =
          remove instanceof Error ? remove : new Error(String(remove));
      }
    }
    // A refusal, a table not there included, only waits: the rows are asked about again next run
    let deployWritten = 0;
    if (deployResults.length > 0) {
      try {
        const written = await fetch(
          `${base}/rest/v1/${RESULTS_TABLE}?on_conflict=run_id,run_attempt,name`,
          {
            method: 'POST',
            headers: {
              ...headers,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(deployResults),
            signal: deadline
          }
        );
        if (written.ok) {
          deployWritten = deployResults.length;
        } else {
          ctx.ui.warn(
            `${RESULTS_TABLE} not written, sent again next run: Supabase answered ${written.status}: ${(await written.text()).slice(0, 200)}`
          );
        }
      } catch (error) {
        ctx.ui.warn(
          `${RESULTS_TABLE} not written, sent again next run: ${oneLine(error)}`
        );
      }
    }
    // After the upsert. The state is kept after each notice that went out, so a loop that dies
    // keeps those keys; one that did not go stays unsent and is tried again next tick
    const notices: { key: string; text: string; sent: boolean }[] = [];
    if (alerts) {
      const remembered = { ...alerts.next };
      for (const notice of alerts.notices) {
        const sent = notice.push
          ? await sendNotice(ctx.env, notice.text, notice.push)
          : await sendNotice(ctx.env, notice.text);
        notices.push({ ...notice, sent });
        const entry = remembered[notice.key];
        if (sent && entry) {
          remembered[notice.key] = { ...entry, sent: true };
          writePlatformAlerts(ctx.env, remembered);
        }
      }
      writePlatformAlerts(ctx.env, remembered);
    }
    if (pruneError) throw pruneError;
    return {
      summary: `Sent ${rows.length} ${TABLE} rows`,
      json: {
        notices,
        rows: rows.length,
        deployResults: deployWritten,
        errors: Object.fromEntries(
          rows
            .filter((r) => Object.keys(r.errors ?? {}).length > 0)
            .map((r) => [r.key, Object.keys(r.errors ?? {})])
        )
      }
    };
  }
});
