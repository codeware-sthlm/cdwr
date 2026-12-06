import { isClosed } from '../../linear';
import type { TreeFilter } from '../state';
import type { QueueTreeNode } from '../types';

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

/** Finished in full and nothing to check: the roots Closed adds */
export const closedRoot = (root: QueueTreeNode): boolean =>
  finishedInFull(root) && !hasGap(root);

/**
 * The roots to list: the open ones, plus the closed ones with Closed. Gaps keeps a root with a gap
 * itself or in a child, Not queued one the queue would never pick. A kept root keeps all its children.
 */
export const filterTree = (
  tree: readonly QueueTreeNode[],
  filter: TreeFilter
): QueueTreeNode[] =>
  tree.filter(
    (root) =>
      (filter.closed || !closedRoot(root)) &&
      (!filter.gaps || hasGap(root)) &&
      (!filter.unqueued || !hasPosition(root))
  );

/** The tickets from a root down to the ticket, both included; null when the tree does not hold it */
export const treePath = (
  tree: readonly QueueTreeNode[],
  ticket: string
): string[] | null => {
  for (const node of tree) {
    if (node.ticket === ticket) return [ticket];
    const below = treePath(node.children, ticket);
    if (below) return [node.ticket, ...below];
  }
  return null;
};

/** What a closed root shows of its children: the worst thing on any of them, as a chip kind and text */
export type Worst = { kind: 'conflict' | 'held' | 'blocked'; text: string };

/** The most severe chip among the descendants: a real gap, then a candidate, then a blocker; null with none */
export const worstChild = (root: QueueTreeNode): Worst | null => {
  const kids = root.children.flatMap(nodes);
  const gaps = kids.flatMap((c) => c.gaps);
  const real = gaps.find((g) => !g.candidate);
  if (real) return { kind: 'conflict', text: real.kind };
  const candidate = gaps[0];
  if (candidate) return { kind: 'held', text: candidate.kind };
  const blocker = kids.flatMap((c) => c.blockers)[0];
  return blocker ? { kind: 'blocked', text: `blocked by ${blocker}` } : null;
};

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
