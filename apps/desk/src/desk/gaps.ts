import type { GapDismissalRow } from '../supabase';

import type { QueueGap, QueueTreeNode } from './types';

/** The id of a gap on a tree node, as the audit names it */
export const treeGapId = (ticket: string, kind: string): string =>
  `${ticket}:${kind}`;

/** The ids of the gaps a dismissal names; empty before the dismissals have loaded */
export const dismissedIds = (
  dismissals: readonly GapDismissalRow[] | null
): ReadonlySet<string> => new Set((dismissals ?? []).map((d) => d.gap_id));

/** Whether a dismissal names the gap with this id */
export const isGapDismissed = (
  dismissed: ReadonlySet<string>,
  id: string
): boolean => dismissed.has(id);

/** The audit's entries that no dismissal names, in the audit's order */
export const openGaps = (
  audit: readonly QueueGap[],
  dismissed: ReadonlySet<string>
): QueueGap[] => audit.filter((g) => !isGapDismissed(dismissed, g.id));

/** A dismissed audit entry with the note it was dismissed with */
export type DismissedGap = {
  gap: QueueGap;
  at: string;
  note: string | null;
};

/** The audit's entries a dismissal names, newest dismissal first; a dismissal whose gap left the audit is not listed */
export const dismissedGaps = (
  audit: readonly QueueGap[],
  dismissals: readonly GapDismissalRow[] | null
): DismissedGap[] => {
  const byId = new Map(audit.map((g) => [g.id, g]));
  return [...(dismissals ?? [])]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .flatMap((d) => {
      const gap = byId.get(d.gap_id);
      return gap ? [{ gap, at: d.at, note: d.note }] : [];
    });
};

/** The tree without the gaps a dismissal names, at any depth */
export const openTree = (
  tree: readonly QueueTreeNode[],
  dismissed: ReadonlySet<string>
): QueueTreeNode[] =>
  tree.map((node) => ({
    ...node,
    gaps: node.gaps.filter(
      (g) => !isGapDismissed(dismissed, treeGapId(node.ticket, g.kind))
    ),
    children: openTree(node.children, dismissed)
  }));
