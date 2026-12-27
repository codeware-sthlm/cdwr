import {
  type Problem,
  type ProblemKind,
  SHARED_KEY,
  type TenantApp,
  type TenantHealth,
  type TenantMail,
  type TenantRow,
  sentryIssueUrl
} from '@codeware/shared/util/platform-problems';

import type { DeployAppResultRow, DeployRunRow } from '../../supabase';
import { type Item, appDown, items } from '../../tenants/actions';
import { mailFacts } from '../../tenants/cells';
import {
  type TenantEntry,
  type TenantsView,
  certPending,
  certReady,
  isBehind
} from '../../tenants/status';
import { NONE, ageText, dayTime } from '../format';
import type { SentryClosed, SentryRow } from '../model';
import type { SitesTab } from '../state';

import type { Motion } from './overview';
import type { StatusTone } from './queue';

// The Sites page's tables and the site pane: one row per tenant and the shared one, from the platform rows the
// NUC writes, the deploy runs and the commands in flight. Pure.

/** The Sentry short id a problem is about: the new issue, or the top issue of an error spike; null for any other kind */
const sentryShortId = (p: Problem, row: TenantRow): string | null =>
  p.kind === 'new-issue'
    ? (p.ref?.shortId ?? null)
    : p.kind === 'errors'
      ? (row.sentry?.top?.shortId ?? null)
      : null;

/** Who holds the Sentry issue: its open `sentry` ticket, the closed one it came back after, or nobody */
export type TicketWho =
  | { kind: 'ticket'; id: string; title: string; url: string }
  | {
      kind: 'came-back';
      id: string;
      title: string;
      url: string;
      outcome: SentryClosed['outcome'];
    }
  | { kind: 'nobody' };

/** The open `sentry` ticket for the Sentry issue a problem is about, else the newest closed one: the issue came back */
const sentryTicketFor = (
  p: Problem,
  row: TenantRow,
  sentry: readonly SentryRow[],
  sentryClosed: readonly SentryClosed[]
): TicketWho => {
  const shortId = sentryShortId(p, row);
  const open = shortId ? sentry.find((s) => s.shortId === shortId) : undefined;
  if (open)
    return { kind: 'ticket', id: open.id, title: open.title, url: open.url };
  const closed = shortId
    ? sentryClosed.find((s) => s.shortId === shortId)
    : undefined;
  return closed
    ? {
        kind: 'came-back',
        id: closed.id,
        title: closed.title,
        url: closed.url,
        outcome: closed.outcome
      }
    : { kind: 'nobody' };
};

/** The link a problem offers: the top Sentry issue, or the deploy run; null when there is none or it is not https */
export const problemLink = (
  p: Problem,
  row: TenantRow | undefined
): { href: string; text: string } | null => {
  if (!row) return null;
  if (p.kind === 'errors' && row.sentry?.top)
    return {
      href: sentryIssueUrl(row.sentry.org, row.sentry.top.shortId),
      text: `Open ${row.sentry.top.shortId} in Sentry`
    };
  if (p.kind === 'new-issue' && p.ref)
    return { href: p.ref.url, text: `Open ${p.ref.shortId} in Sentry` };
  if (p.run?.url.startsWith('https://'))
    return { href: p.run.url, text: `Open run ${p.run.runId}` };
  return null;
};

export type SiteState = 'up' | 'motion' | 'degraded' | 'down' | 'off';

export type AppState = { text: string; tone: StatusTone };

export type SiteRow = {
  /** The tenant's slug, or `_shared` */
  key: string;
  name: string;
  /** The Fly apps, by name */
  apps: string[];
  state: SiteState;
  /** The app of that kind; null when the site has none */
  cms: AppState | null;
  headless: AppState | null;
  /** The machines' commit, short; `to` is the commit a deploy in motion brings */
  version: { sha: string | null; to: string | null; behind: boolean | null };
  cert: { state: 'ok' | 'pending' | 'unknown'; pending: number } | null;
  gate: 'open' | 'closed' | null;
  /** The last health checks; the NUC keeps no history */
  health: { failing: number; total: number; ms: number | null } | null;
  /** What the row recorded of its mail; null before the collector wrote it */
  mail: TenantMail | null;
  /** Why a degraded site is degraded; null for any other state */
  why: DegradedWhy | null;
};

type Ready = Extract<TenantsView, { kind: 'ready' }>;

const ready = (view: TenantsView): Ready | null =>
  view.kind === 'ready' ? view : null;

const entriesOf = (v: Ready): TenantEntry[] =>
  v.shared ? [...v.tenants, v.shared] : v.tenants;

export const siteName = (row: TenantRow): string =>
  row.key === SHARED_KEY ? 'Shared' : (row.name ?? row.key);

const short = (sha: string): string => sha.slice(0, 7);

/** Whether the deploy switch of the app's kind (`cms`, `headless`) is on */
const switchOn = (row: TenantRow, app: TenantApp): boolean =>
  row.switches.some((s) => s.flag === 'on' && s.app === app.kind);

/** Whether a production deploy reaches at least one app of the row */
const deploysOn = (row: TenantRow): boolean =>
  row.apps.some((a) => switchOn(row, a));

/** Whether one of the motions touches the app: a deploy the apps whose switch is on, a restart or revert its own app */
export const moves = (
  row: TenantRow,
  app: TenantApp,
  motions: readonly Motion[]
): boolean =>
  motions.some((m) =>
    m.kind === 'deploy' ? switchOn(row, app) : m.app === app.app
  );

/** The motions that touch a row: a production deploy touches a row with an app whose switch is on, a restart or revert its app's row */
export const motionsOn = (
  row: TenantRow,
  motions: readonly Motion[]
): Motion[] =>
  motions.filter((m) =>
    m.kind === 'deploy' ? deploysOn(row) : row.apps.some((a) => a.app === m.app)
  );

const isFinding = (p: { kind: string; key: string }): boolean =>
  p.kind === 'drift' && !p.key.endsWith(':drift:stale');

const stateOf = (entry: TenantEntry, moving: boolean): SiteState =>
  entry.status === 'off'
    ? 'off'
    : entry.status === 'down'
      ? 'down'
      : moving
        ? 'motion'
        : entry.status === 'warn'
          ? 'degraded'
          : 'up';

export type DegradedWhy = {
  /** The worst problem's kind */
  kind: ProblemKind;
  /** Its title */
  why: string;
  /** Its first evidence line */
  evidence: string | null;
  /** How many open problems the row has */
  count: number;
  /** When the worst problem was first seen, else when the row's status changed, in ms; null on a row that keeps neither */
  since: number | null;
  /** The `sentry` ticket for the Sentry issue it is about: open, or the closed one the issue came back after; nobody when there is none */
  who: TicketWho;
  /** What to do first: its first action */
  next: string | null;
};

/** Why a site is degraded: its worst warning and who holds it; null unless the state is `degraded` */
export const degradedWhy = (
  entry: TenantEntry,
  problems: readonly Problem[],
  motions: readonly Motion[],
  sentry: readonly SentryRow[],
  sentryClosed: readonly SentryClosed[]
): DegradedWhy | null => {
  const { row } = entry;
  if (stateOf(entry, motionsOn(row, motions).length > 0) !== 'degraded')
    return null;
  const mine = problems.filter((p) => p.row === row.key);
  // The sweep's findings explain the site only when nothing else does
  const worst =
    mine.find((p) => p.severity === 'warn' && !isFinding(p)) ??
    mine.find((p) => p.severity === 'warn');
  if (!worst) return null;
  const who = sentryTicketFor(worst, row, sentry, sentryClosed);
  return {
    kind: worst.kind,
    why: worst.title,
    evidence: worst.evidence[0] ?? null,
    count: mine.length,
    since: row.changedAt?.problems[worst.key] ?? row.changedAt?.status ?? null,
    who,
    next: worst.actions[0] ?? null
  };
};

/** The app of one kind: down, updating while a motion touches it, else its started machines; an outage shows even while it updates */
const appState = (
  row: TenantRow,
  kind: 'cms' | 'headless',
  motions: readonly Motion[]
): AppState | null => {
  const apps = row.apps.filter((a) => a.kind === kind);
  if (!apps.length) return null;
  const moving = apps.some((a) => moves(row, a, motions));
  if (
    apps.some((a) => a.health?.ok === false) ||
    // An asleep app has no started machine and is not down for it
    (moving && apps.some((a) => appDown(a) && a.health?.asleep !== true))
  )
    return { text: 'down', tone: 'bad' };
  if (moving) return { text: 'updating', tone: 'info' };
  const machines = apps.flatMap((a) => a.machines ?? []);
  const started = machines.filter((m) => m.state === 'started').length;
  if (started)
    return {
      text: `${started} ${started === 1 ? 'machine' : 'machines'}`,
      tone: 'ok'
    };
  // Scaled to zero is up, not down: Fly wakes it on the next visit
  if (apps.every((a) => a.health?.asleep === true))
    return { text: 'asleep', tone: 'muted' };
  if (machines.length) return { text: machines[0].state, tone: 'muted' };
  return apps.every((a) => a.health?.ok === true)
    ? { text: 'ok', tone: 'ok' }
    : { text: 'unknown', tone: 'muted' };
};

const shasOf = (row: TenantRow): string[] =>
  row.apps.flatMap((a) =>
    (a.machines ?? []).flatMap((m) => (m.sha ? [m.sha] : []))
  );

/** Whether the machines are not on the newest release: the NUC's `behind` of the apps, else main's commit */
const behindOf = (row: TenantRow, main: string | null): boolean | null => {
  if (row.apps.some((a) => a.behind === true)) return true;
  const known = row.apps.filter((a) => a.machines?.some((m) => m.sha));
  if (!known.length) return null;
  if (known.every((a) => a.behind === false)) return false;
  return main === null ? null : shasOf(row).some((s) => isBehind(s, main));
};

const certOf = (row: TenantRow): SiteRow['cert'] => {
  if (!row.domains.length) return null;
  const pending = row.domains.filter((d) => certPending(d.certificate)).length;
  if (pending) return { state: 'pending', pending };
  return {
    state: row.domains.every((d) => certReady(d.certificate))
      ? 'ok'
      : 'unknown',
    pending: 0
  };
};

const gateOf = (apps: readonly TenantApp[]): SiteRow['gate'] => {
  const known = apps.flatMap((a) => (a.gated === null ? [] : [a.gated]));
  return known.includes(true) ? 'closed' : known.length ? 'open' : null;
};

const healthOf = (row: TenantRow): SiteRow['health'] => {
  const checks = row.apps.flatMap((a) => (a.health ? [a.health] : []));
  if (!checks.length) return null;
  const times = checks.flatMap((c) => (c.ms === null ? [] : [c.ms]));
  return {
    failing: checks.filter((c) => !c.ok).length,
    total: checks.length,
    ms: times.length ? Math.max(...times) : null
  };
};

/** The sha a deploy in motion brings, short */
const deployTo = (motions: readonly Motion[]): string | null =>
  motions.find((m) => m.kind === 'deploy')?.sha ?? null;

/** One row per tenant, by slug, and the shared row last; none before the platform rows have arrived */
export const siteRows = (
  view: TenantsView,
  motions: readonly Motion[],
  sentry: readonly SentryRow[],
  sentryClosed: readonly SentryClosed[]
): SiteRow[] => {
  const v = ready(view);
  if (!v) return [];
  return entriesOf(v).map((entry) => {
    const { row } = entry;
    const mine = motionsOn(row, motions);
    const sha = shasOf(row)[0];
    const to = deployTo(mine);
    return {
      key: row.key,
      name: siteName(row),
      apps: row.apps.map((a) => a.app),
      state: stateOf(entry, mine.length > 0),
      cms: appState(row, 'cms', mine),
      headless: appState(row, 'headless', mine),
      version: {
        sha: sha ? short(sha) : null,
        to: to !== null && to !== (sha ? short(sha) : null) ? to : null,
        behind: behindOf(row, v.main)
      },
      cert: certOf(row),
      gate: gateOf(row.apps),
      health: healthOf(row),
      mail: row.mail,
      why: degradedWhy(entry, v.problems, motions, sentry, sentryClosed)
    };
  });
};

// ---------- Problems, drift, deploys, previews ----------

export type ProblemRow = {
  key: string;
  /** The row's key and name */
  row: string;
  name: string;
  severity: 'down' | 'warn';
  title: string;
  evidence: string[];
  threshold: string;
  actions: string[];
  /** When it was first seen, in ms; null on a row that does not keep it */
  since: number | null;
  /** The Sentry issue or deploy run it is about */
  link: { href: string; text: string } | null;
  /** The `sentry` ticket for the Sentry issue it is about; `closed` is how it closed when the issue came back after it, else null */
  ticket: {
    id: string;
    url: string;
    closed: SentryClosed['outcome'] | null;
  } | null;
  /** The deploy or restart in flight on the row, for a down, deploy, deploy-behind or cert problem; null for any other kind */
  motion: Motion | null;
  /** The Sentry short id to triage by hand: the issue it is about when no ticket holds it; else null */
  triage: string | null;
};

/** The problem kinds a deploy in flight may explain */
const DEPLOY_KINDS: readonly ProblemKind[] = [
  'down',
  'deploy',
  'deploy-behind',
  'cert'
];

/** The motion that may explain a problem: a deploy for a down, deploy, deploy-behind or cert problem; a restart or revert only for its own app being down */
const problemMotion = (
  p: Problem,
  row: TenantRow,
  motions: readonly Motion[]
): Motion | null =>
  motionsOn(row, motions).find((m) =>
    m.kind === 'deploy'
      ? DEPLOY_KINDS.includes(p.kind)
      : p.kind === 'down' && m.app !== undefined && p.key.endsWith(`:${m.app}`)
  ) ?? null;

/** The open problems, worst first; the sweep's findings are the Drift tab's */
export const problemRows = (
  view: TenantsView,
  motions: readonly Motion[],
  sentry: readonly SentryRow[],
  sentryClosed: readonly SentryClosed[]
): ProblemRow[] => {
  const v = ready(view);
  if (!v) return [];
  const entries = entriesOf(v);
  return v.problems
    .filter((p) => !isFinding(p))
    .map((p) => {
      const row = entries.find((e) => e.row.key === p.row)?.row;
      const who: TicketWho = row
        ? sentryTicketFor(p, row, sentry, sentryClosed)
        : { kind: 'nobody' };
      return {
        key: p.key,
        row: p.row,
        name: row ? siteName(row) : p.row,
        severity: p.severity,
        title: p.title,
        evidence: p.evidence,
        threshold: p.threshold,
        actions: p.actions,
        since: row?.changedAt?.problems[p.key] ?? null,
        link: problemLink(p, row),
        ticket:
          who.kind === 'nobody'
            ? null
            : {
                id: who.id,
                url: who.url,
                closed: who.kind === 'came-back' ? who.outcome : null
              },
        motion: row ? problemMotion(p, row, motions) : null,
        triage: who.kind === 'ticket' || !row ? null : sentryShortId(p, row)
      };
    });
};

export type DriftRow = {
  key: string;
  rule: string;
  subject: string;
  message: string;
  fix: string;
  /** When the sweep ran, ISO */
  at: string;
};

/** What the last sweep found, from the shared row */
export const driftRows = (view: TenantsView): DriftRow[] => {
  const drift = ready(view)?.shared?.row.drift;
  return (drift?.findings ?? []).map((f) => ({ ...f, at: drift?.at ?? '' }));
};

export type DeployRow = {
  key: string;
  runId: number;
  attempt: number;
  sha: string | null;
  /** The conclusion, else the status in words */
  label: string;
  tone: StatusTone;
  /** In ms; null when the run has no start */
  startedAt: number | null;
  /** In ms; for an open run, up to now */
  durationMs: number | null;
  event: string | null;
  branch: string | null;
  open: boolean;
};

const RUN_LABEL: Record<string, string> = {
  requested: 'queued',
  queued: 'queued',
  waiting: 'queued',
  in_progress: 'running'
};

const runTone = (label: string): StatusTone =>
  label === 'success'
    ? 'ok'
    : label === 'failure' || label === 'timed_out'
      ? 'bad'
      : label === 'running' || label === 'queued'
        ? 'info'
        : 'muted';

const timeOf = (iso: string | null): number | null => {
  const t = iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/** The deploy runs, newest first */
export const deployRows = (
  runs: readonly DeployRunRow[] | null,
  now: Date
): DeployRow[] =>
  (runs ?? [])
    .map((r): DeployRow => {
      const open = r.conclusion === null && r.status !== 'completed';
      const label = r.conclusion ?? RUN_LABEL[r.status] ?? r.status;
      const startedAt = timeOf(r.started_at);
      const end = open ? now.getTime() : timeOf(r.updated_at);
      return {
        key: `${r.run_id}-${r.run_attempt}`,
        runId: r.run_id,
        attempt: r.run_attempt,
        sha: r.sha ? short(r.sha) : null,
        label,
        tone: runTone(label),
        startedAt,
        durationMs:
          startedAt === null || end === null
            ? null
            : Math.max(0, end - startedAt),
        event: r.event,
        branch: r.branch,
        open
      };
    })
    .sort(
      (a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0) || b.runId - a.runId
    );

/**
 * The listed run of a row key (`<runId>-<attempt>`); a rerun moves the row to its newest attempt,
 * so a key of an older attempt finds the run by its id. Null when the run is not listed.
 */
export const deployRunOf = (
  runs: readonly DeployRow[],
  key: string
): DeployRow | null =>
  runs.find((r) => r.key === key) ??
  runs.find((r) => `${r.runId}` === key.split('-')[0]) ??
  null;

/** One app of a deploy run, as the run's pane lists it */
export type DeployAppRow = {
  key: string;
  /** The app, else the name the row was written under */
  name: string;
  app: string | null;
  tenant: string | null;
  outcome: string;
  failed: boolean;
  failureClass: string | null;
  errorLine: string | null;
  /** Whether the app still serves its previous release after a failure; null when it was not read */
  stillServing: boolean | null;
};

/**
 * The per-app results of one run, failed apps first, then by name. A run's rows of an earlier
 * attempt are left out; when none is of the asked attempt, the highest one present is shown.
 * Null while the table is missing
 */
export const deployAppRows = (
  results: readonly DeployAppResultRow[] | null,
  run: { runId: number; attempt: number }
): DeployAppRow[] | null => {
  if (results === null) return null;
  const ofRun = results.filter((r) => r.run_id === run.runId);
  const attempt = ofRun.some((r) => r.run_attempt === run.attempt)
    ? run.attempt
    : Math.max(0, ...ofRun.map((r) => r.run_attempt));
  return ofRun
    .filter((r) => r.run_attempt === attempt)
    .map((r): DeployAppRow => ({
      key: `${r.run_id}-${r.run_attempt}-${r.name}`,
      name: r.app ?? r.name,
      app: r.app,
      tenant: r.tenant,
      outcome: r.outcome,
      failed: r.outcome === 'failed',
      failureClass: r.failure_class,
      errorLine: r.error_line,
      stillServing: r.still_serving
    }))
    .sort(
      (a, b) =>
        Number(b.failed) - Number(a.failed) || a.name.localeCompare(b.name)
    );
};

export type PreviewRow = {
  app: string;
  /** The pull request the app is for */
  pr: number;
  /** What Fly's checks and the machines say; null when no machine was read */
  state: AppState | null;
  /** When the oldest machine was created, in ms (the preview's age); null when no machine carries a time */
  at: number | null;
  /** The command that removes an app whose pull request is closed, from the sweep's finding; null when it is not orphaned */
  orphan: string | null;
};

/** A preview app's state the way an app's is: down on a failing check or machine, else started, else asleep */
const previewState = (app: TenantApp): AppState | null => {
  const states = (app.machines ?? []).map((m) => m.state);
  if (!states.length && app.health?.ok !== false) return null;
  if (app.health?.ok === false || states.includes('failed'))
    return { text: 'failed', tone: 'bad' };
  if (states.includes('started')) return { text: 'started', tone: 'ok' };
  if (
    app.health?.asleep === true ||
    states.every((s) => s === 'suspended' || s === 'stopped')
  )
    return { text: 'asleep', tone: 'muted' };
  return { text: states[0] ?? 'unknown', tone: 'muted' };
};

/** The preview apps the platform step reads, of every row, newest first */
export const previewRows = (view: TenantsView): PreviewRow[] => {
  const v = ready(view);
  if (!v) return [];
  const orphans = new Map(
    driftRows(view)
      .filter((d) => d.rule === 'orphan-app')
      .map((d) => [d.subject, d.fix])
  );
  return entriesOf(v)
    .flatMap(({ row }) =>
      row.previews.map((a): PreviewRow => {
        const times = (a.machines ?? []).flatMap((m) => {
          const t = Date.parse(m.createdAt ?? '');
          return Number.isFinite(t) ? [t] : [];
        });
        return {
          app: a.app,
          pr: a.preview,
          state: previewState(a),
          at: times.length ? Math.min(...times) : null,
          orphan: orphans.get(a.app) ?? null
        };
      })
    )
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.pr - a.pr);
};

/** Why the preview apps may be missing: what the platform step could not read, one line each; null when it read them all */
export const previewsUnread = (view: TenantsView): string | null => {
  const v = ready(view);
  if (!v) return null;
  const reasons = entriesOf(v).flatMap(({ row }) =>
    (['previews', 'fly', 'tenants'] as const).flatMap((source) => {
      const reason = row.errors[source];
      // A `fly` note on a row with apps is one production app's read; only a row left with none lost the whole read
      const wholeRead = row.apps.length === 0 && row.previews.length === 0;
      return reason && (source !== 'fly' || wholeRead)
        ? [`${source}: ${reason}`]
        : [];
    })
  );
  return reasons.length ? [...new Set(reasons)].join('; ') : null;
};

/** The tab strip's counts of the rows already worked out; null for a tab that has none */
export const sitesCounts = (rows: {
  sites: readonly SiteRow[];
  problems: readonly ProblemRow[];
  drift: readonly DriftRow[];
  previews: readonly PreviewRow[];
}): Record<SitesTab, number | null> => ({
  sites: rows.sites.length,
  problems: rows.problems.length,
  drift: rows.drift.length,
  deploys: null,
  previews: rows.previews.length
});

// ---------- The site pane ----------

export type PaneApp = {
  app: string;
  kind: string;
  /** Machine states, e.g. `started`; empty when not read */
  machines: string[];
  /** The one commit the machines run, or `old → new` when they differ; null when unknown */
  version: string | null;
  tag: string | null;
  region: string | null;
  memoryMb: number | null;
  health: TenantHealth | null;
  behind: boolean | null;
  moving: boolean;
};

export type PaneFact = {
  label: string;
  value: string;
  /** A verdict shown before the value */
  badge?: { tone: StatusTone; text: string };
};

export type EarlierRow = { at: number | null; text: string };

export type HappeningNow = {
  /** `Deploying a164f2a`, `Restarting cdwr-cms-acme` */
  label: string;
  since: number;
  motion: Motion;
  /** The run the deploy motion names, when the table holds it */
  run: DeployRow | null;
};

/** A command the pane's ⋯ menu sends, after the tenant's slug is typed; the same items as the Platform page's actions */
export type PaneAction = Item;

export type SitePane = {
  key: string;
  name: string;
  state: SiteState;
  /** When the state last changed, in ms: the first sighting of the down problem, else the row's status */
  since: number | null;
  /** The primary domain's URL; null without a domain */
  url: string | null;
  happening: HappeningNow[];
  /** Restart, Revert and the gate, where the site is a tenant; none on the shared row */
  actions: PaneAction[];
  apps: PaneApp[];
  facts: PaneFact[];
  earlier: EarlierRow[];
  /** Why the site is degraded; null for any other state */
  why: DegradedWhy | null;
};

/** How many past deploy runs the pane lists */
export const EARLIER_RUNS = 5;

const primaryDomain = (row: TenantRow): string | null => {
  const d = row.domains.find((x) => x.primary) ?? row.domains[0];
  return d ? `https://${d.hostname}` : null;
};

const paneApp = (a: TenantApp, moving: boolean): PaneApp => {
  const machines = a.machines ?? [];
  const shas = [
    ...new Set(machines.flatMap((m) => (m.sha ? [short(m.sha)] : [])))
  ];
  return {
    app: a.app,
    kind: a.kind,
    machines: machines.map((m) => m.state),
    version: shas.length > 1 ? `${shas[1]} → ${shas[0]}` : (shas[0] ?? null),
    tag: machines.find((m) => m.version)?.version ?? null,
    region: machines[0]?.region || null,
    memoryMb: machines[0]?.memoryMb ?? null,
    health: a.health,
    behind: a.behind,
    moving
  };
};

const downSince = (row: TenantRow): number | null => {
  const at = row.changedAt;
  if (!at) return null;
  // The earliest of the down problems: the site has been down since its first app went
  const down = Object.entries(at.problems)
    .filter(([k]) => k.startsWith(`${row.key}:down:`))
    .map(([, t]) => t);
  return down.length ? Math.min(...down) : at.status;
};

/** The showcase's last nightly reset: when, how long ago and a verdict that follows the showcase problem; none for a tenant that is not a showcase */
const showcaseFact = (
  row: TenantRow,
  problems: readonly Problem[],
  now: Date
): PaneFact | null => {
  const s = row.showcase;
  if (s === null) return null;
  // A time that does not parse is not an age
  const at = s.resetAt === null ? NaN : Date.parse(s.resetAt);
  const known = Number.isFinite(at);
  const ageMin = (now.getTime() - at) / 6e4;
  const badge: PaneFact['badge'] = problems.some(
    (p) => p.key === `${row.key}:showcase`
  )
    ? {
        tone: 'warn',
        text: s.outcome?.startsWith('failed') ? 'failed' : 'stale'
      }
    : s.outcome === 'ok' && known
      ? { tone: 'ok', text: 'ok' }
      : undefined;
  return {
    label: 'Showcase reset',
    value: known ? `${dayTime(at, now.getTime())} · ${ageText(ageMin)}` : NONE,
    ...(badge && { badge })
  };
};

const factsOf = (
  row: TenantRow,
  problems: readonly Problem[],
  now: Date
): PaneFact[] => {
  const facts: PaneFact[] = [];
  const cert = certOf(row);
  if (cert)
    facts.push({
      label: 'Certificate',
      value:
        cert.state === 'ok'
          ? 'ready'
          : cert.state === 'pending'
            ? `${cert.pending} not ready`
            : 'unknown'
    });
  const gate = gateOf(row.apps);
  if (gate) facts.push({ label: 'Gate', value: gate });
  if (row.db) {
    const { connections, limit, sessions } = row.db;
    facts.push({
      label: 'DB sessions',
      value:
        connections !== null && limit !== null
          ? `${connections} of ${limit}`
          : String(sessions)
    });
  }
  if (row.switches.length)
    facts.push({
      label: 'Switches',
      value: row.switches.map((s) => `${s.app} ${s.flag}`).join(' · ')
    });
  if (row.sentry)
    facts.push({
      label: 'Sentry',
      value: `${row.sentry.open24h ?? row.sentry.count24h} open · ${row.sentry.count24h} events in 24 h · ${row.sentry.count7d} in 7 d`
    });
  if (row.visitors)
    facts.push({
      label: 'Umami',
      value: `${row.visitors.today} visitors today`
    });
  const reset = showcaseFact(row, problems, now);
  if (reset) facts.push(reset);
  facts.push(...mailFacts(row.mail, now));
  return facts;
};

/** The commands of a tenant: the gate, restart a cms, revert a cms or headless; none for the shared row */
const actionsOf = (row: TenantRow): PaneAction[] => {
  if (row.key === SHARED_KEY) return [];
  const { gates, restarts, rollbacks } = items(row);
  return [...gates, ...restarts, ...rollbacks];
};

/** Everything the pane shows of a site; null when the key names no row */
export const sitePane = (
  view: TenantsView,
  key: string,
  motions: readonly Motion[],
  deployRuns: readonly DeployRunRow[] | null,
  sentry: readonly SentryRow[],
  now: Date,
  sentryClosed: readonly SentryClosed[]
): SitePane | null => {
  const v = ready(view);
  const entry = v ? entriesOf(v).find((e) => e.row.key === key) : undefined;
  if (!v || !entry) return null;
  const { row } = entry;
  const mine = motionsOn(row, motions);
  const runs = deployRows(deployRuns, now);
  const runOf = (m: Motion): DeployRow | null =>
    m.runId === undefined
      ? null
      : (runs.find((r) => r.runId === m.runId && r.open) ??
        runs.find((r) => r.runId === m.runId) ??
        null);
  // A site that no production deploy reaches has no deploy runs to list
  const listed = row.key !== SHARED_KEY && deploysOn(row) ? runs : [];
  const problemText = (k: string): string =>
    v.problems.find((p) => p.key === k)?.title ?? k;
  const earlier: EarlierRow[] = [
    ...listed
      .filter((r) => !r.open)
      .slice(0, EARLIER_RUNS)
      .map((r) => ({
        at: r.startedAt,
        text: `deploy #${r.runId}${r.sha ? ` · ${r.sha}` : ''} · ${r.label}`
      })),
    ...(row.deploy && !listed.length
      ? [
          {
            at: timeOf(row.deploy.at),
            text: `deploy #${row.deploy.runId} · ${row.deploy.conclusion}`
          }
        ]
      : []),
    ...Object.entries(row.changedAt?.problems ?? {}).map(([k, at]) => ({
      at,
      text: `${problemText(k)} · first seen`
    }))
  ];
  return {
    key,
    name: siteName(row),
    state: stateOf(entry, mine.length > 0),
    since: downSince(row),
    url: primaryDomain(row),
    happening: mine.map((m) => ({
      label: m.label,
      since: m.since,
      motion: m,
      run: runOf(m)
    })),
    actions: actionsOf(row),
    apps: row.apps.map((a) => paneApp(a, moves(row, a, mine))),
    facts: factsOf(row, v.problems, now),
    earlier: earlier.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    why: degradedWhy(entry, v.problems, motions, sentry, sentryClosed)
  };
};
