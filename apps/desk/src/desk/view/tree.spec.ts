import { describe, expect, it } from 'vitest';

import { NO_TREE_FILTER, type TreeFilter } from '../state';
import type { QueueTreeNode } from '../types';

import {
  filterTree,
  finished,
  gapTone,
  hasGap,
  hasPosition,
  placeText,
  stateName,
  stateTone,
  treePath,
  worstChild,
  worstTone
} from './tree';

const node = (
  ticket: string,
  state: string,
  over: Partial<QueueTreeNode> = {}
): QueueTreeNode => ({
  ticket,
  title: null,
  state,
  label: null,
  pr: null,
  position: null,
  waiting: false,
  blockers: [],
  gaps: [],
  children: [],
  ...over
});

const real = (kind: string) => ({ kind, candidate: false });
const cand = (kind: string) => ({ kind, candidate: true });

const TREE: QueueTreeNode[] = [
  node('A', 'completed', {
    children: [node('A1', 'completed'), node('A2', 'canceled')]
  }),
  node('B', 'completed', {
    children: [node('B1', 'completed'), node('B2', 'started', { position: 2 })]
  }),
  node('C', 'started', { gaps: [real('label-on-closed')], position: 1 }),
  node('D', 'canceled'),
  node('E', 'started', {
    children: [
      node('E1', 'started', { gaps: [real('stale')] }),
      node('E2', 'started')
    ]
  }),
  node('F', 'completed', { gaps: [cand('done-with-open-rows')] })
];

const only = (over: Partial<TreeFilter>): TreeFilter => ({
  ...NO_TREE_FILTER,
  ...over
});

describe('filterTree', () => {
  it.each([
    ['nothing: the open roots', {}, ['B', 'C', 'E', 'F']],
    [
      'Closed: adds the finished roots with no gap',
      { closed: true },
      ['A', 'B', 'C', 'D', 'E', 'F']
    ],
    ['Gaps', { gaps: true }, ['C', 'E', 'F']],
    ['Not queued', { unqueued: true }, ['E', 'F']],
    ['Gaps and Not queued', { gaps: true, unqueued: true }, ['E', 'F']],
    ['Closed and Gaps', { closed: true, gaps: true }, ['C', 'E', 'F']]
  ] satisfies [string, Partial<TreeFilter>, string[]][])(
    'keeps the roots for %s',
    (_name, over, kept) => {
      expect(filterTree(TREE, only(over)).map((r) => r.ticket)).toEqual(kept);
    }
  );

  it('keeps all the children of a kept root', () => {
    const [root] = filterTree(TREE, only({ gaps: true })).slice(1);
    expect(root?.children.map((c) => c.ticket)).toEqual(['E1', 'E2']);
  });

  it('counts a finished root with a gap as open', () => {
    expect(
      filterTree(
        [node('G', 'completed', { gaps: [real('x')] })],
        NO_TREE_FILTER
      )
    ).toHaveLength(1);
  });

  it('counts a finished root whose children were cut short as open', () => {
    const cut = node('H', 'completed', {
      truncated: true,
      children: [node('H1', 'completed')]
    });
    expect(filterTree([cut], NO_TREE_FILTER)).toHaveLength(1);
  });
});

describe('finished', () => {
  it.each([
    ['completed', true],
    ['canceled', true],
    ['duplicate', true],
    ['started', false]
  ])('a %s ticket is finished: %s', (state, expected) => {
    expect(finished(node('X', state))).toBe(expected);
  });

  it('counts a duplicate root as closed', () => {
    expect(filterTree([node('Y', 'duplicate')], NO_TREE_FILTER)).toHaveLength(
      0
    );
  });
});

describe('hasGap and hasPosition', () => {
  it('look at the root and its children', () => {
    expect(hasGap(TREE[4] ?? node('x', 'started'))).toBe(true);
    expect(hasGap(TREE[3] ?? node('x', 'started'))).toBe(false);
    expect(hasPosition(TREE[1] ?? node('x', 'started'))).toBe(true);
    expect(hasPosition(TREE[4] ?? node('x', 'started'))).toBe(false);
  });
});

describe('Not queued', () => {
  it('counts a waiting ticket, or a deep one with a position, as queued', () => {
    const waiting = node('W', 'started', { waiting: true });
    const deep = node('R', 'started', {
      children: [
        node('M', 'started', {
          children: [node('L', 'started', { position: 3 })]
        })
      ]
    });
    const plain = node('P', 'started');
    expect(
      filterTree([waiting, deep, plain], only({ unqueued: true })).map(
        (n) => n.ticket
      )
    ).toEqual(['P']);
  });
});

describe('treePath', () => {
  const tree = [
    node('R', 'started', {
      children: [
        node('M', 'started', { children: [node('L', 'started')] }),
        node('N', 'started')
      ]
    }),
    node('S', 'started')
  ];

  it('runs from the root down to a nested ticket', () => {
    expect(treePath(tree, 'L')).toEqual(['R', 'M', 'L']);
    expect(treePath(tree, 'N')).toEqual(['R', 'N']);
  });

  it('is the root alone for a root', () => {
    expect(treePath(tree, 'S')).toEqual(['S']);
    expect(treePath(tree, 'R')).toEqual(['R']);
  });

  it('is null when the tree does not hold the ticket', () => {
    expect(treePath(tree, 'X')).toBeNull();
    expect(treePath([], 'R')).toBeNull();
  });
});

describe('worstChild', () => {
  const root = (children: QueueTreeNode[]) =>
    node('R', 'started', { children });

  it('ranks a real gap over a candidate over a blocker', () => {
    const r = node('1', 'started', { gaps: [real('stale')] });
    const c = node('2', 'started', { gaps: [cand('untouched')] });
    const block = node('3', 'started', { blockers: ['COD-9'] });
    expect(worstChild(root([block, c, r]))).toEqual({
      kind: 'conflict',
      text: 'stale'
    });
    expect(worstChild(root([block, c]))).toEqual({
      kind: 'held',
      text: 'untouched'
    });
    expect(worstChild(root([block]))).toEqual({
      kind: 'blocked',
      text: 'blocked by COD-9'
    });
    expect(worstChild(root([node('4', 'started')]))).toBeNull();
  });

  it('reads grandchildren too', () => {
    const deep = node('2', 'started', { gaps: [real('stale')] });
    expect(
      worstChild(root([node('1', 'started', { children: [deep] })]))
    ).toEqual({ kind: 'conflict', text: 'stale' });
  });

  it('ignores the root’s own gaps', () => {
    expect(
      worstChild(node('R', 'started', { gaps: [real('stale')] }))
    ).toBeNull();
  });
});

describe('stateName and stateTone', () => {
  it.each([
    ['unstarted', 'todo', 'muted'],
    ['started', 'in progress', 'info'],
    ['completed', 'done', 'ok'],
    ['canceled', 'canceled', 'muted'],
    ['backlog', 'backlog', 'muted'],
    ['triage', 'triage', 'muted'],
    ['weird', 'weird', 'muted']
  ])('%s is %s in the %s tone', (state, name, tone) => {
    expect(stateName(state)).toBe(name);
    expect(stateTone(state)).toBe(tone);
  });

  it('names none for a ticket without a state', () => {
    expect(stateName(null)).toBeNull();
  });
});

describe('placeText', () => {
  it('is the position, waiting, not queued, or none for a finished ticket', () => {
    expect(placeText(node('COD-1', 'started', { position: 3 }))).toBe('#3');
    expect(placeText(node('COD-1', 'started', { waiting: true }))).toBe(
      'waiting'
    );
    expect(placeText(node('COD-1', 'started'))).toBe('not queued');
    expect(placeText(node('COD-1', 'completed'))).toBeNull();
  });
});

describe('gapTone and worstTone', () => {
  it('marks a real gap bad and a candidate or blocker warn', () => {
    expect(gapTone(false)).toBe('bad');
    expect(gapTone(true)).toBe('warn');
    expect(worstTone({ kind: 'conflict', text: 'x' })).toBe('bad');
    expect(worstTone({ kind: 'held', text: 'x' })).toBe('warn');
    expect(worstTone({ kind: 'blocked', text: 'x' })).toBe('warn');
  });
});
