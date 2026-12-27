import type { Model } from '../model';
import { type Detail, NO_TREE_FILTER } from '../state';
import type { QueueTreeNode } from '../types';

import { type PrTone, livePr, prStateText, prTone } from './pr';
import type { StatusTone } from './queue';
import {
  filterTree,
  finished,
  stateName,
  stateTone,
  treeContext
} from './tree';

// The phone Tickets page's rows: the queue tree's open tickets, flattened. Pure.

/** A ticket's PR as the row shows it: its number, the state GitHub last told and that state's tone */
export type PhoneTicketPr = { number: number; state: string; tone: PrTone };

export type PhoneTicketRow = {
  id: string;
  title: string;
  /** The Linear state's name as the tree's badge words it; empty without one */
  agentState: string;
  agentTone: StatusTone;
  pr: PhoneTicketPr | null;
  /** 0 for a root, 1 for a sub-issue at any depth, flattened under its nearest listed parent */
  depth: 0 | 1;
  /** The nearest listed ticket above; null for a root */
  parent: string | null;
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

/**
 * The open tickets of the queue tree, in the order its roots are listed (the Open show without
 * finished branches). A sub-issue follows its parent; a finished ticket is left out but its open
 * children stay, under the nearest listed ancestor.
 */
export const phoneTicketRows = (
  m: Model,
  details: ReadonlyMap<string, Detail>
): PhoneTicketRow[] => {
  const roots = filterTree(m.tree, NO_TREE_FILTER, treeContext(m));
  const rows: PhoneTicketRow[] = [];
  const walk = (node: QueueTreeNode, parent: string | null): void => {
    const listed = !finished(node);
    if (listed)
      rows.push({
        id: node.ticket,
        title: node.title || m.get(node.ticket).title,
        agentState: stateName(node.state) ?? '',
        agentTone: stateTone(node.state),
        pr: prOfRow(m, details, node),
        depth: parent === null ? 0 : 1,
        parent
      });
    for (const child of node.children)
      walk(child, listed ? node.ticket : parent);
  };
  for (const root of roots) walk(root, null);
  return rows;
};
