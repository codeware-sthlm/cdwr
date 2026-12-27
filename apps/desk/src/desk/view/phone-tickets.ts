import { isAgentLabel } from '../constants';
import type { Model } from '../model';
import { type Detail, NO_TREE_FILTER, type TreeShow } from '../state';
import type { QueueTreeNode } from '../types';

import { type PrTone, livePr, prStateText, prTone } from './pr';
import { AGENT_BADGE, type StatusTone } from './queue';
import {
  type TreeContext,
  activeNode,
  descendantProgress,
  filterTree,
  finished,
  placeText,
  treeContext,
  worstOwn,
  worstTone
} from './tree';

// The phone Tickets page's rows: the queue tree's open tickets, flattened. Pure.

/** What the phone's switch lists: the open tickets, those the agent works on or that wait on you, or the finished ones */
export type PhoneShow = 'open' | 'active' | 'done';

/** The phone's show for the tree's: the shows the phone has no button for read as Open */
export const phoneShowOf = (show: TreeShow): PhoneShow =>
  show === 'active' || show === 'done' ? show : 'open';

/** A ticket's PR as the row shows it: its number, the state GitHub last told and that state's tone */
export type PhoneTicketPr = { number: number; state: string; tone: PrTone };

export type PhoneTicketRow = {
  id: string;
  title: string;
  /** The ticket's agent label as a word (`needs input`, `review`, ...); `not queued` without one */
  agentState: string;
  agentTone: StatusTone;
  /** The worst on the ticket as the tree words it: a gap, else a blocker; null with none */
  chip: { text: string; tone: StatusTone } | null;
  pr: PhoneTicketPr | null;
  /** The line under the title: the PR and its state, or `no PR`, the progress of the parts and the place in the queue */
  line: string;
  /** 0 for a root, 1 for a sub-issue at any depth, flattened under its nearest listed parent */
  depth: 0 | 1;
  /** The nearest listed ticket above; null for a root */
  parent: string | null;
  /** The agent works on the ticket or it waits on you, or a sub-issue of it does: Active lists it */
  active: boolean;
};

/** The badge of a ticket: its agent label, else its place in the queue; one the desk does not name, with no place, is not queued */
const agentBadge = (
  node: QueueTreeNode
): Pick<PhoneTicketRow, 'agentState' | 'agentTone'> => {
  const { label } = node;
  if (label && isAgentLabel(label)) {
    const { word, tone } = AGENT_BADGE[label];
    return { agentState: word, agentTone: tone };
  }
  if (node.position !== null)
    return { agentState: 'queued', agentTone: 'muted' };
  if (node.waiting) return { agentState: 'waiting', agentTone: 'muted' };
  return { agentState: 'not queued', agentTone: 'muted' };
};

const chipOf = (node: QueueTreeNode): PhoneTicketRow['chip'] => {
  const worst = worstOwn(node);
  return worst ? { text: worst.text, tone: worstTone(worst) } : null;
};

const prOfRow = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  node: QueueTreeNode
): PhoneTicketPr | null => {
  const { n, live } = livePr(m, details, { ticket: node.ticket, pr: node.pr });
  if (n === null) return null;
  return {
    number: Number(n),
    // As the PR pill words it: a PR no event has reached yet is queued
    state: !live
      ? 'queued'
      : live.state
        ? prStateText(live.state)
        : live.action,
    tone: live ? prTone(live.state) : 'neutral'
  };
};

const lineOf = (node: QueueTreeNode, pr: PhoneTicketPr | null): string => {
  // Over every descendant: the rows list those below a finished part under this ticket too
  const progress = node.children.length ? descendantProgress(node) : null;
  const place = placeText(node);
  return [
    pr
      ? `PR ${pr.number} · ${pr.state}`
      : // A parent says how far its parts are instead
        progress
        ? null
        : 'no PR',
    progress
      ? `${progress.done} of ${progress.total}${progress.more ? '+' : ''} parts done`
      : null,
    place === 'waiting'
      ? place
      : place?.startsWith('#')
        ? `queue ${place}`
        : null
  ]
    .filter((part) => part !== null)
    .join(' · ');
};

/** The agent works on the ticket or it waits on you: the tree's Active, and a ticket that asks for input */
const activeOnPhone = (node: QueueTreeNode, ctx: TreeContext): boolean =>
  activeNode(node, ctx) ||
  (!finished(node) && node.label === 'agent:needs-input');

/**
 * The open tickets of the queue tree, in the order its roots are listed (the Open show without
 * finished branches), each flagged `active`. A sub-issue follows its parent; a finished ticket is
 * left out but its open children stay, under the nearest listed ancestor. One walk: the Active
 * show is `activeRows` of these. Done has no rows here: it reads the Done list.
 */
export const phoneTicketRows = (
  m: Model,
  details: ReadonlyMap<string, Detail>
): PhoneTicketRow[] => {
  const ctx = treeContext(m);
  const roots = filterTree(m.tree, NO_TREE_FILTER, ctx);
  const rows: PhoneTicketRow[] = [];
  /** Lists the node and what is below it; says whether the ticket or a sub-issue of it is active */
  const walk = (node: QueueTreeNode, parent: string | null): boolean => {
    const listed = !finished(node);
    const at = rows.length;
    if (listed) {
      const pr = prOfRow(m, details, node);
      rows.push({
        id: node.ticket,
        title: node.title || m.get(node.ticket).title,
        ...agentBadge(node),
        chip: chipOf(node),
        pr,
        line: lineOf(node, pr),
        depth: parent === null ? 0 : 1,
        parent,
        active: false
      });
    }
    let active = activeOnPhone(node, ctx);
    for (const child of node.children)
      if (walk(child, listed ? node.ticket : parent)) active = true;
    const row = rows[at];
    if (listed && row) rows[at] = { ...row, active };
    return active;
  };
  for (const root of roots) walk(root, null);
  return rows;
};

/** The rows of the Active show: the active tickets, and a parent kept as context for an active part */
export const activeRows = (rows: readonly PhoneTicketRow[]): PhoneTicketRow[] =>
  rows.filter((r) => r.active);
