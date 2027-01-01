import type { Review, ReviewOwn } from '@codeware/shared/util/agent-review';

/** The newest `reviews` row: what the review run handed the desk, and when, where and at what cost */
export type ReviewRecord = Review & {
  /** What the queue did on its own since the last review; null when not read or from before it was */
  own: ReviewOwn | null;
  id: number;
  host: string;
  /** ISO */
  at: string;
  cost: number | null;
  model: string | null;
};

/** A path a queue_state view fails to parse at; `missing` when the field is absent rather than mistyped */
export type ViewIssue = { path: string; missing: boolean };

/** One row of a plan's Status table: its words and where it stands */
export type PlanStep = { text: string; mark: 'done' | 'now' | 'next' };

/** The newest comment the agent wrote on a ticket, as the pane quotes it */
export type AgentNote = { body: string; at: string };

/** What `parsePlan` reads from a ticket description's Status table */
export type PlanProgress = {
  steps: number;
  done: number;
  next: string | null;
};

/**
 * A line of the "Suggested:" value; `title` only on a legacy ticket line. A reel carries its idea
 * count and whether the run then hit the budget or failed; `skipped` carries the open ideas
 */
export type Suggested =
  | { date: string; kind: 'open'; ticket: string; text: string }
  | {
      date: string;
      kind: 'reel';
      count: number;
      then: 'cap' | 'failed' | null;
      text: string;
    }
  | { date: string; kind: 'skipped'; count: number; text: string }
  | {
      date: string;
      kind: 'suggested';
      ticket: string;
      title: string;
      text: string;
    }
  | {
      date: string;
      kind: 'nothing' | 'cap' | 'failed' | 'other';
      text: string;
    };

/** The devlog gate's answer as the scheduler stores it in `queue_state.devlog_next` */
export type DevlogNext = {
  state: 'due' | 'done' | 'early' | 'off';
  next: string | null;
  hour: number;
  text: string;
};

/** The reel's lanes in the order the scheduler lists them; a copy of `LANES` in tools/cdwr's reel schema */
export const LANES = ['desk', 'admin', 'site', 'code'] as const;

export type Lane = (typeof LANES)[number];

/** One lane's undecided ideas against its quota */
export type LaneFill = { lane: Lane; open: number; quota: number };

/**
 * The suggest gate's answer as the scheduler stores it in `queue_state.suggest_next`; `open` is the
 * undecided ideas of its newest read of Linear, `cards` the reel's room left and `lanes` each lane's
 * share of both (all null without a read)
 */
export type SuggestNext = {
  state: 'off' | 'done' | 'skipped' | 'early' | 'due' | 'unavailable';
  next: string | null;
  hour: number;
  open: number | null;
  cards: number | null;
  lanes: LaneFill[] | null;
  text: string;
};

/** The devlog's last run, from the `devlog` column: "YYYY-MM-DD · <outcome>" */
export type DevlogLast = { date: string; text: string };

/** A suggestion's description, as the suggest-improvement skill writes it */
export type Idea = {
  evidence: string[];
  change: string;
  cost: string;
  focus: string;
  why: string;
};

export type SentryVerdict = 'bug' | 'transient' | 'noise';

/** A sentry ticket's report, as the triage-sentry skill writes it; a field the description does not carry is null */
export type SentryReport = {
  verdict: SentryVerdict | null;
  release: string | null;
  tenant: string | null;
  /** The Sentry issue, from the ticket's attachments */
  url: string | null;
};

export type JobHost = 'container' | 'launchd';

export type Job = {
  line: string;
  minutes: number | null;
  /** The listener wakes the scheduler on events; `minutes` is then the fallback interval */
  live: boolean;
  host: JobHost | null;
  rev: string | null;
  install: 'stale' | 'current' | 'unknown';
  items: string;
  /** The queue is paused (`cdwr agent pause`): the tick publishes and starts nothing */
  paused: boolean;
  /** The usage hold the job line reports (`· held: background, 7-day projected 92%`); null or absent when none */
  hold?: { group: 'all' | 'work' | 'background'; text: string } | null;
};

export type AttendedVerdict = 'running' | 'run now' | 'idle';

export type Attended = { verdict: AttendedVerdict; text: string };

/** A pull request number, as the queue view carries it */
export type PrRef = number | string;

export type SessionState = {
  state: string;
  detail?: string | null;
  id?: string | null;
  ticket?: string | null;
  lastSeen?: string | null;
};

/** What a next item waits for before it can start: the live implement session on a host and its ticket, or the open blockers that hold it (it never starts meanwhile) */
export type QueueWaitsFor =
  | { kind: 'session'; host: string | null; ticket: string | null }
  | { kind: 'blocker'; tickets: string[] };

export type QueueNext = {
  ticket: string;
  reason?: string;
  detail?: string | null;
  /** null when it can start now; absent on older views, and on every item while no implement session runs */
  waitsFor?: QueueWaitsFor | null;
};

/** A live session in the queue view (watch.jq `session_state`), newest first */
export type QueueSession = {
  id: string;
  host: string | null;
  /** `implement`, `attended`, … */
  kind: string;
  ticket: string | null;
  startedAt: string | null;
  lastSeen: string | null;
  state: string | null;
};

export type QueueFree = {
  action?: string;
  ticket?: string;
  pr?: PrRef | null;
  value?: number | string;
};

export type QueueParked = {
  ticket: string;
  wait?: string;
  pr?: PrRef | null;
  /** The session id that holds the ticket's claim; null without a claim, absent on older views */
  holder?: string | null;
  since?: string;
  resolved?: boolean | null;
  outcome?: string | null;
  /** When the wait resolved; absent while pending or when GitHub gave no time */
  resolvedAt?: string;
  /** Of a wait on Copilot: the PR's copilot state in the watch; null without a watch entry, and absent on older views */
  copilot?: 'none' | 'requested' | 'reviewed' | null;
  /** Of a wait on Copilot: the scheduler's one automatic request for the PR; null when it made none, absent on older views */
  copilotAsked?: { at: string; ok: boolean; why: string | null } | null;
};

/** A Renovate PR the queue tends or that needs a hand: failing checks, a conflict, or a ticket tending it */
export type QueueRenovate = {
  pr: PrRef;
  title: string;
  state: 'failing' | 'conflicting' | 'tended';
  ticket: string | null;
};

/** A ticket state the queue cannot resolve by itself (watch.jq `audit`): what is wrong and the one action that fixes it */
export type QueueGap = {
  id: string;
  ticket: string;
  /** The ticket's own title, for one the desk's index does not hold (a canceled one) */
  title?: string;
  kind: string;
  what: string;
  fix: string;
  /** A hint to check, not a finding: it does not count as a gap */
  candidate?: boolean;
  /** The rows of the ticket's Status table the rule read, for a candidate */
  rows?: string[];
  /** When the state began, ISO; the apply-stopped gap carries it, other kinds and older views have none */
  since?: string;
  /** False on an apply-stopped gap the scheduler refuses to retry (an invalid list, or 3 retries) */
  retry?: boolean;
};

/** A gap on a tree node: its audit kind, and whether it is a candidate to check rather than a finding */
export type QueueTreeGap = { kind: string; candidate: boolean };

/** One ticket of the queue's tree (watch.jq `tree`): a node carries its sub-issues, nested */
export type QueueTreeNode = {
  ticket: string;
  title: string | null;
  /** The Linear state type: triage, backlog, unstarted, started, completed, canceled or duplicate */
  state: string | null;
  /** The ticket's `agent:*` label, e.g. `agent:working` */
  label: string | null;
  pr: number | null;
  /** The 1-based place in the queue's pick order; null when the queue would never pick it */
  position: number | null;
  /** An open agent ticket without a position: the queue waits on something (a review, an answer, a blocker) */
  waiting: boolean;
  /** Open blockers */
  blockers: string[];
  /** The audit's gaps on the ticket */
  gaps: QueueTreeGap[];
  /** Set on a root whose children the scheduler cut short */
  truncated?: boolean;
  children: QueueTreeNode[];
};

/** What the agent asks Håkan to do: label a ticket, attend one, or do something else */
export type QueueRequestItem = {
  /** Numbers the ask within its ticket's request */
  n: number;
  kind: 'label' | 'attend' | 'do';
  target: string | null;
  /** The label to set, for kind `label` */
  label: string | null;
  /** The ask in words, e.g. "label COD-918 agent:ready" */
  action: string;
  reason: string | null;
  /** ISO */
  at: string;
};

/** Something the agent asked Håkan to do on a ticket; the queue clears it once done */
export type QueueRequest = {
  ticket: string;
  title: string | null;
  /** ISO, the newest ask's */
  at: string;
  why: string;
  items: QueueRequestItem[];
};

export type QueueBefore = { ticket: string; kind?: string };

/** An open sub-issue whose blockers are done, waiting for `agent:ready`; not held by the limit */
export type QueueLabel = {
  ticket: string;
  parent: string | null;
  blockers: string[];
};

export type QueueAfter = {
  ticket: string;
  kind?: string;
  pr?: PrRef | null;
  items?: string[];
  /** Why the watch's own merge holds, on a PR row; older views have none */
  held?: string | null;
  /** The PR's GitHub review decision is APPROVED; older views have none */
  approved?: boolean;
  /** main's ruleset wants Håkan's approval on GitHub and he has not given it (the watch's reviewNeeded) */
  reviewRequired?: boolean;
  /** The changed files main's ruleset requires a review for; null when unread or not needed */
  reviewPaths?: string[] | null;
  /** The PR-ready comment's open steps due before the merge, on a PR row; older views have none */
  before?: string[];
};

/** One place a merge commit goes live: a Fly app or an image the hosts run */
export type LiveTarget = {
  target: string;
  kind: 'fly' | 'agent-image' | 'desk-image';
  /** The commit it runs, when known */
  sha: string | null;
  state: 'live' | 'deploying' | 'failed' | 'not affected' | 'unknown';
  reason: string | null;
  /** The GitHub run behind the state, an https://github.com/ url */
  run: string | null;
};

/** Where a merged ticket's merge commit is live, as the scheduler last read it */
export type LiveState = {
  /** When it was read, ISO */
  at: string;
  /** Every target is live or not affected */
  done: boolean;
  targets: LiveTarget[];
};

/** An apply item of a merged ticket's list, as the NUC has handled it so far */
export type WatchApplyItem = {
  spec: string;
  status: 'pending' | 'applied' | 'refused';
  /** What the NUC said of it; null while it says nothing */
  outcome: string | null;
};

/** The apply list the scheduler took at the merge and the NUC works through; it stops at the first refused item or an invalid list */
export type WatchApply = {
  done: boolean;
  /** Why the whole list was not applied; null for a valid one */
  invalid: string | null;
  /** When it stopped, ISO; null while it runs or when it is done */
  stoppedAt: string | null;
  items: WatchApplyItem[];
};

/** A PR the watch enqueued that the merge queue dropped, as its `autoMerge` says */
export type WatchMergeQueue = {
  /** Why the queue dropped it, in the watch's words */
  reason: string;
  /** When the queue dropped it, ISO; null when it says none */
  at: string | null;
  /** Why the watch gave the PR to Håkan (`merge queue refused: …`); null while it retries or waits on a fix */
  held: string | null;
};

/**
 * What a host's watch.json says of one agent ticket's PR (the `queue_state` row's `watch`). The
 * fields older rows lack are null: `ci` (GitHub's rollup: SUCCESS, PENDING, FAILURE, ERROR,
 * EXPECTED), `threads` (unresolved review threads) and `copilot`.
 */
export type WatchEntry = {
  pr: number;
  state: 'open' | 'queued' | 'failing' | 'conflicting' | 'merged' | 'closed';
  unresolved: number;
  threads: number | null;
  /** null: GitHub has not checked yet */
  conflicting: boolean | null;
  /** The PR is a draft; false for an entry without the field */
  draft: boolean;
  /** GitHub's raw mergeability (`UNKNOWN` while it computes it); null for an entry without the field */
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' | null;
  ci: string | null;
  copilot: 'none' | 'requested' | 'reviewed' | null;
  /** main's ruleset wants Håkan's approval on GitHub and he has not given it; false for an entry without the field */
  reviewNeeded?: boolean;
  /** The changed files main's ruleset requires a review for; null or missing when unread or not needed */
  reviewPaths?: string[] | null;
  /** Why main's ruleset refuses the merge (guard.jq `ruleset_gate`), including when it could not check; null when it would not */
  reviewWhy?: string | null;
  /** A person's approval went stale on a push, or was dismissed, and none approves the head; false for an entry without the field */
  reviewDismissed?: boolean;
  /** Branch protection waits on any approver (REVIEW_REQUIRED); the desk tells the kind apart with reviewPaths; false for an entry without the field */
  anyApprover?: boolean;
  /** When the host last wrote the entry, ISO; null without one */
  at: string | null;
  /** When GitHub merged the PR, ISO; missing before the merge or when unread */
  mergedAt?: string;
  /** Where the merge commit is live, on a merged entry the scheduler has read; missing otherwise */
  live?: LiveState;
  /** The apply list taken at the merge; missing before the merge or without a list */
  apply?: WatchApply;
  /** Set once the merge queue dropped the PR the watch enqueued; missing otherwise */
  mergeQueue?: WatchMergeQueue;
};

/**
 * What a host's deploy.json says of its self-deploy (the `queue_state` row's `deploy`). On a
 * rollback `tag` is the tag it went back to; `failed` (else `previous`) is the bad one.
 */
export type DeployState = {
  tag: string;
  previous: string | null;
  /** When the host recorded it, ISO */
  at: string;
  /** Who deployed: the host itself or the Mac; null when it says neither */
  by: 'self' | 'mac' | null;
  /** `checking`: the first run on the new tag is still to prove it; `stuck`: it failed with nothing to roll back to */
  phase: 'checking' | 'ok' | 'rolled-back' | 'stuck';
  reason: string | null;
  failed: string | null;
  /** The desk container's own deploy, moved by the same self-deploy; absent on records written before it did */
  desk?: DeskDeploy;
  /** The NUC's own apply of main (nuc-apply.json); absent on records written before it was kept */
  nuc?: NucApply;
};

/** The NUC's apply of main's commit: the commit it ran for, and how it went. A `failed` phase is not retried until main changes */
export type NucApply = {
  sha: string | null;
  main: string | null;
  /** When it ran, ISO; null when it says none */
  at: string | null;
  /** `ok`, `failed` or another word the NUC writes */
  phase: string;
  reason: string | null;
};

/** The deploy.json `desk` entry: the desk container's tag, and how its check went */
export type DeskDeploy = {
  tag: string;
  previous: string | null;
  /** When the host recorded it, ISO; null when it says none */
  at: string | null;
  phase: 'ok' | 'rolled-back' | 'stuck';
  reason: string | null;
  /** The desk tag that failed its check */
  failed: string | null;
};

/** How much of the host's notices reach Slack: urgent only, urgent and action, or everything */
export type NotifyLevel = 'urgent' | 'action' | 'all';

/** The notification dial a host reports; `muteUntil` (UTC ISO) is set only while a mute is ahead */
export type NotifyDial = { level: NotifyLevel; muteUntil?: string };

/** What a notice is worth: urgent needs you now, action waits on you, info is for the record */
export type NoticeLevel = 'urgent' | 'action' | 'info';

/** One path glob the guard holds a PR on; `kernel` rules hold for every change and cannot be edited */
export type GuardHold = { glob: string; reason: string; kernel: boolean };

/** One area of the repo and the globs it covers */
export type GuardArea = { area: string; globs: string[] };

/** A PR the guard held back from merging itself; `widened` is what its change widened in the agent's capabilities */
export type GuardHeld = {
  ticket: string;
  pr: number | null;
  title: string | null;
  at: string | null;
  reason: string;
  widened: string[];
};

/** What the queue view says of the merge guard (run.sh `guard`); null on a view without it */
export type QueueGuard = {
  at: string | null;
  /** hold-paths.txt as installed */
  holds: GuardHold[];
  areas: GuardArea[];
  /** What the guard read of the desk's own rows this run; null when it read none */
  config: { holds: unknown[]; areas: unknown[] } | null;
  /** Why the config was not usable; set means no PR merges on its own */
  configError: string | null;
  /** capabilities.sh's `build_caps` output for origin/main; null when not read */
  capabilities: Record<string, unknown> | null;
  /** The newest held PRs first */
  held: GuardHeld[];
};

/** A ticket a card's Details fold reads, linked to another by id */
export type DetailsLink = {
  ticket: string;
  title: string | null;
  state: string | null;
};

/** What a card's Details fold shows of its ticket, as the scheduler writes it into the queue view */
export type CardDetails = {
  /** Linear state type: backlog, unstarted, started, completed, canceled, triage */
  state: string | null;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low */
  priority: number | null;
  labels: string[];
  /** The report text, already trimmed */
  description: string | null;
  /** The newest comment, at most three lines */
  comment: { by: 'agent' | 'person'; at: string; text: string } | null;
  parent: DetailsLink | null;
  children: DetailsLink[];
  blockers: { ticket: string; state: string | null }[];
  updatedAt: string | null;
};

/** The queue view (watch.jq `queue_view`) after the page's defaults are applied */
/** An open ticket nobody has labelled for the agent, as the queue view lists it for the Not ready deck */
export type NotReadyRow = {
  /** Older views have none: the card shows no fold */
  details: CardDetails | null;
  ticket: string;
  title: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** The last title or description change; older views have none */
  changedAt?: string | null;
  parent: { ticket: string; title: string | null } | null;
  /** The open blockers */
  blockers: string[];
  /** `question`: the agent's plan asked first; `unblocked`: its last blocker closed */
  why: 'question' | 'unblocked' | null;
  /** The first line of the open question */
  asks: string | null;
  sentry: boolean;
};

/** The projected percent at which background and work launches are held; `read` is false for the defaults */
export type PlanHold = { background: number; work: number; read: boolean };

export type QueueView = {
  /** The tickets the Not ready deck lists; older views have none */
  notReady?: NotReadyRow[];
  /** The open agent-labelled tickets' details by ticket; older views have none */
  details?: Record<string, CardDetails>;
  /** The merge guard; older views have none */
  guard?: QueueGuard;
  /** The usage hold's thresholds as the gate reads them; older views have none */
  planHold?: PlanHold;
  at: string | undefined;
  limit: { used: number; max: number };
  session: SessionState;
  /** Every live session; older views have none */
  sessions: QueueSession[];
  next: QueueNext[];
  held: { tickets: string[]; free: QueueFree[] };
  parked: QueueParked[];
  /** Answered plans held by open blockers; they are in neither `next` nor `table.before` */
  blocked: { ticket: string; blockers: string[] }[];
  renovate: QueueRenovate[];
  /** Older views have none */
  audit: QueueGap[];
  /** Older views have none */
  tree: QueueTreeNode[];
  /** What the agent asked Håkan to do; older views have none */
  requests: QueueRequest[];
  table: { before: QueueBefore[]; label: QueueLabel[]; after: QueueAfter[] };
};
