import { type Issue, isClosed } from '../../linear';
import type { TreeFilter, TreeShow } from '../state';
import type { QueueTreeNode, SessionState } from '../types';

import type { StatusTone } from './queue';

// The Ticket tree's filters and roll-ups: which roots the page lists, and what a closed root shows

/** Done, canceled or a duplicate: nothing left to do on the ticket */
export const finished = (node: QueueTreeNode): boolean => isClosed(node.state);

/** A root and every descendant, in order */
const nodes = (root: QueueTreeNode): QueueTreeNode[] => [
  root,
  ...root.children.flatMap(nodes)
];

/** The queue picks the ticket, or waits on something for it */
const queued = (n: QueueTreeNode): boolean => n.position !== null || n.waiting;

/** The root and all its children are finished; a node with children cut short never is */
export const finishedInFull = (root: QueueTreeNode): boolean =>
  nodes(root).every((n) => finished(n) && !n.truncated);

/** A gap, real or candidate, on the root or a descendant */
export const hasGap = (root: QueueTreeNode): boolean =>
  nodes(root).some((n) => n.gaps.length > 0);

/** The queue would pick the root or a descendant, or waits on something for one */
export const hasPosition = (root: QueueTreeNode): boolean =>
  nodes(root).some(queued);

/** A blocker on the root or a descendant */
export const hasBlocker = (root: QueueTreeNode): boolean =>
  nodes(root).some((n) => n.blockers.length > 0);

/** Finished in full with no gap or blocker anywhere in it: folded away unless finished ones are shown */
export const closedBranch = (node: QueueTreeNode): boolean =>
  finishedInFull(node) && !hasGap(node) && !hasBlocker(node);

/** What the tree needs to know beyond the nodes: the ticket a live session works on */
export type TreeContext = { liveTicket: string | null };

/** A session state that counts as live: alive or waiting */
export const isLiveState = (state: string | null | undefined): boolean =>
  state === 'alive' || state === 'waiting';

/** The ticket of a session that is alive or waiting; none for an ended one */
export const liveTicketOf = (
  session: SessionState | null | undefined
): string | null =>
  session && isLiveState(session.state) ? (session.ticket ?? null) : null;

/** The tree context of a queue view */
export const treeContext = (m: {
  session: SessionState | null;
}): TreeContext => ({
  liveTicket: liveTicketOf(m.session)
});

/** An open ticket in progress, with a pull request, the live session's, queued or waiting */
export const activeNode = (n: QueueTreeNode, ctx: TreeContext): boolean =>
  !finished(n) &&
  (n.state === 'started' ||
    n.pr !== null ||
    n.ticket === ctx.liveTicket ||
    queued(n));

/** An open ticket in progress, with a pull request, the live session's, queued or waiting: on the root or a descendant */
export const isActive = (root: QueueTreeNode, ctx: TreeContext): boolean =>
  nodes(root).some((n) => activeNode(n, ctx));

/** Whether a root belongs to a show */
const SHOWS: Record<
  TreeShow,
  (root: QueueTreeNode, ctx: TreeContext) => boolean
> = {
  open: () => true,
  gaps: hasGap,
  unqueued: (root) => !hasPosition(root),
  active: isActive,
  // Done is a flat list of its own, not a filter of the tree
  done: () => false
};

/**
 * The roots to list: those the show keeps (open: all, gaps: a gap in the root or a child, unqueued:
 * one the queue would never pick, active: work under way, queued or waiting), without the closed ones unless finished
 * ones are shown. A kept root keeps all its children.
 */
export const filterTree = (
  tree: readonly QueueTreeNode[],
  filter: TreeFilter,
  ctx: TreeContext
): QueueTreeNode[] =>
  tree.filter(
    (root) =>
      (filter.finished || !closedBranch(root)) && SHOWS[filter.show](root, ctx)
  );

/** How many roots each tree show lists, so a count always equals what a click lists; Done counts its own rows */
export const showCounts = (
  tree: readonly QueueTreeNode[],
  finishedShown: boolean,
  ctx: TreeContext
): Record<Exclude<TreeShow, 'done'>, number> => ({
  open: filterTree(tree, { show: 'open', finished: finishedShown }, ctx).length,
  gaps: filterTree(tree, { show: 'gaps', finished: finishedShown }, ctx).length,
  unqueued: filterTree(tree, { show: 'unqueued', finished: finishedShown }, ctx)
    .length,
  active: filterTree(tree, { show: 'active', finished: finishedShown }, ctx)
    .length
});

/** A row of the Done list */
export type DoneRow = {
  ticket: string;
  title: string;
  completedAt: string | null;
};

/** The Done list's rows, the newest finished first; one without a date last */
export const doneRows = (issues: readonly Issue[]): DoneRow[] =>
  issues
    .map((i) => ({
      ticket: i.id,
      title: i.title,
      completedAt: i.completedAt
    }))
    .sort((a, b) => {
      if (a.completedAt === b.completedAt) return 0;
      if (a.completedAt === null) return 1;
      if (b.completedAt === null) return -1;
      return Date.parse(b.completedAt) - Date.parse(a.completedAt);
    });

const NO_KEEP: ReadonlySet<string> = new Set();

/** The children to list, and how many direct children are folded; all shown with `showFinished`, and a child in `keep` is never folded */
export const visibleChildren = (
  node: QueueTreeNode,
  showFinished: boolean,
  keep: ReadonlySet<string> = NO_KEEP
): { shown: QueueTreeNode[]; hidden: number } => {
  if (showFinished) return { shown: node.children, hidden: 0 };
  const shown = node.children.filter(
    (c) => !closedBranch(c) || keep.has(c.ticket)
  );
  return { shown, hidden: node.children.length - shown.length };
};

/** The closed branches under a node, each counted once and not descended into */
const foldedBranches = (node: QueueTreeNode): number =>
  node.children.reduce(
    (sum, c) => sum + (closedBranch(c) ? 1 : foldedBranches(c)),
    0
  );

/** The branches Show finished adds back for a show; per-branch overrides are ignored */
export const hiddenBranches = (
  tree: readonly QueueTreeNode[],
  show: TreeShow,
  ctx: TreeContext
): number =>
  filterTree(tree, { show, finished: true }, ctx).reduce(
    (sum, root) => sum + (closedBranch(root) ? 1 : foldedBranches(root)),
    0
  );

/** How many of a node's direct children are finished, and whether more were cut short */
export const childProgress = (
  node: QueueTreeNode
): { done: number; total: number; more: boolean } => ({
  done: node.children.filter(finished).length,
  total: node.children.length,
  more: node.truncated === true
});

/** How many of all a node's descendants, at any depth, are finished, and whether any list was cut short */
export const descendantProgress = (
  node: QueueTreeNode
): { done: number; total: number; more: boolean } => {
  const below = node.children.flatMap(nodes);
  return {
    done: below.filter(finished).length,
    total: below.length,
    more: nodes(node).some((n) => n.truncated === true)
  };
};

/** The tickets from the root down to the ticket's parent; empty for a root or an unknown ticket */
export const pathTo = (
  tree: readonly QueueTreeNode[],
  ticket: string
): string[] => {
  const walk = (node: QueueTreeNode, trail: string[]): string[] | null => {
    if (node.ticket === ticket) return trail;
    for (const child of node.children) {
      const found = walk(child, [...trail, node.ticket]);
      if (found) return found;
    }
    return null;
  };
  for (const root of tree) {
    const found = walk(root, []);
    if (found) return found;
  }
  return [];
};

/** What a closed root shows of its children: the worst thing on any of them, as a chip kind and text */
export type Worst = { kind: 'conflict' | 'held' | 'blocked'; text: string };

/** The most severe chip among the given tickets: a real gap, then a candidate, then a blocker; null with none */
const worstOf = (kids: readonly QueueTreeNode[]): Worst | null => {
  const gaps = kids.flatMap((c) => c.gaps);
  const real = gaps.find((g) => !g.candidate);
  if (real) return { kind: 'conflict', text: real.kind };
  const candidate = gaps[0];
  if (candidate) return { kind: 'held', text: candidate.kind };
  const blocker = kids.flatMap((c) => c.blockers)[0];
  return blocker ? { kind: 'blocked', text: `blocked by ${blocker}` } : null;
};

/** The most severe chip among the descendants */
export const worstChild = (root: QueueTreeNode): Worst | null =>
  worstOf(root.children.flatMap(nodes));

/** The most severe chip on the ticket itself */
export const worstOwn = (node: QueueTreeNode): Worst | null => worstOf([node]);

/** A Linear state type and the name a row shows for it */
const STATE_NAME: ReadonlyMap<string, string> = new Map([
  ['triage', 'triage'],
  ['backlog', 'backlog'],
  ['unstarted', 'todo'],
  ['started', 'in progress'],
  ['completed', 'done'],
  ['canceled', 'canceled']
]);

/** The name of a state type; an unknown one raw, none for a ticket without one */
export const stateName = (state: string | null): string | null =>
  state ? (STATE_NAME.get(state) ?? state) : null;

/** The tone of a state's badge: done is ok, in progress info, the rest muted */
export const stateTone = (state: string | null): StatusTone =>
  state === 'completed' ? 'ok' : state === 'started' ? 'info' : 'muted';

/** Where the queue puts an open ticket: `#n`, `waiting`, or `not queued`; none for a finished one */
export const placeText = (node: QueueTreeNode): string | null =>
  node.position !== null
    ? `#${node.position}`
    : finished(node)
      ? null
      : node.waiting
        ? 'waiting'
        : 'not queued';

/** A gap's tone: a real one is bad, a candidate to check is warn */
export const gapTone = (candidate: boolean): StatusTone =>
  candidate ? 'warn' : 'bad';

/** The tone of a collapsed root's worst child */
export const worstTone = (worst: Worst): StatusTone =>
  worst.kind === 'conflict' ? 'bad' : 'warn';
