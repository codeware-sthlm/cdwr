import type { Issue, StatusType } from '../../linear';
import type { SnoozeRow, UsagePayload } from '../../supabase';
import { LINEAR_ISSUE } from '../constants';
import { runTime } from '../format';
import { type Model, type WatchRef, isRealGap, prOf } from '../model';
import type { ApplyItem } from '../parsers';
import type { DeskState, Detail } from '../state';
import type {
  PrRef,
  QueueGap,
  QueueNext,
  QueueParked,
  QueueTreeNode
} from '../types';

import { queuePr } from './pr';

// Everything the desk holds about one ticket, for the ticket pane

/** The newest activity rows a ticket's state carries */
export const ACTIVITY_MAX = 10;

export type TicketLinear = {
  title: string;
  status: { name: string; type: StatusType };
  labels: string[];
  /** Linear's priority value: 1 urgent to 4 low, 0 none */
  priority: number;
  url: string;
  updatedAt: string;
  /** When Linear closed it, ISO; null while open */
  completedAt: string | null;
};

/** Where the scheduler has the ticket; a field is empty when it does not apply */
export type TicketQueue = {
  next: Pick<QueueNext, 'reason' | 'detail' | 'waitsFor'> | null;
  parked: Pick<QueueParked, 'wait' | 'since' | 'resolved' | 'outcome'> | null;
  /** The ticket holds one of the limit's slots */
  held: boolean;
  /** Open blockers */
  blockedBy: string[];
  /** Waiting for `agent:ready`, under this parent */
  toLabel: { parent: string | null } | null;
  /** An open PR waits for review; `pr` is its number when known */
  review: { pr: PrRef | null } | null;
  /** The hand-off items still unticked */
  handoffs: string[];
  /** The apply list, each item in its state */
  apply: ApplyItem[];
  /** What waits on Håkan, the kind of its Waiting on you row; the furthest along when several */
  waiting: 'review' | 'hand-offs' | 'question' | 'plan' | null;
};

export type TicketRelative = {
  id: string;
  title: string;
  /** The Linear state type; null when the queue's tree does not say */
  state: string | null;
};

export type TicketTree = {
  parent: TicketRelative | null;
  siblings: TicketRelative[];
  children: TicketRelative[];
  /** The scheduler cut the children or the siblings short */
  truncated: boolean;
};

export type TicketSession = {
  id: string | null;
  state: string;
  detail: string | null;
  /** The host and kind of the sessions row; null when no row carries the id */
  host: string | null;
  kind: string | null;
  /** The newest heartbeat, ISO; null without one */
  lastSeen: string | null;
};

export type TicketPlan = { done: number; steps: number; next: string | null };

export type TicketSpend = Pick<
  UsagePayload['tickets'][number],
  'planning' | 'orchestrating' | 'implementing' | 'chat' | 'total'
>;

/** One event of the ticket's history, from the Linear activity or from GitHub */
export type TicketEvent = {
  /** In ms */
  at: number;
  text: string;
  source: 'activity' | 'github';
};

export type TicketState = {
  id: string;
  /** The Linear URL */
  url: string;
  /** The desk holds something about the ticket */
  known: boolean;
  linear: TicketLinear | null;
  queue: TicketQueue | null;
  tree: TicketTree | null;
  pr: WatchRef | null;
  /** The audit's real gaps on the ticket */
  gaps: QueueGap[] | null;
  /** The audit's candidates to check on the ticket */
  candidates: QueueGap[] | null;
  session: TicketSession | null;
  plan: TicketPlan | null;
  snooze: SnoozeRow | null;
  spend: TicketSpend | null;
  /** Newest first, at most ACTIVITY_MAX; null without any */
  activity: TicketEvent[] | null;
};

const issueOf = (m: Model, state: DeskState, id: string): Issue | undefined =>
  [...m.all, ...(state.data.closed ?? []), ...(state.data.ideas ?? [])].find(
    (i) => i.id === id
  );

const linearOf = (i: Issue | undefined): TicketLinear | null =>
  i
    ? {
        title: i.title,
        status: { name: i.status, type: i.statusType },
        labels: i.labels,
        priority: i.priority.value,
        url: i.url,
        updatedAt: i.updatedAt,
        completedAt: i.completedAt
      }
    : null;

const queueOf = (m: Model, id: string): TicketQueue | null => {
  const next = m.next.find((x) => x.ticket === id);
  const parked = m.parked.find((x) => x.ticket === id) ?? m.prWaits.get(id);
  const blocking = [
    ...(m.blockers.get(id) ?? []),
    ...(m.heldApprovals.find((x) => x.ticket === id)?.blockers ?? [])
  ].map((b) => b.ticket);
  if (next?.waitsFor?.kind === 'blocker')
    blocking.push(...next.waitsFor.tickets);
  const label = m.toLabel.find((x) => x.ticket === id);
  const review = m.prs.find((x) => x.ticket === id);
  const handoffs = m.handoffs.find((x) => x.ticket === id);
  const before = m.before.find((x) => x.ticket === id);
  const queue: TicketQueue = {
    next: next
      ? { reason: next.reason, detail: next.detail, waitsFor: next.waitsFor }
      : null,
    parked: parked
      ? {
          wait: parked.wait,
          since: parked.since,
          resolved: parked.resolved,
          outcome: parked.outcome
        }
      : null,
    held: m.held.tickets.includes(id),
    blockedBy: [...new Set(blocking)],
    toLabel: label ? { parent: label.parent } : null,
    review: review ? { pr: review.pr ?? null } : null,
    handoffs: handoffs?.items ?? [],
    apply: m.apply.get(id) ?? [],
    waiting: review
      ? 'review'
      : handoffs
        ? 'hand-offs'
        : before
          ? before.kind === 'plan'
            ? 'plan'
            : 'question'
          : null
  };
  const applies =
    queue.next !== null ||
    queue.parked !== null ||
    queue.held ||
    queue.blockedBy.length > 0 ||
    queue.toLabel !== null ||
    queue.review !== null ||
    queue.handoffs.length > 0 ||
    queue.apply.length > 0 ||
    queue.waiting !== null;
  return applies ? queue : null;
};

const relative = (n: QueueTreeNode): TicketRelative => ({
  id: n.ticket,
  title: n.title ?? '',
  state: n.state
});

/** The ticket's node at any depth of the tree, with the node it hangs under */
const findNode = (
  nodes: readonly QueueTreeNode[],
  id: string,
  parent: QueueTreeNode | null = null
): { node: QueueTreeNode; parent: QueueTreeNode | null } | null => {
  for (const n of nodes) {
    if (n.ticket === id) return { node: n, parent };
    const found = findNode(n.children, id, n);
    if (found) return found;
  }
  return null;
};

const treeOf = (m: Model, id: string): TicketTree | null => {
  const found = findNode(m.tree, id);
  if (!found) return null;
  const { node, parent } = found;
  return {
    parent: parent ? relative(parent) : null,
    siblings: (parent?.children ?? [])
      .filter((c) => c.ticket !== id)
      .map(relative),
    children: node.children.map(relative),
    truncated: node.truncated === true || parent?.truncated === true
  };
};

const sessionOf = (
  m: Model,
  state: DeskState,
  id: string
): TicketSession | null => {
  const s = m.session;
  if (!s || s.ticket !== id || s.state === 'ended') return null;
  const row = (state.data.sessions ?? []).find((r) => r.id === s.id);
  return {
    id: s.id ?? null,
    state: s.state,
    detail: s.detail ?? null,
    host: row?.host ?? null,
    kind: row?.kind ?? null,
    lastSeen: s.lastSeen ?? row?.last_seen ?? null
  };
};

const planOf = (d: Detail | undefined): TicketPlan | null =>
  d && d.steps > 0 ? { done: d.done, steps: d.steps, next: d.next } : null;

const spendOf = (state: DeskState, id: string): TicketSpend | null => {
  const t = state.data.usage?.tickets.find((x) => x.ticket === id);
  return t
    ? {
        planning: t.planning,
        orchestrating: t.orchestrating,
        implementing: t.implementing,
        chat: t.chat,
        total: t.total
      }
    : null;
};

/** The ticket's activity rows and its PR's GitHub events, newest first */
const eventsOf = (
  m: Model,
  state: DeskState,
  id: string,
  watch: WatchRef | null
): TicketEvent[] | null => {
  const n = Number(
    prOf(state.details, id, queuePr(m, id)) ?? watch?.entry.pr ?? NaN
  );
  const rows = (state.data.activity?.rows ?? [])
    .filter((r) => r.ticket === id)
    .map((r): TicketEvent => ({
      at: runTime(r.when),
      text: r.change,
      source: 'activity'
    }));
  const events = (state.data.githubEvents ?? [])
    .filter((e) => e.pr !== null && e.pr === n)
    .map((e): TicketEvent => ({
      at: Date.parse(e.updated_at),
      text: `PR ${n} ${e.action}`,
      source: 'github'
    }));
  const newest = [...rows, ...events]
    .sort((a, b) => b.at - a.at)
    .slice(0, ACTIVITY_MAX);
  return newest.length ? newest : null;
};

/** Everything the desk holds about a ticket; each part is null when it holds nothing for it */
export const ticketState = (
  m: Model,
  state: DeskState,
  id: string
): TicketState => {
  const linear = linearOf(issueOf(m, state, id));
  const queue = queueOf(m, id);
  const tree = treeOf(m, id);
  // The watch is keyed by ticket and can still hold an older PR's entry
  const known = prOf(state.details, id, queuePr(m, id));
  const watched = m.watch.get(id) ?? null;
  const pr =
    watched && (known === null || String(watched.entry.pr) === String(known))
      ? watched
      : null;
  const own = m.gaps.filter((g) => g.ticket === id);
  const gaps = own.filter(isRealGap);
  const candidates = own.filter((g) => !isRealGap(g));
  const session = sessionOf(m, state, id);
  const plan = planOf(state.details.get(id));
  const snooze =
    (state.data.snoozes ?? []).find((s) => s.ticket === id) ?? null;
  const spend = spendOf(state, id);
  const activity = eventsOf(m, state, id, pr);
  const parts = [
    linear,
    queue,
    tree,
    pr,
    gaps.length ? gaps : null,
    candidates.length ? candidates : null,
    session,
    plan,
    snooze,
    spend,
    activity
  ];
  return {
    id,
    url: linear?.url ?? LINEAR_ISSUE + id,
    known: parts.some((p) => p !== null),
    linear,
    queue,
    tree,
    pr,
    gaps: gaps.length ? gaps : null,
    candidates: candidates.length ? candidates : null,
    session,
    plan,
    snooze,
    spend,
    activity
  };
};
