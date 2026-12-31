import {
  type Problem,
  SHARED_KEY,
  type TenantApp,
  type TenantDeploy,
  type TenantRow
} from '@codeware/shared/util/platform-problems';

import { type Item, appDown, items, sharedSha } from '../../tenants/actions';
import type { TenantEntry, TenantsView } from '../../tenants/status';
import { NONE } from '../format';
import { type Model, type SentryRow, agentState } from '../model';
import { type Detail, counterpartOf, landingOf, showsPage } from '../state';
import type { WatchEntry } from '../types';

import type { Loop, LoopGroup } from './loops';
import type { Page } from './nav';
import {
  type Motion,
  type StateWidget,
  type Tone,
  WIDGET_PART
} from './overview';
import {
  type DecideRow,
  type Digest,
  type FlightStage,
  sinceLabel
} from './overview-flow';
import type { StatusTone } from './queue';
import { motionsOn, moves, siteName } from './sites';

// The phone desk's data: the compact Overview, the progress lines and the Platform page, read from
// the same rows the desktop cards use. Pure.

/** One ticket the agent works on: its steps, the next one and its PR's checks */
export type PhoneProgress = {
  ticket: string;
  title: string;
  done: number;
  steps: number;
  next: string;
  ci: 'green' | 'running' | 'failing' | null;
  /** The ticket's Linear page */
  url: string;
  /** The first three steps not done, `Step n: <text>` */
  upNext: string[];
  /** The ticket's PR as the watch reads it; null without one */
  pr: PhoneProgressPr | null;
};

/** A working ticket's PR: its checks, Copilot, mergeability and unresolved review threads; null for what the watch does not carry */
export type PhoneProgressPr = {
  number: number;
  ci: 'green' | 'running' | 'failing' | null;
  copilot: 'requested' | 'reviewed' | 'none' | null;
  mergeable: 'mergeable' | 'conflicting' | 'checking' | null;
  threads: number | null;
};

/** Steps shown under "Up next" */
const UP_NEXT = 3;

const TONE: Record<Tone, StatusTone> = {
  ok: 'ok',
  motion: 'info',
  warn: 'warn',
  bad: 'bad',
  unknown: 'muted'
};

const ciOf = (e: WatchEntry | undefined): PhoneProgress['ci'] =>
  e === undefined || e.ci === null
    ? null
    : e.ci === 'SUCCESS'
      ? 'green'
      : e.ci === 'FAILURE' || e.ci === 'ERROR'
        ? 'failing'
        : 'running';

export const prOf = (e: WatchEntry | undefined): PhoneProgressPr | null => {
  if (e === undefined) return null;
  const conflicting =
    e.conflicting === true ||
    e.state === 'conflicting' ||
    e.mergeable === 'CONFLICTING';
  return {
    number: e.pr,
    ci: ciOf(e),
    copilot: e.copilot,
    mergeable: conflicting
      ? 'conflicting'
      : e.mergeable === 'MERGEABLE'
        ? 'mergeable'
        : e.mergeable === 'UNKNOWN' || e.conflicting === null
          ? 'checking'
          : null,
    threads: e.unresolved
  };
};

/** The first steps of the plan not done, as `Step n: <text>` */
const upNextOf = (d: Detail | undefined): string[] =>
  (d?.stepList ?? [])
    .map((s, n) => ({ ...s, n: n + 1 }))
    .filter((s) => s.mark !== 'done')
    .slice(0, UP_NEXT)
    .map((s) => (/^step\b/i.test(s.text) ? s.text : `Step ${s.n}: ${s.text}`));

/** The tickets the agent works on, with the steps of their plan */
export const phoneProgress = (
  m: Model,
  details: ReadonlyMap<string, Detail>
): PhoneProgress[] =>
  m.all
    .filter((i) => agentState(i) === 'working')
    .map((i) => {
      const d = details.get(i.id);
      const entry = m.watch.get(i.id)?.entry;
      return {
        ticket: i.id,
        title: i.title,
        done: d?.done ?? 0,
        steps: d?.steps ?? 0,
        next: d?.next ?? '',
        ci: ciOf(entry),
        url: i.url,
        upNext: upNextOf(d),
        pr: prOf(entry)
      };
    });

// ---------- The Platform page ----------

export type PlatformState = 'down' | 'degraded' | 'ok';

export type PlatformText = { text: string; tone: StatusTone };

/** One app of a site: its deploy, its health and the Sentry tickets of its tenant */
export type PlatformLine = {
  /** `<row key>:<app name>` */
  key: string;
  /** The tenant's slug, or `_shared` */
  row: string;
  name: string;
  /** The Fly app */
  app: string;
  kind: string;
  deploy: PlatformText;
  health: PlatformText;
  /** The open `sentry` tickets of the row */
  sentry: number;
  state: PlatformState;
  tone: StatusTone;
};

export type PhonePlatformPage =
  | { kind: 'loading' | 'empty' }
  | {
      kind: 'ready';
      lines: PlatformLine[];
      /** The lines whose state is ok */
      healthy: number;
      total: number;
      stale: boolean;
      ageMin: number | null;
    };

const STATE_TONE: Record<PlatformState, StatusTone> = {
  down: 'bad',
  degraded: 'warn',
  ok: 'ok'
};

const STATE_RANK: Record<PlatformState, number> = {
  down: 0,
  degraded: 1,
  ok: 2
};

const MOTION_WORD = { restart: 'Restarting', revert: 'Reverting' } as const;

/**
 * Whether the row's open deploy problem covers the app: the run's failed apps on the row name
 * it, or the run names none there (a shared job, or a run from before the per-app results) and
 * so the problem covers every app of the row
 */
const deployFailed = (
  problems: readonly Problem[],
  run: TenantDeploy | null,
  row: TenantRow,
  app: TenantApp
): boolean => {
  if (!problems.some((p) => p.kind === 'deploy' && p.row === row.key))
    return false;
  const failed = (run?.apps ?? []).filter(
    (a) => a.outcome === 'failed' && (a.row ?? SHARED_KEY) === row.key
  );
  return failed.length === 0 || failed.some((a) => a.app === app.app);
};

const lineOf = (
  entry: TenantEntry,
  app: TenantApp,
  problems: readonly Problem[],
  run: TenantDeploy | null,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PlatformLine => {
  const { row } = entry;
  const sha = sharedSha(app);
  const sha7 = sha === null ? null : sha.slice(0, 7);
  const failed = deployFailed(problems, run, row, app);
  const motion = motionsOn(row, motions).find((m) => moves(row, app, [m]));
  const deploy: PlatformText = failed
    ? { text: `Deploy failed ${sha7 ?? NONE}`, tone: 'bad' }
    : motion
      ? {
          text:
            motion.kind === 'deploy'
              ? `Deploying ${sha7 ?? NONE} → ${motion.sha ?? NONE}`
              : MOTION_WORD[motion.kind],
          tone: 'info'
        }
      : app.behind === true
        ? { text: `Behind ${sha7 ?? NONE}`, tone: 'warn' }
        : app.behind === false
          ? { text: `Current ${sha7 ?? NONE}`, tone: 'muted' }
          : { text: sha7 ?? NONE, tone: 'muted' };
  const h = app.health;
  const health: PlatformText =
    h === null
      ? { text: 'not read', tone: 'muted' }
      : !h.ok
        ? {
            text: `failing${h.status === null ? '' : ` · ${h.status}`}`,
            tone: 'bad'
          }
        : h.asleep
          ? { text: 'asleep', tone: 'muted' }
          : { text: h.ms === null ? 'ok' : `ok · ${h.ms} ms`, tone: 'ok' };
  // The tenant's, shown on each of its lines; it says nothing about this app, so it leaves the state alone
  const issues = sentry.filter((s) => s.tenant === row.key).length;
  const state: PlatformState =
    (appDown(app) && h?.asleep !== true) || failed
      ? 'down'
      : app.behind === true || h === null || motion !== undefined
        ? 'degraded'
        : 'ok';
  return {
    key: `${row.key}:${app.app}`,
    row: row.key,
    name: siteName(row),
    app: app.app,
    kind: app.kind,
    deploy,
    health,
    sentry: issues,
    state,
    tone: STATE_TONE[state]
  };
};

/** Whether the tenant rows' app is listed: a tenant's cms and headless apps, every app of the shared row */
const listed = (row: TenantRow, app: TenantApp): boolean =>
  row.key === SHARED_KEY || app.kind === 'cms' || app.kind === 'headless';

type Ready = Extract<TenantsView, { kind: 'ready' }>;

const entriesOf = (v: Ready): TenantEntry[] =>
  v.shared ? [...v.tenants, v.shared] : v.tenants;

const linesOf = (
  v: Ready,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PlatformLine[] =>
  entriesOf(v)
    .flatMap((entry) =>
      entry.row.apps
        .filter((a) => listed(entry.row, a))
        .map((a) =>
          lineOf(
            entry,
            a,
            v.problems,
            v.shared?.row.deploy ?? null,
            motions,
            sentry
          )
        )
    )
    .sort(
      (a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] ||
        Number(a.row === SHARED_KEY) - Number(b.row === SHARED_KEY) ||
        a.name.localeCompare(b.name) ||
        a.app.localeCompare(b.app)
    );

/** The Platform page: one line per app of a tenant (cms, headless) and of the shared row, down first */
export const phonePlatform = (
  tenants: TenantsView,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PhonePlatformPage => {
  if (tenants.kind !== 'ready') return { kind: tenants.kind };
  const lines = linesOf(tenants, motions, sentry);
  return {
    kind: 'ready',
    lines,
    healthy: lines.filter((l) => l.state === 'ok').length,
    total: lines.length,
    stale: tenants.stale,
    ageMin: tenants.ageMin
  };
};

/** A command of the sheet: the same item the Platform page's actions send */
export type PhoneTenantAction = Item;

/** What the sheet of one app line shows */
export type PhoneTenantSheet = {
  key: string;
  /** `<name> · <kind>` */
  title: string;
  app: string;
  /** Deploy, health and Sentry count, one line each */
  status: string[];
  tone: StatusTone;
  /** The row's open `sentry` tickets */
  issues: { id: string; shortId: string | null; title: string; url: string }[];
  /** Restart and Revert of this app, and the site gate; none for the shared row */
  actions: PhoneTenantAction[];
};

const GATE_TEXT: Record<string, string> = {
  'gate close': 'Close the site gate',
  'gate open': 'Open the site gate'
};

/** The sheet of the app line `lineKey`; null when the line is gone */
export const phoneTenantSheet = (
  tenants: TenantsView,
  lineKey: string,
  sentry: readonly SentryRow[],
  motions: readonly Motion[]
): PhoneTenantSheet | null => {
  if (tenants.kind !== 'ready') return null;
  const line = linesOf(tenants, motions, sentry).find((l) => l.key === lineKey);
  const row = entriesOf(tenants).find((e) => e.row.key === line?.row)?.row;
  if (!line || !row) return null;
  const { restarts, rollbacks, gates } = items(row);
  const mine = (i: Item) => i.id.endsWith(` ${line.app}`);
  return {
    key: line.key,
    title: `${line.name} · ${line.kind}`,
    app: line.app,
    status: [
      line.deploy.text,
      line.health.text,
      `${line.sentry} Sentry ${line.sentry === 1 ? 'issue' : 'issues'}`
    ],
    tone: line.tone,
    issues: sentry
      .filter((s) => s.tenant === row.key)
      .map((s) => ({
        id: s.id,
        shortId: s.shortId,
        title: s.title,
        url: s.url
      })),
    actions:
      row.key === SHARED_KEY
        ? []
        : [
            ...restarts.filter(mine),
            ...rollbacks.filter(mine),
            ...gates.map((g) => ({ ...g, text: GATE_TEXT[g.id] ?? g.text }))
          ]
  };
};

// ---------- The Overview, on the phone ----------

/** One state widget as a pill: its part's name, the tone and the headline, opening the phone page it belongs to */
export type PhonePill = {
  part: StateWidget['part'];
  title: string;
  tone: StatusTone;
  headline: string;
  /** The page on the phone, the Platform page for Sites and Deploys; null when the phone has none */
  page: Page | null;
};

/** The loops of one group, in the order the desktop lists them */
export type PhoneLoopGroup = {
  group: LoopGroup;
  title: string;
  loops: Loop[];
};

/** The phone's Overview: pills, loops by group, In flight as one line, the Decide rows and the digest to fold */
export type PhoneOverview = {
  pills: PhonePill[];
  /** The groups with a loop in them, broken first */
  loops: PhoneLoopGroup[];
  /** Every loop still open */
  loopCount: number;
  /** The stages that hold tickets as one line; null while the queue is not loaded */
  flight: string | null;
  decide: DecideRow[];
  digest: Digest;
  /** What the digest counts from: `last 24 h`, `yesterday 09:00`, … */
  since: string;
};

const PHONE_LOOP_GROUPS: readonly { id: LoopGroup; title: string }[] = [
  { id: 'broken', title: 'Broken' },
  { id: 'waiting', title: 'Waiting on you' },
  { id: 'watching', title: 'Watching' }
];

/** In flight as one line: `Ready 2 · Working 1`, or that nothing is in flight; null while the stages are not loaded */
export const flightLine = (
  stages: readonly FlightStage[] | null
): string | null => {
  if (stages === null) return null;
  // Done today is finished work, not in flight
  const held = stages.filter(
    (s) => s.stage !== 'done-today' && s.count !== null && s.count > 0
  );
  return held.length === 0
    ? 'Nothing in flight'
    : held.map((s) => `${s.title} ${s.count}`).join(' · ');
};

/** The Decide rows the phone can open: the Not ready deck (its Decide page), and any page the phone shows; Cinema and Refinement are desktop pages */
export const phoneDecides = (rows: readonly DecideRow[]): DecideRow[] =>
  rows.filter((r) =>
    r.link.page === 'queue'
      ? r.link.tab === 'not-ready'
      : showsPage(r.link.page, 'phone')
  );

/**
 * The Overview as the phone shows it, from what the desktop's Overview works out: the state
 * widgets, the open loops, the stages in flight, the Decide rows and the digest
 */
export const phoneOverview = (
  widgets: readonly StateWidget[],
  loops: readonly Loop[],
  stages: readonly FlightStage[] | null,
  decide: readonly DecideRow[],
  digest: Digest,
  now: Date
): PhoneOverview => ({
  pills: widgets.map((w) => {
    const part = WIDGET_PART[w.part];
    // A desktop page the phone has no counterpart of lands back on the Overview: no tap then
    const page = counterpartOf(part.page, 'phone');
    return {
      part: w.part,
      title: part.title,
      tone: TONE[w.tone],
      headline: w.headline,
      page: page === landingOf() ? null : page
    };
  }),
  loops: PHONE_LOOP_GROUPS.map((g) => ({
    group: g.id,
    title: g.title,
    loops: loops.filter((l) => l.group === g.id)
  })).filter((g) => g.loops.length > 0),
  loopCount: loops.length,
  flight: flightLine(stages),
  decide: phoneDecides(decide),
  digest,
  since: sinceLabel(digest, now)
});
