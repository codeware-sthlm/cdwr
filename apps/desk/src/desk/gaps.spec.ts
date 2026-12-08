import { describe, expect, it } from 'vitest';

import type { GapDismissalRow } from '../supabase';

import {
  dismissedGaps,
  dismissedIds,
  isGapDismissed,
  openGaps,
  openTree,
  treeGapId
} from './gaps';
import type { QueueGap, QueueTreeNode } from './types';

const gap = (id: string): QueueGap => {
  const [ticket, kind] = id.split(':');
  return { id, ticket, kind, what: `${ticket} is ${kind}`, fix: 'fix it' };
};

const row = (
  gap_id: string,
  at = '2026-10-29T10:00:00Z',
  note: string | null = null
): GapDismissalRow => ({ gap_id, at, actor: 'desk', note });

const node = (
  ticket: string,
  kinds: string[],
  children: QueueTreeNode[] = []
): QueueTreeNode => ({
  ticket,
  title: null,
  state: null,
  label: null,
  pr: null,
  position: null,
  waiting: false,
  blockers: [],
  gaps: kinds.map((kind) => ({ kind, candidate: false })),
  children
});

describe('gap dismissals', () => {
  it('names a tree gap as the audit does', () => {
    expect(treeGapId('COD-3', 'stale')).toBe('COD-3:stale');
  });

  it('knows no dismissed gap before the dismissals have loaded', () => {
    expect(dismissedIds(null).size).toBe(0);
    const ids = dismissedIds([row('COD-3:stale')]);
    expect(isGapDismissed(ids, 'COD-3:stale')).toBe(true);
  });

  it('drops the audit entries a dismissal names, keeping the audit order', () => {
    const audit = [gap('COD-1:stale'), gap('COD-2:stale'), gap('COD-3:stale')];
    expect(
      openGaps(audit, dismissedIds([row('COD-2:stale')])).map((g) => g.id)
    ).toEqual(['COD-1:stale', 'COD-3:stale']);
    expect(openGaps(audit, dismissedIds(null))).toHaveLength(3);
  });

  it('lists the dismissed entries newest first, and not a dismissal whose gap left the audit', () => {
    const audit = [gap('COD-1:stale'), gap('COD-2:stale')];
    const listed = dismissedGaps(audit, [
      row('COD-1:stale', '2026-10-29T09:00:00Z', 'old'),
      row('COD-9:gone'),
      row('COD-2:stale', '2026-10-29T11:00:00Z', 'new')
    ]);
    expect(listed.map((d) => [d.gap.id, d.note])).toEqual([
      ['COD-2:stale', 'new'],
      ['COD-1:stale', 'old']
    ]);
    expect(dismissedGaps(audit, null)).toEqual([]);
  });

  it('drops the tree gaps a dismissal names at any depth', () => {
    const tree = [node('COD-7', ['a'], [node('COD-8', ['a', 'b'])])];
    const open = openTree(tree, dismissedIds([row('COD-8:a'), row('COD-7:a')]));
    expect(open[0].gaps).toEqual([]);
    expect(open[0].children[0].gaps.map((g) => g.kind)).toEqual(['b']);
    // The tree it was given stays as it was
    expect(tree[0].gaps).toHaveLength(1);
  });
});
