import { deskSha } from '../build-info';
import { type Issue, SENTRY_LABEL } from '../linear';
import type {
  ActivityPayload,
  GuardConfig,
  HostMetricRow,
  PlanUsageRow,
  RunsPayload,
  SessionRow,
  SnoozeRow,
  UsageHourRow
} from '../supabase';

import {
  type CommandRowLike,
  type Control,
  type ControlState,
  type PlatformCommandState,
  type PrCommandState,
  type Reported,
  applyRetryStates,
  askedPlanHold,
  controlStates,
  dismissedCommandIds,
  ideaCommandStates,
  platformCommandStates,
  prCommandStates,
  sentryDismissStates
} from './commands';
import {
  AGENT,
  GH_PR,
  HOST_DISK_FREE_MIN,
  HOST_LOAD_PER_CORE_MAX,
  HOST_MEM_USED_MAX,
  HOST_SWAP_GROWTH_BYTES,
  HOST_WINDOW_MIN,
  INSTALL_MINUTES,
  LIMIT,
  LINEAR_ISSUE,
  OTHER_REPOS,
  PLAN_HOLD_DEFAULTS,
  PLAN_PROJECT_AFTER,
  PLAN_RESET_DRIFT_MS,
  PLAN_STALE_MIN,
  PLAN_WARN_PCT,
  PLAN_WINDOW_H,
  ROLES,
  SHIP_DAYS,
  STALE_HOURS,
  STATES,
  STATUS_RANK,
  STUCK_MIN,
  isClosed,
  waitName
} from './constants';
import { ageText, dayKey, runTime } from './format';
import {
  type DismissedGap,
  dismissedGaps,
  dismissedIds,
  openGaps,
  openTree
} from './gaps';
import {
  type AgentPr,
  type HandBack,
  type HealthCheck,
  type HostEntry,
  type HostSessions,
  type PrActivity,
  type Problem,
  type Pulse,
  agentPrs,
  checkProblems,
  feed,
  handBack,
  health,
  hostHeartbeats,
  hostList,
  hostSessions,
  problems,
  pulse,
  sampleMinutes,
  sessionEnded,
  silentAfter,
  withParked,
  withWatch
} from './live';
import {
  type ApplyItem,
  byCreated,
  openApply,
  parseDeploy,
  parseWatch
} from './parsers';
import { reconcileView } from './reconcile';
import type { DeskData, DeskState, Detail } from './state';
import type {
  CardDetails,
  DevlogLast,
  DevlogNext,
  Job,
  NotReadyRow,
  NotifyDial,
  PlanHold,
  PrRef,
  QueueAfter,
  QueueBefore,
  QueueFree,
  QueueGap,
  QueueGuard,
  QueueLabel,
  QueueNext,
  QueueParked,
  QueueRenovate,
  QueueRequest,
  QueueSession,
  QueueTreeNode,
  QueueView,
  SentryVerdict,
  SessionState,
  SuggestNext,
  Suggested,
  WatchEntry
} from './types';
import { type HoldThresholds, liveMute } from './view/controls';

// The model: everything the renderers read, computed from the state. Nothing here touches the DOM.

export type Run = RunsPayload['rows'][number];

/** What the page needs of a ticket; a stub stands in for one the lists do not hold */
export type TicketRef = Pick<
  Issue,
  'id' | 'title' | 'url' | 'status' | 'completedAt'
> & {
  priority: Issue['priority'] | null;
  updatedAt: Issue['updatedAt'] | null;
};

export type Blocker = { ticket: string; pr: PrRef | null };

export type Slot = {
  ticket: string;
  pr: PrRef | null | undefined;
  why: string;
};

export type IdeaVerdict = 'discarded' | 'accepted' | 'to decide';

/** A running build against main's newest, both as `sha-<7 chars>` */
export type Behind = { runs: string; main: string };

/** What bounds the agent: PRs in flight, and a pause */
export type Limits = {
  /** Agent PRs in flight against the limit (the queue view's) */
  prs: { used: number; max: number };
  /** The queue is paused; false when unknown */
  paused: boolean;
  /** The usage gate holds a group of launches; null when nothing is held */
  hold: { group: 'all' | 'work' | 'background'; text: string } | null;
};

/** A control's state as the buttons show it: the commands' own, or a request still in flight */
export type ControlView = ControlState | { state: 'sending' };

/** The controls' state; null without a control token or a queue_state row */
export type ControlsModel = {
  /** The host commands go to: the one whose queue_state the desk reads */
  host: string;
  states: Record<Control, ControlView>;
  limit: { current: number | null; draft: number | null };
  /** The usage hold's thresholds as the gate reads them, the steppers' values, and whether the host read them from its file */
  hold: { current: HoldThresholds; draft: HoldThresholds; read: boolean };
  /** The host's dial, with a mute that has passed read as none */
  notify: { current: NotifyDial | undefined };
  paused: boolean;
  /** The session the queue view names, which an abandon is sent for; null without one */
  session: string | null;
  /** The abandon button asks to be pressed again */
  confirming: boolean;
};

/** The NUC at a glance: the verdict and the newest sample's shares */
export type NucBlock = {
  host: string;
  verdict: HostHealth['verdict'];
  ageMin: number;
  /** load1 / cores of the newest sample; the verdict keeps the 30-min load5 average */
  cpu: number;
  /** The container's memory against its limit when both cgroup figures are set, else the host's */
  memory: number;
  memorySource: 'container' | 'host';
  disk: number;
  /** A run is open now */
  busy: boolean;
  /** One line when the host rebooted by the network check, the watchdog or a hang within a day; else null */
  reboot: string | null;
};

export type CpuBand = { start: number; end: number; ticket: string | null };

/** The NUC's CPU over the last 24 hours against the scheduler's runs */
export type CpuDay = {
  /** The window in ms: now − 24 h, now */
  from: number;
  to: number;
  /** The host's samples in the window, cpu = load1 / cores, oldest first */
  points: { at: number; cpu: number }[];
  /** Runs over the window, from started to finished (an open run to now), clipped to the window, oldest first */
  bands: CpuBand[];
  /** Mean cpu of the points outside any band; null when there are none */
  idle: number | null;
  /** Mean cpu of the points inside a band; null when there are none */
  inRuns: number | null;
  /** The highest point, with the ticket of the band it falls in */
  peak: { at: number; cpu: number; ticket: string | null } | null;
};

/** A Mac session seen today; sessions carry no start time, so this is when it was last seen */
export type MacEntry = {
  id: string;
  kind: string;
  /** Last heartbeat in ms */
  lastSeen: number;
};

export type VersionState = {
  state: 'current' | 'behind' | 'unknown';
  /** What runs, as `sha-<7>`; null when unknown */
  runs: string | null;
  /** Main's newest build, as `sha-<7>`; null when unknown */
  main: string | null;
};

export type Versions = {
  /** The NUC image (container job) against agent-host-image.yml's newest build */
  image: VersionState;
  /** This desk's build against its workflow's newest: desk.yml on the Mac, desk-image.yml on the web */
  desk: VersionState;
  /** The installed scripts against origin/main, as the Job line says */
  install: Job['install'] | null;
};

/** A next item the scheduler can start: an open blocker holds the others */
export const canStart = (x: QueueNext): boolean =>
  x.waitsFor?.kind !== 'blocker';

export type Model = {
  all: Issue[];
  /** The open `sentry` tickets; they never count toward what waits on you or the limit */
  sentry: SentryRow[];
  /** The Done or Canceled `sentry` tickets, newest closed first; the Sentry section does not list them */
  sentryClosed: SentryClosed[];
  runs: RunsPayload | null;
  v: QueueView | null;
  get: (id: string) => TicketRef;
  before: QueueBefore[];
  plans: QueueBefore[];
  questions: QueueBefore[];
  /** Sub-issues ready to label `agent:ready`; they wait on you but do not count toward the limit */
  toLabel: QueueLabel[];
  after: QueueAfter[];
  /** Open PRs in merge order */
  prs: QueueAfter[];
  /** Open blockers of every open PR, plan and question */
  blockers: Map<string, Blocker[]>;
  /** The open PRs' part of `blockers` */
  prBlockers: Map<string, Blocker[]>;
  /** Answered plans held by blockers still open in Linear */
  heldApprovals: { ticket: string; blockers: Blocker[] }[];
  /** Open PRs whose ticket is parked on a wait (review fixes on CI); kept out of `parked` and `next` */
  prWaits: Map<string, QueueParked>;
  handoffs: QueueAfter[];
  /** What the agent asked you to do, as the queue view holds it */
  requests: QueueRequest[];
  /** The open tickets nobody has labelled for the agent, for the Not ready deck; none on an older view */
  notReady: NotReadyRow[];
  /** The Details fold's data per open agent-labelled ticket, from the queue view; none on an older view */
  details: ReadonlyMap<string, CardDetails>;
  /** The apply list of each ticket in `handoffs`, every item in its state */
  apply: Map<string, ApplyItem[]>;
  /** Open hand-off items plus open apply items */
  handoffItems: number;
  next: QueueNext[];
  parked: QueueParked[];
  /** Every live session the queue view lists, newest first; none on an older view */
  liveSessions: QueueSession[];
  /** Renovate PRs that fail, conflict with main or are tended by a ticket, sorted by PR */
  renovate: QueueRenovate[];
  /** The audit's gaps: tickets stuck in a state only a person or a session can resolve */
  gaps: QueueGap[];
  /** The audit's real gaps a dismissal names, newest dismissal first; they are in none of the gap counts */
  dismissedGaps: DismissedGap[];
  /** The queue's tree of root tickets and their children, as the scheduler builds it */
  tree: QueueTreeNode[];
  /** Child -> parent, for every ticket the tree holds under another */
  parentOf: ReadonlyMap<string, string>;
  held: { tickets: string[]; free: QueueFree[] };
  limit: { used: number; max: number };
  limits: Limits;
  controls: ControlsModel | null;
  slots: Slot[];
  session: SessionState | null;
  /** Minutes a session has polled while the queue had work for it, once that passes STUCK_MIN */
  stuck: number | null;
  runProblems: Run[];
  /** The newest run of the last 24 hours when it ended on the session limit; the queue is held until it resets */
  runLimited: Run | null;
  /** Hours since the last run; null without one */
  lastRunAge: number | null;
  staleHours: number;
  schedulerStale: boolean;
  installStale: boolean;
  /** The NUC's image against main's newest image build; null when current or either side is unknown */
  imageBehind: Behind | null;
  /** This desk against main's newest desk build; null when current, a local build, or main's is unknown */
  deskBehind: Behind | null;
  ideasPending: Issue[];
  ideasAccepted: Issue[];
  ideasDiscarded: Issue[];
  suggested: Suggested | null;
  devlog: { last: DevlogLast | null; next: DevlogNext | null };
  suggest: { next: SuggestNext | null };
  /** The scheduler's next run in ms; null without a last run */
  nextRun: number | null;
  /** The scheduler's interval in minutes; the fallback interval while live */
  runMinutes: number;
  /** The listener wakes the scheduler on events */
  live: boolean;
  /** Minutes since the activity table was updated; null without one */
  activityAge: number | null;
  /** Activity events in the last 24 hours */
  activityDay: number;
  /** The queue host's load; null without a sample */
  host: HostHealth | null;
  /** The NUC block; null without a sample */
  nuc: NucBlock | null;
  /** The NUC's CPU over the last 24 hours with the runs; null without a sample */
  cpuDay: CpuDay | null;
  /** The Mac's sessions seen since local midnight, oldest first */
  macToday: MacEntry[];
  /** What runs against what main built */
  versions: Versions;
  /** This desk is the web one, served by the NUC, not the Mac app */
  web: boolean;
  /** The plan's two usage windows; null per window without a sample */
  plan: PlanUsage;
  /** What the hours cost, by hour and by role */
  burn: UsageBurn;
  /** What the hours cost, by what the work was for */
  usageKinds: UsageKinds;
  /** The usage hold's thresholds; null when the host reports none */
  planHold: PlanHold | null;
  /** The scheduler's runs since local midnight */
  runsToday: RunsToday;
  /** The last 24 hours of activity by who acted */
  activityBy: ActivityBy;
  /** Ticket id -> minutes since the newest gate event of each item waiting on you */
  waitAge: Map<string, number>;
  /** Ticket id -> ISO time of the event waitAge counts from; the time a snooze compares against */
  gateAt: Map<string, string>;
  /** Ticket id -> the kind of its newest gate comment (`rerun`, `question`, …), when the comment is tagged */
  gateKinds: Map<string, string>;
  /** Every snoozed ticket, by ticket */
  snoozes: readonly SnoozeRow[];
  /** What the queue view says of the merge guard; null on a view without it */
  guard: QueueGuard | null;
  /** The guard's live rows (the desk's holds, its area levels); null before they load */
  guardRows: GuardConfig | null;
  /** Ticket id -> the host that watches its PR and what that host's watch.json says */
  watch: Map<string, WatchRef>;
  /** `prCommandKey` -> where a ticket's Copilot or Merge command stands */
  prCommands: Map<string, PrCommandState>;
  /** `platformCommandKey` -> where an app's restart or a tenant's gate command stands */
  platformCommands: Map<string, PlatformCommandState>;
  /** Ticket -> where its Retry apply command stands */
  applyRetries: Map<string, PrCommandState>;
  /** Ids of the refused `desk_commands` rows a person dismissed */
  dismissedCommands: ReadonlySet<number>;
  /** Idea ticket -> where its Yes or No command stands */
  ideaCommands: Map<string, PrCommandState>;
  /** A Sentry ticket's newest Dismiss command, by ticket */
  sentryDismissals: Map<string, PrCommandState>;
  /** The agent's PRs as GitHub last told, newest first */
  agentPrs: AgentPr[];
  /** Ticket -> when a person answered its question or plan; the queue view still lists it until the host's next snapshot */
  answered: ReadonlyMap<string, string>;
  /** When the queue view was written, in ms; null without one */
  viewAt: number | null;
  /** Live sessions per host, newest first */
  hostSessions: HostSessions[];
  /** Every known host with its live sessions, live hosts first; an idle host has none */
  hosts: HostEntry[];
  /** The Mac's hand-back to the NUC */
  handBack: HandBack;
  /** The newest live event; null before any */
  pulse: Pulse | null;
  /** The newest event of each live table, newest first */
  feed: Pulse[];
  problems: Problem[];
  health: HealthCheck[];
};

/** A ticket's watch entry with the host whose scheduler wrote it, the host a PR command goes to */
export type WatchRef = { host: string; entry: WatchEntry };

/** Every ticket's watch entry from the hosts' rows; when two hosts carry a ticket the newer row's wins */
export const watchByTicket = (
  watches: RunsPayload['watches']
): Map<string, WatchRef> => {
  const byTicket = new Map<string, WatchRef>();
  const oldestFirst = [...watches].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at)
  );
  for (const { host, watch } of oldestFirst)
    for (const [ticket, entry] of parseWatch(watch))
      byTicket.set(ticket, { host, entry });
  return byTicket;
};

export type RunsToday = {
  count: number;
  /** Median of finished runs, in ms; null without one */
  medianMs: number | null;
  failed: number;
};

export type ActivityBy = { agent: number; human: number };

const rankOf = (i: Pick<Issue, 'priority'>): number => i.priority.value || 5;
const statusOf = (i: Pick<Issue, 'statusType'>): number =>
  STATUS_RANK.get(i.statusType) ?? 4;

export const byQueue = (
  a: Pick<Issue, 'statusType' | 'priority' | 'createdAt'>,
  b: Pick<Issue, 'statusType' | 'priority' | 'createdAt'>
): number =>
  statusOf(a) - statusOf(b) ||
  rankOf(a) - rankOf(b) ||
  a.createdAt.localeCompare(b.createdAt);

/** The ticket's Agent state: `working` for `agent:working`; null without an Agent label */
export const agentState = (i: Pick<Issue, 'labels'>): string | null =>
  i.labels.find((l) => AGENT.includes(l))?.slice(6) || null;

/** A ticket the triage-sentry run filed */
export const isSentry = (i: Pick<Issue, 'labels'>): boolean =>
  i.labels.includes(SENTRY_LABEL);

const isOtherRepo = (i: Pick<Issue, 'labels'>): boolean =>
  i.labels.some((l) => OTHER_REPOS.includes(l));

/** Open tickets of this repo in the agent's order */
export const openIssues = (data: DeskData): Issue[] => {
  const seen = new Map<string, Issue>();
  for (const s of STATES)
    for (const i of data.buckets.get(s) ?? []) {
      if (isClosed(i.statusType) || isOtherRepo(i)) continue;
      seen.set(i.id, i);
    }
  return [...seen.values()].sort(byQueue);
};

/** The Sentry short id a ticket title starts with, e.g. `CMS-2Z`; null when it does not start with one */
const sentryShortIdOf = (title: string): string | null =>
  /^([A-Z0-9]+(?:-[A-Z0-9]+)+):\s/.exec(title)?.[1] ?? null;

/** A closed `sentry` ticket: how a Sentry issue that came back finds the ticket that was closed on it */
export type SentryClosed = {
  id: string;
  title: string;
  url: string;
  shortId: string;
  /** How it closed */
  outcome: 'Done' | 'Canceled';
};

/** The Done or Canceled `sentry` tickets that name a Sentry issue, newest closed first (`completedAt ?? canceledAt`) */
export const sentryClosedTickets = (
  closed: readonly Issue[] | null
): SentryClosed[] =>
  (closed ?? [])
    .filter(isSentry)
    .flatMap((i) => {
      const shortId = sentryShortIdOf(i.title);
      const at = i.completedAt ?? i.canceledAt ?? i.updatedAt;
      return shortId &&
        (i.statusType === 'completed' || i.statusType === 'canceled')
        ? [
            {
              ticket: {
                id: i.id,
                title: i.title,
                url: i.url,
                shortId,
                outcome: i.statusType === 'completed' ? 'Done' : 'Canceled'
              } satisfies SentryClosed,
              at
            }
          ]
        : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((x) => x.ticket);

/** An open `sentry` ticket as the Sentry section lists it; it waits on nothing the queue counts */
export type SentryRow = {
  id: string;
  title: string;
  url: string;
  /** The Sentry short id the title starts with, e.g. `CMS-2Z` */
  shortId: string | null;
  /** `unread`: the ticket is read but its verdict line does not parse; null: the ticket is not read yet */
  verdict: SentryVerdict | 'unread' | null;
  release: string | null;
  tenant: string | null;
  sentryUrl: string | null;
  /** The ticket's Agent state, e.g. `ready`; null without an Agent label */
  agent: string | null;
  /** Snoozed until Sentry sees the issue again: a snooze row of kind `sentry` holds a ticket with no Agent label */
  snoozed: boolean;
  /** What is left to do about it */
  todo: string;
};

const SENTRY_TODO: Record<SentryVerdict | 'unread', string> = {
  bug: 'Ready it (agent:ready) or cancel it',
  transient:
    'Resolve it in Sentry if you agree, then cancel the ticket; if not, ready it',
  noise: 'Resolve it in Sentry, then cancel the ticket',
  unread: "Open the ticket: its verdict doesn't read"
};

// Bugs first, then what to look at, then what is only to resolve
const SENTRY_ORDER: readonly SentryRow['verdict'][] = [
  'bug',
  'unread',
  null,
  'transient',
  'noise'
];

/** The open `sentry` tickets with the report the triage run wrote into each; a ticket without a detail yet is still being read */
export const sentryTriage = (
  issues: Issue[],
  details: ReadonlyMap<string, Detail>,
  /** Whether the ticket's last read failed, so a row with no detail says so rather than read on forever */
  failed: (id: string) => boolean = () => false,
  snoozes: readonly SnoozeRow[] = []
): SentryRow[] =>
  issues
    .filter(isSentry)
    .map((i) => {
      const detail = details.get(i.id);
      const verdict: SentryRow['verdict'] = detail
        ? (detail.sentry?.verdict ?? 'unread')
        : null;
      const agent = agentState(i);
      return {
        row: {
          id: i.id,
          title: i.title,
          url: i.url,
          shortId: sentryShortIdOf(i.title),
          verdict,
          release: detail?.sentry?.release ?? null,
          tenant: detail?.sentry?.tenant ?? null,
          sentryUrl: detail?.sentry?.url ?? null,
          agent,
          snoozed:
            agent === null &&
            snoozes.some((s) => s.ticket === i.id && s.kind === 'sentry'),
          todo: agent
            ? `agent:${agent}`
            : verdict
              ? SENTRY_TODO[verdict]
              : failed(i.id)
                ? "Couldn't read the ticket: open it"
                : 'Reading the ticket…'
        },
        createdAt: i.createdAt
      };
    })
    .sort(
      (a, b) =>
        SENTRY_ORDER.indexOf(a.row.verdict) -
          SENTRY_ORDER.indexOf(b.row.verdict) ||
        a.createdAt.localeCompare(b.createdAt)
    )
    .map((x) => x.row);

export const ideaVerdict = (i: Issue): IdeaVerdict =>
  i.statusType === 'canceled'
    ? 'discarded'
    : agentState(i) ||
        i.statusType === 'completed' ||
        i.statusType === 'duplicate'
      ? 'accepted'
      : 'to decide';

/** Titles and links for the ids the queue view names: open tickets, then the recently closed */
export const issueIndex = (
  data: Pick<DeskData, 'done' | 'closed' | 'buckets'>
): Map<string, Issue> => {
  const map = new Map<string, Issue>();
  for (const i of data.done?.issues ?? []) map.set(i.id, i);
  for (const i of data.closed ?? []) map.set(i.id, i);
  for (const s of STATES)
    for (const i of data.buckets.get(s) ?? []) map.set(i.id, i);
  return map;
};

const stub = (id: string): TicketRef => ({
  id,
  title: '',
  url: LINEAR_ISSUE + id,
  status: '',
  completedAt: null,
  priority: null,
  updatedAt: null
});

/** Blockers before the PRs they block, otherwise the queue view's order; a cycle is cut where it closes */
export const mergeOrder = <T extends { ticket: string }>(
  prs: readonly T[],
  blockersOf: (ticket: string) => readonly string[]
): T[] => {
  const byTicket = new Map(prs.map((x) => [x.ticket, x]));
  const placed = new Set<string>();
  const out: T[] = [];
  const visit = (x: T, path: Set<string>): void => {
    if (placed.has(x.ticket) || path.has(x.ticket)) return;
    path.add(x.ticket);
    for (const b of blockersOf(x.ticket)) {
      const blocker = byTicket.get(b);
      if (blocker) visit(blocker, path);
    }
    path.delete(x.ticket);
    placed.add(x.ticket);
    out.push(x);
  };
  for (const x of prs) visit(x, new Set());
  return out;
};

/** The ticket's PR: the one the queue view knows, else the one attached in Linear */
export const prOf = (
  details: ReadonlyMap<string, Detail>,
  id: string,
  known?: PrRef | null
): PrRef | null => known || details.get(id)?.pr || null;

/** Whether the activity data is flagged missing; the payload does not carry the flag today, so this reads false until it does */
export const activityMissing = (activity: ActivityPayload): boolean =>
  'missing' in activity && Boolean(activity.missing);

/** A run that ended on the plan's session limit: not a problem, but the queue is held, so amber */
export const isLimited = (outcome: string): boolean => outcome === 'limited';

export const isProblem = (outcome: string): boolean =>
  !/^(idle|running|paused|planned( [A-Z]+-\d+)?|launched|answered|implemented|untried|interrupted|stopped|limited|auto-merge|suggested( [A-Z]+-\d+)?|drafted( \S+)?|triaged|nothing|skip)$/.test(
    outcome
  );

/** The scheduler's next run: the last run plus whole intervals. Sleep shifts launchd's grid, hence "about". */
const nextRunOf = (
  runs: RunsPayload | null,
  minutes: number,
  now: Date
): number | null => {
  const last = runs?.last;
  if (!last) return null;
  const step = minutes * 6e4;
  const at = now.getTime();
  let t = runTime(last.when) + step;
  if (t < at) t += Math.ceil((at - t) / step) * step;
  return t;
};

/** What one sample says, as shares of what the host has; load is per core and can pass 1 */
export type HostFigures = {
  load: number;
  mem: number;
  swap: number;
  disk: number;
  /** The container's memory against its limit; null without a limit */
  container: number | null;
};

export type HostProblem = 'load' | 'memory' | 'swap' | 'disk';

export type HostHealth = {
  host: string;
  /** `stale`: the newest sample is older than `silentMin`, so the figures are history */
  verdict: 'ok' | 'bad' | 'stale';
  problems: HostProblem[];
  latest: HostMetricRow;
  /** Minutes since the newest sample */
  ageMin: number;
  /** Minutes between samples, as their spacing says */
  intervalMin: number;
  /** Minutes without a sample after which the host is silent: HOST_STALE_SAMPLES intervals */
  silentMin: number;
  figures: HostFigures;
  /** Averages over the HOST_WINDOW_MIN before the newest sample */
  average: HostFigures;
  swapGrowing: boolean;
  /** The host's samples, oldest first */
  series: HostMetricRow[];
};

const share = (part: number, whole: number): number =>
  whole > 0 ? part / whole : 0;

const mean = (xs: readonly number[]): number =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

const swapUsed = (r: HostMetricRow): number => r.swap_total - r.swap_free;

/** Load is the 5-minute average, which a sample every 10 minutes does not alias the way the 1-minute one would */
export const hostFigures = (r: HostMetricRow): HostFigures => ({
  load: share(r.load5, r.cores),
  mem: share(r.mem_total - r.mem_available, r.mem_total),
  swap: share(swapUsed(r), r.swap_total),
  disk: share(r.disk_total - r.disk_free, r.disk_total),
  container:
    r.cgroup_mem_current !== null && r.cgroup_mem_max !== null
      ? share(r.cgroup_mem_current, r.cgroup_mem_max)
      : null
});

const averageFigures = (all: readonly HostFigures[]): HostFigures => {
  const containers = all.flatMap((f) =>
    f.container === null ? [] : [f.container]
  );
  return {
    load: mean(all.map((f) => f.load)),
    mem: mean(all.map((f) => f.mem)),
    swap: mean(all.map((f) => f.swap)),
    disk: mean(all.map((f) => f.disk)),
    container: containers.length ? mean(containers) : null
  };
};

/** The host with the newest sample: its latest figures, 30-minute averages and verdict; null without samples */
export const hostHealth = (
  rows: readonly HostMetricRow[] | null,
  now: Date
): HostHealth | null => {
  const all = rows ?? [];
  const at = (r: HostMetricRow): number => Date.parse(r.at);
  const newestRow = all.reduce<HostMetricRow | null>(
    (a, b) => (a && at(a) >= at(b) ? a : b),
    null
  );
  if (!newestRow) return null;
  const series = all
    .filter((r) => r.host === newestRow.host)
    .sort((a, b) => at(a) - at(b));
  const latest = series[series.length - 1];
  const recent = series.filter(
    (r) => at(r) >= at(latest) - HOST_WINDOW_MIN * 6e4
  );
  const figures = hostFigures(latest);
  const average = averageFigures(recent.map(hostFigures));
  const swapGrowing =
    swapUsed(latest) > 0 &&
    swapUsed(latest) - swapUsed(recent[0]) > HOST_SWAP_GROWTH_BYTES;
  const problems: HostProblem[] = [];
  if (average.load > HOST_LOAD_PER_CORE_MAX) problems.push('load');
  if (figures.mem > HOST_MEM_USED_MAX) problems.push('memory');
  if (swapGrowing) problems.push('swap');
  if (share(latest.disk_free, latest.disk_total) < HOST_DISK_FREE_MIN)
    problems.push('disk');
  const ageMin = (now.getTime() - at(latest)) / 6e4;
  // Observed rather than assumed, so a NUC still on the old 10-minute sampler is not silent between samples
  const intervalMin = sampleMinutes(series);
  const silentMin = silentAfter(intervalMin);
  return {
    host: latest.host,
    verdict: ageMin > silentMin ? 'stale' : problems.length ? 'bad' : 'ok',
    problems,
    latest,
    ageMin,
    intervalMin,
    silentMin,
    figures,
    average,
    swapGrowing,
    series
  };
};

const DAY_MS = 864e5;

const REBOOT_TEXT: Record<string, string> = {
  network: 'Rebooted by the network check',
  watchdog: 'Reset by the hardware watchdog',
  unclean: 'Rebooted after a hang or power cut'
};

/** The boot report of a sample as a line while it is news; null for a clean or unknown boot, an old one, or a row without the report */
export const rebootNote = (
  r: Pick<HostMetricRow, 'boot_at' | 'boot_reason'>,
  now: Date
): string | null => {
  // A sample from before the columns lacks them rather than holding null
  const reason = r.boot_reason ?? null;
  const bootAt = r.boot_at ?? null;
  if (reason === null || bootAt === null) return null;
  const text = REBOOT_TEXT[reason];
  const ago = now.getTime() - Date.parse(bootAt);
  if (text === undefined || !(ago <= DAY_MS)) return null;
  return `${text} ${ageText(ago / 6e4)}`;
};

/** A sample's CPU: the 1-minute load per core, which can pass 1 */
const cpuOf = (r: HostMetricRow): number => share(r.load1, r.cores);

/** The NUC's newest sample as shares, with whether a run is open now; the verdict stays the host's */
export const nucBlock = (
  host: HostHealth,
  rows: readonly Run[],
  now: Date
): NucBlock => {
  const r = host.latest;
  const container = r.cgroup_mem_current !== null && r.cgroup_mem_max !== null;
  return {
    host: host.host,
    verdict: host.verdict,
    ageMin: host.ageMin,
    cpu: cpuOf(r),
    memory: container
      ? share(r.cgroup_mem_current ?? 0, r.cgroup_mem_max ?? 0)
      : share(r.mem_total - r.mem_available, r.mem_total),
    memorySource: container ? 'container' : 'host',
    disk: share(r.disk_total - r.disk_free, r.disk_total),
    busy: rows.some(
      (x) =>
        x.finished === null && now.getTime() - Date.parse(x.started) <= DAY_MS
    ),
    reboot: rebootNote(r, now)
  };
};

/** The last 24 hours of the NUC's CPU, with the runs as bands behind it */
export const cpuDay = (
  series: readonly HostMetricRow[],
  rows: readonly Run[],
  now: Date
): CpuDay => {
  const to = now.getTime();
  const from = to - DAY_MS;
  const points = series
    .map((r) => ({ at: Date.parse(r.at), cpu: cpuOf(r) }))
    .filter((p) => p.at >= from && p.at <= to)
    .sort((a, b) => a.at - b.at);
  const bands = rows
    .flatMap((r): CpuBand[] => {
      const start = Date.parse(r.started);
      if (Number.isNaN(start)) return [];
      const stop = r.finished === null ? to : Date.parse(r.finished);
      const end = Number.isNaN(stop) ? to : stop;
      if (end < from || start > to) return [];
      return [
        {
          start: Math.max(start, from),
          end: Math.min(end, to),
          ticket: r.ticket || null
        }
      ];
    })
    .sort((a, b) => a.start - b.start);
  const bandAt = (at: number): CpuBand | undefined =>
    bands.find((b) => at >= b.start && at <= b.end);
  const meanOrNull = (xs: readonly number[]): number | null =>
    xs.length ? mean(xs) : null;
  const peak = points.reduce<(typeof points)[number] | null>(
    (a, b) => (a && a.cpu >= b.cpu ? a : b),
    null
  );
  return {
    from,
    to,
    points,
    bands,
    idle: meanOrNull(points.filter((p) => !bandAt(p.at)).map((p) => p.cpu)),
    inRuns: meanOrNull(points.filter((p) => bandAt(p.at)).map((p) => p.cpu)),
    peak: peak ? { ...peak, ticket: bandAt(peak.at)?.ticket ?? null } : null
  };
};

/**
 * The Mac's sessions seen since local midnight, oldest first. The Mac is the hand-back's
 * host, else any host but the NUC (the sampled host, else the one that launches implementing sessions).
 */
export const macToday = (
  rows: readonly SessionRow[] | null,
  nucHost: string | null,
  handBackHost: string | null,
  now: Date
): MacEntry[] => {
  const all = rows ?? [];
  const nuc = nucHost ?? all.find((r) => r.kind === 'implement')?.host ?? null;
  const mac = handBackHost ?? all.find((r) => r.host !== nuc)?.host ?? null;
  if (!mac) return [];
  const midnight = new Date(now.getTime());
  midnight.setHours(0, 0, 0, 0);
  return all
    .filter((r) => r.host === mac)
    .map((r) => ({ id: r.id, kind: r.kind, lastSeen: Date.parse(r.last_seen) }))
    .filter((e) => e.lastSeen >= midnight.getTime())
    .sort((a, b) => a.lastSeen - b.lastSeen);
};

const sha7 = (sha: string): string => sha.replace(/^sha-/, '').slice(0, 7);

const versionState = (
  runs: string | null,
  main: string | null
): VersionState => ({
  state:
    runs && main
      ? sha7(runs) === sha7(main)
        ? 'current'
        : 'behind'
      : 'unknown',
  runs,
  main
});

/** The image, the desk and the scripts against what main built; `unknown` when either side is */
export const versions = (
  job: Job | null,
  main: RunsPayload['main'] | null,
  desk: string | null,
  web = false
): Versions => ({
  image: versionState(
    job?.host === 'container' && job.rev ? job.rev : null,
    main?.image ? 'sha-' + main.image.slice(0, 7) : null
  ),
  desk: versionState(
    desk ? 'sha-' + desk.slice(0, 7) : null,
    (web ? main?.deskWeb : main?.desk)
      ? 'sha-' + (web ? main?.deskWeb : main?.desk)?.slice(0, 7)
      : null
  ),
  install: job?.install ?? null
});

export type PlanKind = keyof typeof PLAN_WINDOW_H;

/** A window whose reset has passed carries no usage: the next sample starts the new one */
export type PlanWindow =
  | { kind: PlanKind; reset: true; resetsAt: Date }
  | {
      kind: PlanKind;
      reset: false;
      resetsAt: Date;
      /** The window's start: its reset minus PLAN_WINDOW_H */
      start: Date;
      /** Percent used at the newest sample */
      used: number;
      sampledAt: Date;
      /** Percent per hour since the window started */
      rate: number;
      /** Percent at the reset if the rate holds, from the newest sample */
      projected: number;
      /** When the rate uses the plan up; null when it does not before the reset */
      runsOutAt: Date | null;
      /** Minutes since the newest sample */
      ageMin: number;
      /** `stale`: older than PLAN_STALE_MIN, so the figure is history */
      stale: boolean;
      verdict: 'ok' | 'warn' | 'bad';
    };

export type PlanUsage = Record<PlanKind, PlanWindow | null>;

/** Too early in the window for the rate to say much, so no projection counts yet */
const earlyInWindow = (kind: PlanKind, startMs: number, sampledMs: number) =>
  sampledMs - startMs < PLAN_PROJECT_AFTER * PLAN_WINDOW_H[kind] * 36e5;

/** Whether a window's projection counts, as the verdict reads it */
export const projectionCounts = (
  w: Extract<PlanWindow, { reset: false }>
): boolean => !earlyInWindow(w.kind, w.start.getTime(), w.sampledAt.getTime());

const planWindow = (
  kind: PlanKind,
  rows: readonly PlanUsageRow[],
  now: Date
): PlanWindow | null => {
  const ofKind = rows.filter((r) => r.kind === kind);
  if (!ofKind.length) return null;
  const resetsMs = Math.max(...ofKind.map((r) => Date.parse(r.resets_at)));
  const resetsAt = new Date(resetsMs);
  if (resetsMs <= now.getTime()) return { kind, reset: true, resetsAt };
  // A reset time that drifts a little between samples is still the same window
  const latest = ofKind
    .filter((r) => resetsMs - Date.parse(r.resets_at) < PLAN_RESET_DRIFT_MS)
    .reduce((a, b) =>
      Date.parse(a.sampled_at) >= Date.parse(b.sampled_at) ? a : b
    );
  const sampledMs = Date.parse(latest.sampled_at);
  const startMs = resetsMs - PLAN_WINDOW_H[kind] * 36e5;
  const used = latest.used_percentage;
  const elapsedH = Math.max(0.1, (sampledMs - startMs) / 36e5);
  const rate = used / elapsedH;
  const projected = used + rate * Math.max(0, (resetsMs - sampledMs) / 36e5);
  const ageMin = (now.getTime() - sampledMs) / 6e4;
  const early = earlyInWindow(kind, startMs, sampledMs);
  return {
    kind,
    reset: false,
    resetsAt,
    start: new Date(startMs),
    used,
    sampledAt: new Date(sampledMs),
    rate,
    projected,
    runsOutAt:
      !early && rate > 0 && projected >= 100
        ? new Date(startMs + (100 / rate) * 36e5)
        : null,
    ageMin,
    stale: ageMin > PLAN_STALE_MIN,
    verdict:
      used >= 100 ? 'bad' : !early && projected >= PLAN_WARN_PCT ? 'warn' : 'ok'
  };
};

/** Each window as the newest sample of its newest reset time says, with a straight-line projection to the reset */
export const planUsage = (
  rows: readonly PlanUsageRow[] | null,
  now: Date
): PlanUsage => ({
  five_hour: planWindow('five_hour', rows ?? [], now),
  seven_day: planWindow('seven_day', rows ?? [], now)
});

export const BURN_ROLES = [...ROLES, 'other'] as const;
export type BurnRole = (typeof BURN_ROLES)[number];

export type UsageBurn = {
  /** Dollars per hour over every host, the last 24 hours, oldest first and zero-filled; `hour` is the hour's start in ms */
  hourly: { hour: number; cost: number }[];
};

const HOUR_MS = 36e5;

/** Where the plan's windows start: the five-hour window's own start, or 5 hours back without one; the seven-day span is 7 days back */
const burnWindows = (
  now: Date,
  fiveHour: PlanWindow | null
): { fiveHour: number; sevenDay: number } => {
  const nowMs = now.getTime();
  return {
    fiveHour:
      fiveHour && !fiveHour.reset
        ? fiveHour.start.getTime()
        : nowMs - 5 * HOUR_MS,
    sevenDay: nowMs - 7 * 24 * HOUR_MS
  };
};

export const USAGE_KINDS = [
  'implement',
  'attended',
  'chat',
  'background',
  'other'
] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export type KindTotals = Record<UsageKind, number> & { total: number };

export type UsageKinds = {
  /** Dollars per kind since the five-hour window started, or the last 5 hours without one */
  fiveHour: KindTotals;
  /** Dollars per kind over the last 7 days */
  sevenDay: KindTotals;
  /** False without a known NUC host: orchestrating and implementing spend then counts as `other` */
  nucKnown: boolean;
};

/** Orchestrating and implementing is `implement` on the NUC and `attended` anywhere else */
const usageKind = (
  role: BurnRole,
  host: string,
  nucHost: string | null
): UsageKind => {
  switch (role) {
    case 'planning':
      return 'background';
    case 'chat':
      return 'chat';
    case 'orchestrating':
    case 'implementing':
      return nucHost === null
        ? 'other'
        : host === nucHost
          ? 'implement'
          : 'attended';
    case 'other':
      return 'other';
  }
};

const kindTotalsSince = (
  rows: readonly UsageHourRow[],
  since: number,
  nucHost: string | null
): KindTotals => {
  const totals: KindTotals = {
    implement: 0,
    attended: 0,
    chat: 0,
    background: 0,
    other: 0,
    total: 0
  };
  for (const r of rows) {
    if (Date.parse(r.hour) + HOUR_MS <= since) continue;
    const role = BURN_ROLES.find((x) => x === r.role) ?? 'other';
    totals[usageKind(role, r.host, nucHost)] += r.cost_usd;
    totals.total += r.cost_usd;
  }
  return totals;
};

/**
 * Dollars by what the work was for, over the windows `usageBurn` uses. The NUC host is the sampled
 * one, else the one that launches implementing sessions; hour rows carry the same host id.
 */
export const usageKinds = (
  rows: readonly UsageHourRow[] | null,
  nucHost: string | null,
  now: Date,
  fiveHour: PlanWindow | null = null
): UsageKinds => {
  const all = rows ?? [];
  const since = burnWindows(now, fiveHour);
  return {
    fiveHour: kindTotalsSince(all, since.fiveHour, nucHost),
    sevenDay: kindTotalsSince(all, since.sevenDay, nucHost),
    nucKnown: nucHost !== null
  };
};

/** API-equivalent dollars per hour from the hourly rows: a bucket for each of the last 24 hours */
export const usageBurn = (
  rows: readonly UsageHourRow[] | null,
  now: Date
): UsageBurn => {
  const all = rows ?? [];
  const nowMs = now.getTime();
  const thisHour = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const hourly = Array.from({ length: 24 }, (_, i) => ({
    hour: thisHour - (23 - i) * HOUR_MS,
    cost: 0
  }));
  for (const r of all) {
    const bucket = hourly.find((b) => b.hour === Date.parse(r.hour));
    if (bucket) bucket.cost += r.cost_usd;
  }
  return { hourly };
};

export type ShippedDay = { key: string; items: Issue[] };

export type Shipped = { days: ShippedDay[]; total: number; week: number };

/** Agent tickets closed per day over the last SHIP_DAYS days, the one trend on the page; an agent ticket carries an `agent:` label or, once the queue removes it, the PR-ready comment */
export const shipped = (
  closed: readonly Issue[] | null,
  now: Date
): Shipped => {
  const today = new Date(now.getTime());
  today.setHours(12, 0, 0, 0);
  const days: ShippedDay[] = [];
  for (let k = SHIP_DAYS - 1; k >= 0; k--)
    days.push({ key: dayKey(today.getTime() - k * 864e5), items: [] });
  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const i of closed ?? []) {
    if (
      !i.completedAt ||
      !(i.prReady || i.labels.some((l) => l.startsWith('agent:')))
    )
      continue;
    if (isOtherRepo(i)) continue;
    byKey.get(dayKey(i.completedAt))?.items.push(i);
  }
  const total = days.reduce((n, d) => n + d.items.length, 0);
  const week = days.slice(-7).reduce((n, d) => n + d.items.length, 0);
  return { days, total, week };
};

/** Runs since local midnight: how many, their median duration, and how many failed */
export const runsToday = (rows: readonly Run[], now: Date): RunsToday => {
  const midnight = new Date(now.getTime());
  midnight.setHours(0, 0, 0, 0);
  const today = rows.filter((r) => Date.parse(r.started) >= midnight.getTime());
  const durations = today
    .filter((r) => r.finished)
    .map((r) => Date.parse(r.finished ?? '') - Date.parse(r.started))
    .sort((a, b) => a - b);
  const mid = Math.floor(durations.length / 2);
  return {
    count: today.length,
    medianMs: durations.length
      ? durations.length % 2
        ? durations[mid]
        : (durations[mid - 1] + durations[mid]) / 2
      : null,
    failed: today.filter((r) => isProblem(r.outcome)).length
  };
};

/** The last 24 hours of activity: the agent and the scheduler against everyone else */
export const activityBy = (
  activity: ActivityPayload | null,
  now: Date
): ActivityBy => {
  const day = (activity?.rows ?? []).filter(
    (r) => now.getTime() - runTime(r.when) <= 864e5
  );
  const agent = day.filter(
    (r) => r.actor === 'agent' || r.actor === 'scheduler'
  ).length;
  return { agent, human: day.length - agent };
};

// What opens a wait on Håkan, as `cdwr agent activity` words it: a gate label added, or a gate comment
const GATE =
  /\+agent:(needs-input|review)\b|^comment: \*\*Agent(: plan ready| needs input|: PR ready|: review addressed)/;

// The desk-command function's own rows for a snooze or a wake; they change nothing that waits
const SNOOZE_EVENT =
  /^(snoozed|woke) COD-\d+ from the desk\b|^(snooze|wake) refused from the desk\b/;

/** The activity row a wait counts from: the ticket's newest gate event, else its newest event; a snooze's own row is no event, or the snooze would wake itself */
const waitRow = (
  id: string,
  activity: ActivityPayload | null
): ActivityPayload['rows'][number] | undefined => {
  const rows = (activity?.rows ?? []).filter(
    (r) => r.ticket === id && !SNOOZE_EVENT.test(r.change)
  );
  // The rows are newest first
  return rows.find((r) => GATE.test(r.change)) ?? rows[0];
};

/** Minutes since each ticket's newest gate event, else its newest event; tickets without activity are left out */
export const waitAges = (
  tickets: readonly string[],
  activity: ActivityPayload | null,
  now: Date
): Map<string, number> => {
  const out = new Map<string, number>();
  for (const id of tickets) {
    const row = waitRow(id, activity);
    if (row) out.set(id, (now.getTime() - runTime(row.when)) / 6e4);
  }
  return out;
};

/** The ISO time of the event `waitAges` counts from; tickets without activity are left out */
export const gateTimes = (
  tickets: readonly string[],
  activity: ActivityPayload | null
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const id of tickets) {
    const row = waitRow(id, activity);
    if (row) out.set(id, new Date(runTime(row.when)).toISOString());
  }
  return out;
};

// A gate comment's kind tag, the pattern `flow_waits` matches
const GATE_KIND = /`gate:([a-z]+)`/;

// The agent comments that ask something of Håkan, either header form of a question included; the newest of them carries the ticket's gate kind
const ASK_COMMENT =
  /^comment: \*\*Agent(: plan ready| needs input|: needs input|: PR ready|: review addressed|: request)/;

/** The kind of each ticket's newest asking comment (`gate:rerun` -> `rerun`); a newer untagged one (a plan ready, a PR ready, a request) clears it, and tickets without one are left out */
export const gateKinds = (
  tickets: readonly string[],
  activity: ActivityPayload | null
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const id of tickets) {
    // The rows are newest first; a label row carries no kind, so only the comment counts
    const row = (activity?.rows ?? []).find(
      (r) =>
        r.ticket === id && r.actor === 'agent' && ASK_COMMENT.test(r.change)
    );
    const kind = row?.change.match(GATE_KIND)?.[1];
    if (kind) out.set(id, kind);
  }
  return out;
};

/** How many trees the queue holds: the root tickets */
export const treeRoots = (tree: readonly QueueTreeNode[]): number =>
  tree.length;

/** Child -> parent, from the tree's nodes at any depth; a ticket the tree holds twice keeps its first place, as the pane's parent does */
export const parentMap = (
  tree: readonly QueueTreeNode[]
): Map<string, string> => {
  const out = new Map<string, string>();
  const seen = new Set<string>();
  const walk = (
    nodes: readonly QueueTreeNode[],
    parent: string | null
  ): void => {
    for (const node of nodes) {
      if (!seen.has(node.ticket)) {
        seen.add(node.ticket);
        if (parent) out.set(node.ticket, parent);
      }
      walk(node.children, node.ticket);
    }
  };
  walk(tree, null);
  return out;
};

/** A ticket's parents, nearest first; it stops at a ticket without a parent or one it has seen */
export const parentChain = (
  parentOf: ReadonlyMap<string, string>,
  ticket: string
): string[] => {
  const seen = new Set([ticket]);
  const out: string[] = [];
  for (let p = parentOf.get(ticket); p && !seen.has(p); p = parentOf.get(p)) {
    seen.add(p);
    out.push(p);
  }
  return out;
};

/** Every node of the tree at any depth, parents before their children */
export const treeNodes = (tree: readonly QueueTreeNode[]): QueueTreeNode[] =>
  tree.flatMap((node) => [node, ...treeNodes(node.children)]);

/** A real gap, not a candidate to check */
export const isRealGap = (g: QueueGap): boolean => !g.candidate;

/** How many tickets of the tree, at any depth, carry at least one real gap; candidates do not count */
export const treeGapped = (tree: readonly QueueTreeNode[]): number =>
  tree.reduce(
    (n, node) =>
      n +
      (node.gaps.some((g) => !g.candidate) ? 1 : 0) +
      treeGapped(node.children),
    0
  );

/** PR number -> ticket, for every entry with a PR (the queue view's tables, then the tree's nodes), as `prOf` resolves it; the first entry wins */
export const ticketsByPr = (
  details: ReadonlyMap<string, Detail>,
  entries: readonly { ticket: string; pr?: PrRef | null }[]
): Map<number, string> => {
  const out = new Map<number, string>();
  for (const x of entries) {
    const pr = Number(prOf(details, x.ticket, x.pr));
    if (Number.isInteger(pr) && pr > 0 && !out.has(pr)) out.set(pr, x.ticket);
  }
  return out;
};

/** Each loaded ticket's PR with when Linear last synced it, for the webhook check */
export const prActivity = (
  details: ReadonlyMap<string, Detail>
): PrActivity[] =>
  [...details].flatMap(([ticket, d]) =>
    d.pr !== null && d.prAt !== null ? [{ pr: d.pr, ticket, at: d.prAt }] : []
  );

const controlsOf = (
  state: DeskState,
  now: number,
  limit: number | null,
  planHold: PlanHold | null
): ControlsModel | null => {
  const { controls: ui, data } = state;
  const { runs } = data;
  if (!ui.target || !runs) return null;
  const stored = data.deskCommands ?? [];
  // A reply stands in for its row until the row arrives, so a refusal shows even with the commands channel down
  const replies: CommandRowLike[] = [...ui.awaiting.values()]
    .filter((r) => !stored.some((row) => row.id === r.id))
    .map((r) => {
      const at = new Date(r.at).toISOString();
      return {
        id: r.id,
        at,
        args: r.args,
        host: r.host,
        kind: r.kind,
        status: r.status,
        applied_at: r.status === 'pending' ? null : at,
        note: r.note
      };
    });
  const rows = [...stored, ...replies];
  const reported: Reported = {
    at: runs.at,
    paused: runs.job?.paused ?? false,
    limit,
    notify: runs.notify,
    planHold: planHold?.read ? planHold : null
  };
  // In flight first, then a failure that stored no row, then the newest row or reply
  const view = (control: Control, own: ControlState): ControlView => {
    if (ui.sending.has(control)) return { state: 'sending' };
    const failed = ui.failed.get(control);
    return failed === undefined ? own : { state: 'refused', ...failed };
  };
  const own = controlStates(rows, runs.host, reported, now);
  const states: Record<Control, ControlView> = {
    pause: view('pause', own.pause),
    run: view('run', own.run),
    limit: view('limit', own.limit),
    abandon: view('abandon', own.abandon),
    notify: view('notify', own.notify),
    'plan-hold': view('plan-hold', own['plan-hold'])
  };
  // Without a report the steppers show the defaults, read-only
  const shown = planHold ?? { ...PLAN_HOLD_DEFAULTS, read: false };
  // While a plan-hold is pending the steppers keep what it asked for
  const asked =
    states['plan-hold'].state === 'pending'
      ? askedPlanHold(rows, runs.host)
      : null;
  const session = runs.qv?.session.id ?? null;
  // A mute that has passed reads as none
  const liveDial: NotifyDial | undefined = runs.notify && {
    level: runs.notify.level,
    ...(liveMute(runs.notify.muteUntil, now) !== null
      ? { muteUntil: runs.notify.muteUntil }
      : {})
  };
  return {
    host: runs.host,
    session,
    states,
    limit: { current: limit, draft: ui.drafts.limit ?? limit },
    hold: {
      current: { background: shown.background, work: shown.work },
      draft: {
        background:
          ui.holdDrafts.background ?? asked?.background ?? shown.background,
        work: ui.holdDrafts.work ?? asked?.work ?? shown.work
      },
      read: shown.read
    },
    notify: { current: liveDial },
    paused: reported.paused,
    // A confirmation holds only for the session it was asked about
    confirming:
      ui.confirm !== null &&
      ui.confirm.until > now &&
      ui.confirm.session === session
  };
};

/** When the queue view was written, in ms: its own time, else the row's; null without either */
const viewTime = (runs: RunsPayload | null): number | null => {
  const at = Date.parse(runs?.qv?.at ?? runs?.at ?? '');
  return Number.isNaN(at) ? null : at;
};

export const model = (
  state: DeskState,
  now: Date,
  /** This desk's build commit; null for a local build */
  desk: string | null = deskSha(),
  /** The web desk the NUC serves, rather than the Mac app */
  web = false
): Model => {
  const { data, details, liveHandoffs, liveApply } = state;
  const { runs, ideas, activity } = data;
  const nowMs = now.getTime();
  const idx = issueIndex(data);
  // The live table decides, not the flags the scheduler marks the view with
  const dismissedGapIds = dismissedIds(data.gapDismissals);
  // The scheduler's snapshot, without what a live Linear change has overtaken since
  const v = runs?.qv
    ? reconcileView(runs.qv, {
        issue: (id) => idx.get(id),
        nextLine: (id) => details.get(id)?.next
      })
    : null;
  // A Renovate PR is queued as "PR 754": it links to GitHub and takes the title the view carries
  const get = (id: string): TicketRef => {
    const n = /^PR (\d+)$/.exec(id)?.[1];
    if (n === undefined) return idx.get(id) ?? stub(id);
    return {
      ...stub(id),
      title: v?.renovate.find((r) => String(r.pr) === n)?.title ?? '',
      url: GH_PR + n
    };
  };

  const limit = v ? v.limit : { used: 0, max: LIMIT };
  const planHold = v?.planHold ?? null;
  const before = v ? v.table.before : [];
  const toLabel = v ? v.table.label : [];
  const after = v ? v.table.after : [];

  // Open PRs in merge order: a ticket's PR waits for the open tickets it is blocked by in Linear
  const openPrs = after.filter((x) => x.kind === 'pr');
  const prByTicket = new Map(openPrs.map((x) => [x.ticket, x]));
  const blockersOf = (id: string): string[] =>
    (details.get(id)?.blockedBy ?? []).filter((b) => {
      const i = idx.get(b);
      return i !== undefined && !isClosed(i.statusType);
    });
  const prs = mergeOrder(openPrs, blockersOf);
  const withPr = (b: string): Blocker => {
    const blocker = prByTicket.get(b);
    return { ticket: b, pr: blocker ? prOf(details, b, blocker.pr) : null };
  };
  const blockers = new Map(
    [...prs, ...before].map((x) => [x.ticket, blockersOf(x.ticket).map(withPr)])
  );
  const prBlockers = new Map(
    prs.map((x) => [x.ticket, blockers.get(x.ticket) ?? []])
  );
  // A planned ticket an open blocker holds is a next item with a blocker wait
  const heldNext = (v ? v.next : []).flatMap((x) =>
    x.reason === 'plan approved' && x.waitsFor?.kind === 'blocker'
      ? [{ ticket: x.ticket, blockers: x.waitsFor.tickets }]
      : []
  );
  const heldSeen = new Set<string>();
  const heldApprovals = [...(v ? v.blocked : []), ...heldNext].flatMap((x) => {
    if (heldSeen.has(x.ticket)) return [];
    heldSeen.add(x.ticket);
    const open = x.blockers.filter((b) => {
      const i = idx.get(b);
      return !i || !isClosed(i.statusType);
    });
    return open.length
      ? [{ ticket: x.ticket, blockers: open.map(withPr) }]
      : [];
  });

  // Which tickets have hand-offs comes from the queue view; which items are still open, from Linear directly
  const handoffs = after
    .filter((x) => x.kind === 'handoffs')
    .map((x) => {
      const live = liveHandoffs.get(x.ticket);
      return live ? { ...x, items: live } : x;
    })
    .filter(
      (x) => x.items?.length || openApply(liveApply.get(x.ticket) ?? []).length
    );
  // Open apply items wait too: a merged ticket with an unapplied one stays on the desk
  const apply = new Map(
    handoffs.map((x) => [x.ticket, liveApply.get(x.ticket) ?? []])
  );

  // A parked review (its fixes on CI) shows as its open PR, with the wait as the row's note
  const prWaits = new Map(
    (v ? v.parked : [])
      .filter((p) => prByTicket.has(p.ticket))
      .map((p) => [p.ticket, p])
  );
  const parked = (v ? v.parked : []).filter((p) => !prWaits.has(p.ticket));
  const slots = new Map<string, Slot>();
  for (const x of prs)
    slots.set(x.ticket, {
      ticket: x.ticket,
      pr: x.pr,
      why: 'open PR, in review'
    });
  for (const p of parked)
    if (!slots.has(p.ticket))
      slots.set(p.ticket, {
        ticket: p.ticket,
        pr: p.pr,
        why: `PR waits on ${waitName(p.wait) || String(p.wait)}`
      });

  const next = (v ? v.next : []).filter(
    (x) => !(x.reason === 'parked wait resolved' && prWaits.has(x.ticket))
  );
  // An ended row or an applied abandon outranks the snapshot, which still says alive
  const session = v
    ? sessionEnded(runs, data.sessions, data.deskCommands)
      ? { ...v.session, state: 'ended' }
      : v.session
    : null;
  // Polling since its last heartbeat while the queue view, taken later, has work for it: wait.sh never woke it
  const polled =
    session?.state === 'alive' &&
    session.detail === 'polling' &&
    session.lastSeen &&
    v?.at &&
    next.some(canStart)
      ? (Date.parse(v.at) - Date.parse(session.lastSeen)) / 6e4
      : null;
  const stuck = polled !== null && polled >= STUCK_MIN ? polled : null;

  // A problem counts until a later run goes well: an OK row, or an OK last-run line
  const day = nowMs - 864e5;
  const rows = runs?.rows ?? [];
  const okTimes = rows
    .filter((r) => !isProblem(r.outcome))
    .map((r) => runTime(r.when));
  if (runs?.last && !isProblem(runs.last.outcome))
    okTimes.push(runTime(runs.last.when));
  const lastOk = Math.max(0, ...okTimes);
  const runProblems = rows.filter(
    (r) =>
      isProblem(r.outcome) && runTime(r.when) >= day && runTime(r.when) > lastOk
  );
  // Rows are newest first
  const newest = rows[0];
  const runLimited =
    newest && isLimited(newest.outcome) && runTime(newest.when) >= day
      ? newest
      : null;
  const lastRunAge = runs?.last
    ? (nowMs - runTime(runs.last.when)) / 36e5
    : null;
  // Idle runs publish at most hourly, so a slow interval stretches what counts as silent
  const staleHours = Math.max(
    STALE_HOURS,
    (2 * (runs?.job?.minutes || 0)) / 60 + 1
  );
  const runMinutes = runs?.job?.minutes || INSTALL_MINUTES;

  // The daily suggestion: an agent-idea ticket without an Agent label waits on Håkan's verdict
  const allIdeas = (ideas ?? []).filter((i) => !isOtherRepo(i));

  const vers = versions(runs?.job ?? null, runs?.main ?? null, desk, web);
  const behind = (x: VersionState): Behind | null =>
    x.state === 'behind' && x.runs && x.main
      ? { runs: x.runs, main: x.main }
      : null;
  const imageBehind = behind(vers.image);
  const deskBehind = behind(vers.desk);
  const plan = planUsage(data.planUsage, now);
  const host = hostHealth(data.hostMetrics, now);
  const sessions = withParked(
    hostSessions(data.sessions, now),
    v?.parked ?? []
  );
  const nucSession = sessions.find((s) => s.host === host?.host);
  const nucFresh =
    (host !== null && host.ageMin <= host.silentMin) ||
    (nucSession !== undefined && nucSession.ageMin <= (host?.silentMin ?? 0));
  const hand = handBack(data.sessions, host?.host ?? null, nucFresh, now);
  const watch = watchByTicket(runs?.watches ?? []);
  const prTickets = ticketsByPr(details, [
    ...after,
    ...(v ? v.parked : []),
    ...(v ? v.next : []),
    ...before,
    ...toLabel,
    // Last: the Tickets tree's rows show the same pill as the queue's
    ...(v ? treeNodes(v.tree) : [])
  ]);
  const nucView = host
    ? {
        host: host.host,
        at: Date.parse(host.latest.at),
        ageMin: host.ageMin,
        silentMin: host.silentMin,
        exposed: host.latest.exposed ?? null
      }
    : null;
  const found = problems({
    connection: data.connection,
    runs,
    runMinutes,
    host: nucView,
    sessions: data.sessions,
    deskCommands: data.deskCommands,
    now
  });
  const checks = health({
    connection: data.connection,
    runs,
    staleHours,
    nuc: nucView,
    heartbeats: hostHeartbeats(data.sessions, host?.host ?? null, now),
    deploys: (runs?.deploys ?? []).flatMap((r) => {
      const deploy = parseDeploy(r.deploy);
      return deploy ? [{ host: r.host, deploy }] : [];
    }),
    events: data.githubEvents,
    activity: prActivity(details),
    storedAt: data.storedAt,
    now
  });

  const waiting = [
    ...before.map((x) => x.ticket),
    ...toLabel.map((x) => x.ticket),
    ...handoffs.map((x) => x.ticket),
    ...(v ? v.requests : []).map((x) => x.ticket),
    ...prs.map((x) => x.ticket),
    ...heldApprovals.map((x) => x.ticket)
  ];
  const ideasPending = allIdeas
    .filter((i) => ideaVerdict(i) === 'to decide')
    .sort(byCreated);

  const all = openIssues(data);
  const tree = v ? openTree(v.tree, dismissedGapIds) : [];

  return {
    all,
    sentry: sentryTriage(
      all,
      details,
      (id) => state.errors.has('detail:' + id),
      data.snoozes ?? []
    ),
    sentryClosed: sentryClosedTickets(data.closedSentry),
    runs,
    v,
    get,
    before,
    plans: before.filter((x) => x.kind === 'plan'),
    questions: before.filter((x) => x.kind !== 'plan'),
    toLabel,
    after,
    prs,
    blockers,
    prBlockers,
    heldApprovals,
    prWaits,
    handoffs,
    requests: v ? v.requests : [],
    notReady: v?.notReady ?? [],
    details: new Map(Object.entries(v?.details ?? {})),
    apply,
    handoffItems: handoffs.reduce(
      (n, x) =>
        n +
        (x.items?.length || 0) +
        openApply(apply.get(x.ticket) ?? []).length,
      0
    ),
    next,
    parked,
    // The session the desk already knows ended leaves at once, as `session` does
    liveSessions: v
      ? v.sessions.filter(
          (s) => !(session?.state === 'ended' && s.id === v.session.id)
        )
      : [],
    renovate: v ? v.renovate : [],
    gaps: v ? openGaps(v.audit, dismissedGapIds) : [],
    dismissedGaps: v
      ? dismissedGaps(v.audit.filter(isRealGap), data.gapDismissals)
      : [],
    tree,
    parentOf: parentMap(tree),
    held: v ? v.held : { tickets: [], free: [] },
    limit,
    limits: {
      prs: limit,
      paused: runs?.job?.paused ?? false,
      hold: runs?.job?.hold ?? null
    },
    controls: controlsOf(state, nowMs, v ? limit.max : null, planHold),
    slots: [...slots.values()],
    session,
    stuck,
    runProblems,
    runLimited,
    lastRunAge,
    staleHours,
    schedulerStale: lastRunAge === null || lastRunAge > staleHours,
    installStale: runs?.job?.install === 'stale',
    imageBehind,
    deskBehind,
    ideasPending,
    ideasAccepted: allIdeas
      .filter((i) => ideaVerdict(i) === 'accepted')
      .sort(byCreated)
      .reverse(),
    ideasDiscarded: allIdeas
      .filter((i) => ideaVerdict(i) === 'discarded')
      .sort((a, b) => (b.canceledAt ?? '').localeCompare(a.canceledAt ?? '')),
    suggested: runs?.suggested ?? null,
    devlog: runs?.devlog ?? { last: null, next: null },
    suggest: runs?.suggest ?? { next: null },
    nextRun: nextRunOf(runs, runMinutes, now),
    runMinutes,
    live: runs?.job?.live ?? false,
    activityAge: activity?.updated
      ? (nowMs - Date.parse(activity.updated.replace(' ', 'T'))) / 6e4
      : null,
    activityDay: (activity?.rows ?? []).filter(
      (r) => nowMs - runTime(r.when) <= 864e5
    ).length,
    host,
    nuc: host ? nucBlock(host, rows, now) : null,
    cpuDay: host ? cpuDay(host.series, rows, now) : null,
    macToday: macToday(data.sessions, host?.host ?? null, hand.host, now),
    versions: vers,
    web,
    plan,
    burn: usageBurn(data.usageHours, now),
    usageKinds: usageKinds(
      data.usageHours,
      host?.host ??
        (data.sessions ?? []).find((s) => s.kind === 'implement')?.host ??
        null,
      now,
      plan.five_hour
    ),
    planHold,
    runsToday: runsToday(rows, now),
    activityBy: activityBy(activity, now),
    waitAge: waitAges(waiting, activity, now),
    gateAt: gateTimes(waiting, activity),
    gateKinds: gateKinds(waiting, activity),
    snoozes: data.snoozes ?? [],
    guard: v?.guard ?? null,
    guardRows: data.guard,
    watch,
    prCommands: prCommandStates(data.deskCommands ?? [], nowMs),
    platformCommands: platformCommandStates(data.deskCommands ?? [], nowMs),
    applyRetries: applyRetryStates(data.deskCommands ?? [], nowMs),
    dismissedCommands: dismissedCommandIds(data.deskCommands ?? []),
    ideaCommands: ideaCommandStates(data.deskCommands ?? [], nowMs),
    sentryDismissals: sentryDismissStates(data.deskCommands ?? [], nowMs),
    agentPrs: agentPrs(data.githubEvents, prTickets, (id) => get(id).title).map(
      (p) => ({
        ...p,
        state: withWatch(p.state, watch.get(p.ticket)?.entry, p.pr)
      })
    ),
    answered: new Map(
      [...state.answeredAt].flatMap(([ticket, at]): [string, string][] =>
        at === null ? [] : [[ticket, at]]
      )
    ),
    viewAt: viewTime(runs),
    hostSessions: sessions,
    hosts: hostList(sessions, data.sessions, host?.host ?? null),
    handBack: hand,
    pulse: pulse(data.githubEvents, data.connection),
    feed: feed(data.githubEvents, data.connection),
    problems: [...found, ...(runs ? checkProblems(checks, found) : [])],
    health: checks
  };
};
