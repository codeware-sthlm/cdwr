import {
  BACKUP_STALE_HOURS,
  type Problem,
  type ProblemKind,
  SHARED_KEY,
  certPending,
  connectionsWarnAt,
  utcClock
} from '@codeware/shared/util/platform-problems';

import type {
  ActivityPayload,
  DeployRunRow,
  GithubEventRow
} from '../../supabase';
import type { TenantEntry, TenantsView } from '../../tenants/status';
import { GH_PR } from '../constants';
import { NONE, ageText, bytes, elapsed, runTime, span } from '../format';
import { type Model, type PlanWindow, canStart } from '../model';
import { parseDeploy } from '../parsers';
import type { Detail, SitesTab } from '../state';
import type { PrRef } from '../types';

import { isTicketId } from './ids';
import type { HostDeploy, Loop } from './loops';
import type { Page } from './nav';
import { whereText } from './session';
import { degradedWhy } from './sites';
import {
  type WaitGap,
  type WaitRow,
  fixCommand,
  mergesNow,
  needsGithubApproval,
  waitRows
} from './waiting';

// The Overview's data: the four state widgets, the Needs you rows and the Activity rows. Pure; the page draws them.

export type Tone = 'ok' | 'motion' | 'warn' | 'bad' | 'unknown';

/** One of a widget's fixed slots: the same labels in the same order whatever the state; `–` for a value not known */
export type Fact = { label: string; value: string; tone?: Tone };

/** The one button a widget offers: open a page (on a tab of the Sites page, when it names one), or restart or revert an app of a tenant */
export type WidgetAction =
  | { kind: 'open'; label: string; page: Page; tab?: SitesTab }
  | { kind: 'restart' | 'revert'; label: string; tenant: string; app: string };

export type StateWidget = {
  part: 'sites' | 'deploys' | 'database' | 'sentry' | 'agent';
  tone: Tone;
  headline: string;
  facts: Fact[];
  /** When the state began, in ms; null when the source does not say */
  since: number | null;
  /** A short line under the facts for a state that is not ok */
  detail: string | null;
  action: WidgetAction | null;
};

/** The Agent widget also carries the two numbers the page draws as bars */
export type AgentWidget = StateWidget & {
  part: 'agent';
  bars: {
    limit: { used: number; max: number };
    /** The plan's windows, in percent; null where there is no sample */
    plan: { kind: PlanWindow['kind']; pct: number | null }[];
  };
};

/** What a widget's card shows as its title and opens: a page, and the Sites tab for a part that lives on one */
export const WIDGET_PART = {
  sites: { title: 'Sites', page: 'sites' },
  deploys: { title: 'Deploys', page: 'sites', tab: 'deploys' },
  database: { title: 'Database', page: 'database' },
  sentry: { title: 'Sentry', page: 'sentry' },
  agent: { title: 'Agent', page: 'agent' }
} as const satisfies Record<
  StateWidget['part'],
  { title: string; page: Page; tab?: SitesTab }
>;

/** A widget with nothing to show: every slot `–` */
const unknown = (
  part: StateWidget['part'],
  labels: readonly string[],
  headline: string
): StateWidget => ({
  part,
  tone: 'unknown',
  headline,
  facts: labels.map((label) => ({ label, value: NONE })),
  since: null,
  detail: null,
  action: null
});

/** The tenants view once it has arrived and is not stale */
export const ready = (view: TenantsView) =>
  view.kind === 'ready' && !view.stale ? view : null;

// ---------- In motion ----------

export type Motion = {
  kind: 'deploy' | 'restart' | 'revert';
  /** The widget headline for it */
  label: string;
  /** When it began, in ms */
  since: number;
  pr?: number;
  /** The commit a deploy runs, abbreviated */
  sha?: string;
  /** The deploy run the motion follows */
  runId?: number;
  app?: string;
};

/** How long a merged PR counts as deploying while main's checks have not reported */
export const DEPLOY_WINDOW_MS = 30 * 60 * 1000;

/** A deploy run of main not updated for this long never reported back, so it is not open */
export const DEPLOY_OPEN_MS = 2 * 60 * 60 * 1000;

/**
 * What is happening to the sites now, newest first: an app's restart or rollback still pending, and
 * the newest production deploy in motion (a run of main's push, requested or in progress, updated in
 * the last 2 hours). Only while `deployRuns` has never been read (null: the table is missing or not
 * loaded), the newest PR merged in the last 30 minutes before main's checks have completed since
 */
export const inMotion = (
  m: Pick<Model, 'platformCommands'>,
  githubEvents: readonly GithubEventRow[] | null,
  deployRuns: readonly DeployRunRow[] | null,
  now: Date
): Motion[] => {
  const motions: Motion[] = [];
  for (const [key, state] of m.platformCommands) {
    if (state.state !== 'pending') continue;
    // The key is `<kind> <app>`
    const [verb, app] = [
      key.slice(0, key.indexOf(' ')),
      key.slice(key.indexOf(' ') + 1)
    ];
    if (verb !== 'restart' && verb !== 'rollback') continue;
    motions.push({
      kind: verb === 'restart' ? 'restart' : 'revert',
      label: `${verb === 'restart' ? 'Restarting' : 'Reverting'} ${app}`,
      since: state.since ?? now.getTime(),
      app
    });
  }
  if (deployRuns !== null) {
    const open = deployRuns
      .filter(
        (r) =>
          r.branch === 'main' &&
          r.event === 'push' &&
          (r.status === 'requested' || r.status === 'in_progress') &&
          now.getTime() - Date.parse(r.updated_at) <= DEPLOY_OPEN_MS
      )
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
    if (open) {
      const sha = open.sha?.slice(0, 7);
      motions.push({
        kind: 'deploy',
        label: `Deploying ${sha ?? 'main'}`,
        since: Date.parse(open.started_at ?? open.updated_at),
        runId: open.run_id,
        ...(sha ? { sha } : {})
      });
    }
    return motions.sort((a, b) => b.since - a.since);
  }
  const events = githubEvents ?? [];
  const checked = Math.max(
    -Infinity,
    ...events
      .filter(
        (e) => e.subject === 'ref/main' && e.action.startsWith('check_suite:')
      )
      .map((e) => Date.parse(e.updated_at))
  );
  const merged = events
    .filter((e) => e.action === 'pull_request:merged' && e.pr !== null)
    .map((e) => ({ pr: e.pr, at: Date.parse(e.updated_at) }))
    .filter((e) => now.getTime() - e.at <= DEPLOY_WINDOW_MS && e.at > checked)
    .sort((a, b) => b.at - a.at)[0];
  if (merged?.pr != null)
    motions.push({
      kind: 'deploy',
      label: `Deploying PR #${merged.pr}`,
      since: merged.at,
      pr: merged.pr
    });
  return motions.sort((a, b) => b.since - a.since);
};

// ---------- Sites ----------

const OPEN_SITES: WidgetAction = { kind: 'open', label: 'Open', page: 'sites' };

const SITES_LABELS = [
  'up',
  'down',
  'degraded',
  'behind main',
  'gated',
  'certificates',
  'in motion'
] as const;

/** The widget that answers for a kind; Deploys, Sentry and the database have widgets of their own, so the Sites widget leaves their kinds out, also when it counts a site degraded */
const OWNER: Record<ProblemKind, Exclude<StateWidget['part'], 'agent'>> = {
  backup: 'database',
  behind: 'sites',
  cert: 'sites',
  connections: 'database',
  deploy: 'deploys',
  'deploy-behind': 'deploys',
  down: 'sites',
  drift: 'sites',
  errors: 'sentry',
  mail: 'sites',
  'new-issue': 'sentry',
  'no-app': 'sites',
  'probe-stale': 'sites',
  showcase: 'sites'
};

/** The app a `down` problem is about, from its key `<row>:down:<app>` */
const downApp = (problem: Problem): string | undefined =>
  problem.key.split(':')[2];

/** The open `down` problems of one row */
const downOf = (problems: readonly Problem[], key: string): Problem[] =>
  problems.filter((p) => p.severity === 'down' && p.row === key);

/** When a row's problem began, else when its status last changed, in ms; null on a row the NUC wrote before it kept them */
const sinceOf = (
  entry: TenantEntry | null | undefined,
  problem: Problem | undefined
): number | null => {
  const changed = entry?.row.changedAt;
  return (problem && changed?.problems[problem.key]) ?? changed?.status ?? null;
};

/** The restart or revert of the app a row's `down` problem names; none when the row does not hold a cms or headless app by that name */
const fixOf = (entry: TenantEntry, failing: Problem | undefined) => {
  const name = failing ? downApp(failing) : undefined;
  const app = entry.row.apps.find((a) => a.app === name);
  if (!app || entry.row.key === SHARED_KEY) return null;
  if (app.kind === 'cms')
    return {
      kind: 'restart',
      label: 'Restart',
      tenant: entry.row.key,
      app: app.app
    } as const;
  if (app.kind === 'headless')
    return {
      kind: 'revert',
      label: 'Revert',
      tenant: entry.row.key,
      app: app.app
    } as const;
  return null;
};

export const sitesWidget = (
  view: TenantsView,
  motions: readonly Motion[],
  now: Date
): StateWidget => {
  const v = ready(view);
  if (!v) return unknown('sites', SITES_LABELS, 'No data');
  const live = v.tenants.filter((t) => t.status !== 'off');
  const down = v.tenants.filter((t) => t.status === 'down');
  const sharedDown = v.shared?.status === 'down' ? v.shared : null;
  const behind = v.tenants.filter((t) => t.row.apps.some((a) => a.behind));
  const gated = v.tenants.filter((t) => t.row.apps.some((a) => a.gated));
  const pending = v.tenants
    .flatMap((t) => t.row.domains)
    .filter((d) => certPending(d.certificate)).length;
  const up = live.length - down.length;
  const owned = v.problems.filter((p) => OWNER[p.kind] === 'sites');
  const degraded = [...v.tenants, ...(v.shared ? [v.shared] : [])].filter(
    (entry) => degradedWhy(entry, owned, motions, [], [])
  );
  const facts: Fact[] = [
    { label: 'up', value: String(up) },
    {
      label: 'down',
      value: String(down.length + (sharedDown ? 1 : 0)),
      tone: down.length || sharedDown ? 'bad' : undefined
    },
    {
      label: 'degraded',
      value: String(degraded.length),
      tone: degraded.length ? 'warn' : undefined
    },
    {
      label: 'behind main',
      value: String(behind.length),
      tone: behind.length ? 'warn' : undefined
    },
    { label: 'gated', value: String(gated.length) },
    {
      label: 'certificates',
      value: pending ? String(pending) : 'ok',
      tone: pending ? 'warn' : undefined
    },
    {
      label: 'in motion',
      value: String(motions.length),
      tone: motions.length ? 'motion' : undefined
    }
  ];
  const base = { part: 'sites', facts } as const;
  if (down.length) {
    const failing = downOf(v.problems, down[0].row.key)[0];
    return {
      ...base,
      since: sinceOf(down[0], failing),
      tone: 'bad',
      headline: `${down[0].row.key} is down`,
      detail: failing?.evidence[0] ?? null,
      action: fixOf(down[0], failing) ?? OPEN_SITES
    };
  }
  if (sharedDown) {
    const failing = downOf(v.problems, SHARED_KEY);
    const apps = new Set(failing.map(downApp));
    return {
      ...base,
      since: sinceOf(sharedDown, failing[0]),
      tone: 'bad',
      headline:
        apps.size === 1 ? `${[...apps][0]} is down` : 'Shared apps down',
      detail: failing[0]?.evidence[0] ?? null,
      action: OPEN_SITES
    };
  }
  const motion = motions[0];
  if (motion)
    return {
      ...base,
      since: null,
      tone: 'motion',
      headline: motion.label,
      detail: `${motion.kind === 'deploy' ? (motion.pr === undefined ? 'on main' : `PR #${motion.pr} merged`) : 'asked'} · ${elapsed(now.getTime() - motion.since)}`,
      action: null
    };
  const warning = owned[0];
  if (behind.length || warning)
    return {
      ...base,
      since: behind.length
        ? sinceOf(
            behind[0],
            v.problems.find(
              (p) => p.kind === 'behind' && p.row === behind[0].row.key
            )
          )
        : sinceOf(
            [...v.tenants, v.shared].find((t) => t?.row.key === warning?.row),
            warning
          ),
      tone: 'warn',
      headline: behind.length
        ? `${behind[0].row.key} behind main`
        : (warning?.title ?? ''),
      detail: warning?.evidence[0] ?? null,
      action: OPEN_SITES
    };
  return {
    ...base,
    since: null,
    tone: 'ok',
    headline: `All ${up} up`,
    detail: null,
    action: null
  };
};

// ---------- Deploys ----------

const DEPLOYS_LABELS = ['broken', 'watching', 'in motion'] as const;

const OPEN_DEPLOYS: WidgetAction = {
  kind: 'open',
  label: 'Open',
  page: WIDGET_PART.deploys.page,
  tab: WIDGET_PART.deploys.tab
};

const IMAGE_NAME: Record<HostDeploy['image'], string> = {
  agent: 'Agent image',
  desk: 'Desk image',
  nuc: 'NUC apply'
};

const PHASE_WORD: Record<HostDeploy['phase'], string> = {
  'rolled-back': 'rolled back',
  stuck: 'stuck',
  failed: 'failed'
};

/** A deploy loop in a few words: `Desk image rolled back`, `COD-5 deploy failed`; a tenant's own problem keeps its title */
const deployHeadline = (l: Loop): string => {
  if (l.deploy)
    return `${IMAGE_NAME[l.deploy.image]} ${PHASE_WORD[l.deploy.phase]}`;
  return l.ticket ? `${l.ticket} deploy failed` : l.why;
};

export const deploysWidget = (
  loops: readonly Loop[],
  motions: readonly Motion[],
  m: Pick<Model, 'runs'>,
  view: TenantsView,
  now: Date
): StateWidget => {
  if (!m.runs && !ready(view))
    return unknown('deploys', DEPLOYS_LABELS, 'No data');
  // Every deploy loop is of the kind `deploy-failed`: a host's image, a tenant's own deploy, a ticket's targets
  const deploys = loops.filter((l) => l.kind === 'deploy-failed');
  const broken = deploys.filter((l) => l.group === 'broken');
  const watching = deploys.filter((l) => l.group === 'watching');
  const checking = (m.runs?.deploys ?? []).filter(
    (r) => parseDeploy(r.deploy)?.phase === 'checking'
  );
  const running = motions.filter((x) => x.kind === 'deploy');
  const moving = running.length + checking.length;
  const facts: Fact[] = [
    {
      label: 'broken',
      value: String(broken.length),
      tone: broken.length ? 'bad' : undefined
    },
    {
      label: 'watching',
      value: String(watching.length),
      tone: watching.length ? 'warn' : undefined
    },
    {
      label: 'in motion',
      value: String(moving),
      tone: moving ? 'motion' : undefined
    }
  ];
  const base = { part: 'deploys', facts, action: OPEN_DEPLOYS } as const;
  const loop = broken[0] ?? watching[0];
  if (loop)
    return {
      ...base,
      tone: broken.length ? 'bad' : 'warn',
      headline: deployHeadline(loop),
      since: loop.since === null ? null : Date.parse(loop.since),
      detail: loop.why
    };
  const motion = running[0];
  if (motion || checking.length)
    return {
      ...base,
      tone: 'motion',
      headline: motion?.label ?? `Checking ${checking[0]?.host}`,
      since: motion?.since ?? null,
      detail: motion
        ? `${motion.pr === undefined ? 'on main' : `PR #${motion.pr} merged`} · ${elapsed(now.getTime() - motion.since)}`
        : 'the new image is being checked'
    };
  // Without the tenants view the site loops are empty, which is not the same as all deployed
  if (!ready(view)) return unknown('deploys', DEPLOYS_LABELS, 'No data');
  return {
    ...base,
    action: null,
    tone: 'ok',
    headline: 'All deployed',
    since: null,
    detail: null
  };
};

// ---------- Database ----------

const DATABASE_LABELS = ['sessions', 'disk', 'backup'] as const;

export const databaseWidget = (view: TenantsView, now: Date): StateWidget => {
  const row = ready(view)?.shared?.row;
  if (!row?.db) return unknown('database', DATABASE_LABELS, 'No data');
  const { db, backup } = row;
  // Connections against the usable limit are what warns, so they show when both are known
  const sessions =
    db.connections !== null && db.limit !== null
      ? `${db.connections}/${db.limit}`
      : String(db.sessions);
  const failed = backup?.lastRun?.ok === false;
  const high =
    db.connections !== null &&
    db.limit !== null &&
    db.connections >= connectionsWarnAt(db.limit);
  const newestAt = backup?.newestAt ? Date.parse(backup.newestAt) : NaN;
  // A time that does not parse counts as no dump, as the `backup` problem reads it
  const missing = Boolean(backup) && !Number.isFinite(newestAt);
  const late =
    Number.isFinite(newestAt) &&
    (now.getTime() - newestAt) / 36e5 > BACKUP_STALE_HOURS;
  const lastRun = backup?.lastRun ?? null;
  const facts: Fact[] = [
    {
      label: 'sessions',
      value: sessions,
      tone: high ? 'warn' : undefined
    },
    {
      label: 'disk',
      value: db.sizeBytes === null ? NONE : bytes(db.sizeBytes)
    },
    {
      label: 'backup',
      value: lastRun
        ? `${utcClock(lastRun.at)} ${lastRun.ok ? 'ok' : 'failed'}`
        : NONE,
      tone: failed ? 'bad' : late || missing ? 'warn' : undefined
    }
  ];
  const base = { part: 'database', facts, action: null } as const;
  if (failed)
    return {
      ...base,
      tone: 'bad',
      headline: 'Backup failed',
      since: lastRun ? Date.parse(lastRun.at) : null,
      detail: lastRun?.error ?? 'the last backup run failed'
    };
  if (high)
    return {
      ...base,
      tone: 'warn',
      headline: 'Connections high',
      since: null,
      detail: `${db.connections} of ${db.limit} connections`
    };
  if (late)
    return {
      ...base,
      tone: 'warn',
      headline: 'Backup late',
      since: null,
      detail: `newest dump ${ageText((now.getTime() - newestAt) / 6e4)}`
    };
  if (missing)
    return {
      ...base,
      tone: 'warn',
      headline: 'No backup yet',
      since: null,
      detail: 'no database dump on the NUC'
    };
  return {
    ...base,
    tone: 'ok',
    headline: 'Healthy',
    since: null,
    detail: null
  };
};

// ---------- Sentry ----------

const SENTRY_LABELS = ['untriaged', 'in the queue', 'last event'] as const;

export const sentryWidget = (
  m: Pick<Model, 'sentry'>,
  view: TenantsView,
  now: Date
): StateWidget => {
  const inQueue = String(m.sentry.length);
  const v = ready(view);
  if (!v)
    return {
      ...unknown('sentry', SENTRY_LABELS, 'No data'),
      facts: [
        { label: 'untriaged', value: NONE },
        { label: 'in the queue', value: inQueue },
        { label: 'last event', value: NONE }
      ]
    };
  // A fresh issue is untriaged while no open `sentry` ticket carries its short id
  const triaged = new Set(m.sentry.map((s) => s.shortId));
  const untriaged = [...v.tenants, ...(v.shared ? [v.shared] : [])]
    .flatMap((t) => t.row.sentry?.fresh ?? [])
    .filter((i) => !triaged.has(i.shortId))
    .map((i) => ({ ...i, at: Date.parse(i.firstSeen) }))
    .sort((a, b) => b.at - a.at);
  const newest = untriaged[0] ?? null;
  const facts: Fact[] = [
    {
      label: 'untriaged',
      value: String(untriaged.length),
      tone: untriaged.length ? 'warn' : undefined
    },
    { label: 'in the queue', value: inQueue },
    {
      label: 'last event',
      value: newest ? ageText((now.getTime() - newest.at) / 6e4) : NONE
    }
  ];
  // An error spike can come from older issues, with nothing fresh: it warns here, never on Sites
  const spike = v.problems.find((p) => p.kind === 'errors');
  if (!untriaged.length && spike)
    return {
      part: 'sentry',
      tone: 'warn',
      headline: `Error spike · ${spike.row}`,
      facts,
      since: null,
      detail: spike.title,
      action: { kind: 'open', label: 'Open', page: 'sentry' }
    };
  return untriaged.length
    ? {
        part: 'sentry',
        tone: 'warn',
        headline: `${untriaged.length} untriaged`,
        facts,
        since: untriaged[untriaged.length - 1]?.at ?? null,
        detail: newest ? `${newest.shortId} · ${newest.title}` : null,
        action: { kind: 'open', label: 'Open', page: 'sentry' }
      }
    : {
        part: 'sentry',
        tone: 'ok',
        headline: 'Nothing new',
        facts,
        since: null,
        detail: null,
        action: null
      };
};

// ---------- Agent ----------

const AGENT_LABELS = ['step', 'host', 'time', 'limit', 'plan'] as const;

const pct = (w: PlanWindow | null): number | null =>
  w && !w.reset ? Math.round(w.used) : null;

export const agentWidget = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date
): AgentWidget => {
  const bars: AgentWidget['bars'] = {
    limit: m.limit,
    plan: [
      { kind: 'five_hour', pct: pct(m.plan.five_hour) },
      { kind: 'seven_day', pct: pct(m.plan.seven_day) }
    ]
  };
  if (!m.runs)
    return {
      ...unknown('agent', AGENT_LABELS, 'No data'),
      part: 'agent',
      bars
    };
  const s = m.session;
  const first = m.next.find(canStart);
  const ticket = s?.ticket ?? first?.ticket ?? null;
  const working = s?.state === 'alive' || s?.state === 'waiting';
  const stuck = m.stuck !== null && first !== undefined;
  const paused = m.limits.paused;
  const full = m.limit.max > 0 && m.limit.used >= m.limit.max;
  const progress = ticket ? details.get(ticket) : undefined;
  const run = m.runs.rows.find(
    (r) => r.finished === null && r.ticket === s?.ticket
  );
  const host = whereText(m).split(' on ')[1] ?? m.runs.host;
  const planText = bars.plan.map((p) => (p.pct === null ? NONE : `${p.pct} %`));
  const facts: Fact[] = [
    {
      label: 'step',
      value:
        working && progress && progress.steps > 0
          ? `step ${Math.min(progress.done + 1, progress.steps)} of ${progress.steps}`
          : NONE
    },
    { label: 'host', value: working ? host : NONE },
    {
      label: 'time',
      value: run ? elapsed(now.getTime() - Date.parse(run.started)) : NONE
    },
    {
      label: 'limit',
      value: `${m.limit.used}/${m.limit.max}`,
      tone: full ? 'warn' : undefined
    },
    { label: 'plan', value: planText.join(' · ') }
  ];
  const headline = stuck
    ? `Stuck · ${first?.ticket}`
    : working
      ? `Working${ticket ? ` · ${ticket}` : ''}`
      : paused
        ? 'Paused'
        : 'Idle';
  return {
    part: 'agent',
    tone: stuck ? 'bad' : paused || full ? 'warn' : 'ok',
    headline,
    facts,
    since: run ? Date.parse(run.started) : null,
    detail: stuck
      ? `polled for ${span(m.stuck ?? 0)} while work waits`
      : paused
        ? 'the queue is paused'
        : full
          ? `${m.limit.used} of ${m.limit.max} PRs in flight`
          : null,
    action: null,
    bars
  };
};

// ---------- Needs you ----------

export type NeedsKind = Exclude<WaitRow['kind'], 'ready to label'> | 'label';

/** The primary button a row offers; `target` is the ticket for a command the desk sends, else the URL to open */
export type NeedsAction = {
  kind:
    | 'merge'
    | 'approve'
    | 'approve-pr'
    | 'answer'
    | 'label'
    | 'rerun'
    | 'open'
    | 'apply-retry'
    | 'resend'
    | 'command-dismiss';
  label: string;
  target: string;
};

export type NeedsRow = {
  ticket: string;
  title: string;
  /** The line under the title */
  sub: string;
  kind: NeedsKind;
  /** How long it has waited, in ms; null without activity to tell */
  ageMs: number | null;
  action: NeedsAction;
  /** The quiet second button: Open for most rows; null when the primary is Open already */
  secondary: NeedsAction | null;
  /** The ticket's pull request; null without one */
  pr: PrRef | null;
  /** The open steps due before the merge, on a review row */
  before: readonly string[];
  /** What Snooze sends: the row's wait kind and the event it counts from; null for a row that cannot snooze */
  snooze: { kind: string; eventAt: string | null } | null;
  snoozed: boolean;
  /** What you did since the queue view was written; the row stays, muted, with this for its line and no buttons, and leaves every count. Null while it waits */
  settled: string | null;
  /** The gap or cleanup row's fix command and the tickets it covers; null for any other kind */
  gap: {
    command: string | null;
    tickets: WaitGap['tickets'];
  } | null;
};

const NEEDS_KIND: Record<WaitRow['kind'], NeedsKind> = {
  review: 'review',
  'hand-offs': 'hand-offs',
  request: 'request',
  question: 'question',
  plan: 'plan',
  'ready to label': 'label',
  approved: 'approved',
  gap: 'gap',
  cleanup: 'cleanup'
};

const needsAction = (r: WaitRow): NeedsAction => {
  const open = { kind: 'open', label: 'Open', target: r.url } as const;
  // A gate:rerun question or request whose checks failed: Rerun, which answers the question
  if (r.rerun !== null) return { kind: 'rerun', label: 'Rerun', target: r.id };
  switch (r.kind) {
    case 'review':
      // The ruleset wants your review on GitHub: that, not Merge, moves the row
      if (needsGithubApproval(r) && r.pr !== null)
        return {
          kind: 'approve-pr',
          label: 'Approve on GitHub',
          target: GH_PR + r.pr
        };
      // Steps before the merge, open blockers or a wait: Open, and the subline says why
      return mergesNow(r)
        ? { kind: 'merge', label: 'Merge', target: r.id }
        : open;
    case 'plan':
      return { kind: 'approve', label: 'Approve', target: r.url };
    case 'question':
      return { kind: 'answer', label: 'Answer', target: r.url };
    case 'ready to label':
      return { kind: 'label', label: 'agent:ready', target: r.id };
    case 'hand-offs':
    case 'request':
    case 'approved':
    case 'gap':
    case 'cleanup':
      return open;
  }
};

/** The line under a row's title: its PR and what holds it, its blockers, its wait, its count */
const needsSub = (r: WaitRow): string =>
  [
    r.pr !== null ? `PR #${r.pr}` : '',
    r.kind === 'review' && r.held !== null ? `held: ${r.held}` : '',
    r.kind === 'review' && r.approved ? 'approved on GitHub' : '',
    r.kind === 'review' && r.before.length > 0
      ? `${r.before.length} before merge`
      : '',
    r.blockers ? `after ${r.blockers}` : '',
    r.wait,
    r.kind === 'hand-offs' || r.kind === 'cleanup'
      ? `${r.count ?? 0} open`
      : '',
    r.gap?.what ?? ''
  ]
    .filter(Boolean)
    .join(' · ');

/** What waits on you, as the Waiting on you card orders it, with the button each row offers */
export const needsRows = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date
): NeedsRow[] => needsRowsOf(waitRows(m, details, now));

/** The Needs you rows of wait rows already worked out */
export const needsRowsOf = (waits: readonly WaitRow[]): NeedsRow[] =>
  waits.map((r) => {
    const action = needsAction(r);
    return {
      ticket: r.id,
      title: r.title,
      sub: needsSub(r),
      kind: NEEDS_KIND[r.kind],
      ageMs: r.age === null ? null : r.age * 6e4,
      action,
      // A rerun answers its gate:rerun question too (run.sh rerun_answer_pass), so it has no Answer
      secondary:
        action.kind === 'open'
          ? null
          : { kind: 'open', label: 'Open', target: r.url },
      pr: r.pr,
      before: r.before,
      snooze:
        r.kind === 'gap' || r.kind === 'cleanup'
          ? null
          : { kind: r.kind, eventAt: r.gateAt },
      snoozed: r.snoozed,
      settled: r.settled,
      gap: r.gap
        ? { command: fixCommand(r.gap.fix), tickets: r.gap.tickets }
        : null
    };
  });

// ---------- Activity ----------

export type ActivityRow = {
  at: number;
  who: 'agent' | 'you';
  ticket: string | null;
  text: string;
};

/** The Activity page's feed, newest first and cut to `limit`; the agent and the scheduler are `agent`, anyone else is you */
export const activityRows = (
  activity: ActivityPayload | null,
  limit: number
): ActivityRow[] =>
  (activity?.rows ?? [])
    .map((r): ActivityRow => ({
      at: runTime(r.when),
      who: r.actor === 'agent' || r.actor === 'scheduler' ? 'agent' : 'you',
      ticket: isTicketId(r.ticket) ? r.ticket : null,
      text: r.change.replace(/\*\*/g, '')
    }))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
