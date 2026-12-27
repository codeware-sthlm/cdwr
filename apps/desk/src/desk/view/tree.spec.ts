import { describe, expect, it } from 'vitest';

import type { Issue } from '../../linear';
import { NO_TREE_FILTER, type TreeFilter, type TreeShow } from '../state';
import type { QueueTreeNode, SessionState } from '../types';

import {
  type TreeContext,
  childProgress,
  closedBranch,
  descendantProgress,
  doneRows,
  filterTree,
  finished,
  gapTone,
  hasGap,
  hasPosition,
  hiddenBranches,
  isActive,
  liveTicketOf,
  pathTo,
  placeText,
  showCounts,
  stateName,
  stateTone,
  visibleChildren,
  worstChild,
  worstOwn,
  worstTone
} from './tree';

const NO_CTX: TreeContext = { liveTicket: null };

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

describe('closedBranch', () => {
  it.each([
    [
      'finished with finished children',
      node('X', 'completed', {
        children: [node('X1', 'completed')]
      }),
      true
    ],
    [
      'finished with a gap',
      node('X', 'completed', { gaps: [real('x')] }),
      false
    ],
    [
      'finished with a gap in a child',
      node('X', 'completed', {
        children: [node('X1', 'completed', { gaps: [cand('x')] })]
      }),
      false
    ],
    [
      'finished with a blocker',
      node('X', 'completed', { blockers: ['COD-9'] }),
      false
    ],
    [
      'finished with a blocker in a child',
      node('X', 'completed', {
        children: [node('X1', 'completed', { blockers: ['COD-9'] })]
      }),
      false
    ],
    [
      'finished with children cut short',
      node('X', 'completed', { truncated: true }),
      false
    ],
    [
      'finished with an open child',
      node('X', 'completed', { children: [node('X1', 'started')] }),
      false
    ],
    ['open', node('X', 'started'), false]
  ] satisfies [string, QueueTreeNode, boolean][])(
    'a node %s: %s',
    (_name, n, expected) => {
      expect(closedBranch(n)).toBe(expected);
    }
  );
});

describe('filterTree', () => {
  it.each([
    ['open', { show: 'open', finished: false }, ['B', 'C', 'E', 'F']],
    [
      'open with finished',
      { show: 'open', finished: true },
      ['A', 'B', 'C', 'D', 'E', 'F']
    ],
    ['gaps', { show: 'gaps', finished: false }, ['C', 'E', 'F']],
    ['gaps with finished', { show: 'gaps', finished: true }, ['C', 'E', 'F']],
    ['unqueued', { show: 'unqueued', finished: false }, ['E', 'F']],
    [
      'unqueued with finished',
      { show: 'unqueued', finished: true },
      ['A', 'D', 'E', 'F']
    ]
  ] satisfies [string, TreeFilter, string[]][])(
    'keeps the roots for %s',
    (_name, filter, kept) => {
      expect(filterTree(TREE, filter, NO_CTX).map((r) => r.ticket)).toEqual(
        kept
      );
    }
  );

  it('lists no root for Done, which is not a tree filter', () => {
    expect(filterTree(TREE, { show: 'done', finished: true }, NO_CTX)).toEqual(
      []
    );
  });

  it('keeps all the children of a kept root', () => {
    const [root] = filterTree(TREE, only({ show: 'gaps' }), NO_CTX).slice(1);
    expect(root?.children.map((c) => c.ticket)).toEqual(['E1', 'E2']);
  });

  it('counts a finished root with a gap as open', () => {
    expect(
      filterTree(
        [node('G', 'completed', { gaps: [real('x')] })],
        NO_TREE_FILTER,
        NO_CTX
      )
    ).toHaveLength(1);
  });

  it('counts a finished root whose children were cut short as open', () => {
    const cut = node('H', 'completed', {
      truncated: true,
      children: [node('H1', 'completed')]
    });
    expect(filterTree([cut], NO_TREE_FILTER, NO_CTX)).toHaveLength(1);
  });
});

describe('doneRows', () => {
  const done = (id: string, completedAt: string | null): Issue => ({
    id,
    title: `Title ${id}`,
    priority: { value: 2 },
    status: 'Done',
    statusType: 'completed',
    labels: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    url: `https://linear.app/${id}`,
    completedAt,
    canceledAt: null,
    prReady: false
  });

  it('sorts the newest finished first and a ticket without a date last', () => {
    const rows = doneRows([
      done('COD-1', '2026-10-01T09:00:00.000Z'),
      done('COD-2', null),
      done('COD-3', '2026-11-01T09:00:00.000Z'),
      done('COD-4', '2026-10-15T09:00:00.000Z')
    ]);
    expect(rows.map((r) => r.ticket)).toEqual([
      'COD-3',
      'COD-4',
      'COD-1',
      'COD-2'
    ]);
    expect(rows[0]).toEqual({
      ticket: 'COD-3',
      title: 'Title COD-3',
      completedAt: '2026-11-01T09:00:00.000Z'
    });
  });

  it('leaves the issues alone', () => {
    const issues = [done('COD-1', '2026-10-01T00:00:00.000Z')];
    expect(doneRows(issues)).not.toBe(issues);
    expect(doneRows([])).toEqual([]);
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
    expect(
      filterTree([node('Y', 'duplicate')], NO_TREE_FILTER, NO_CTX)
    ).toHaveLength(0);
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
      filterTree(
        [waiting, deep, plain],
        only({ show: 'unqueued' }),
        NO_CTX
      ).map((n) => n.ticket)
    ).toEqual(['P']);
  });
});

describe('isActive', () => {
  const idle = (over: Partial<QueueTreeNode> = {}) =>
    node('X', 'unstarted', over);
  const live: TreeContext = { liveTicket: 'L' };

  it.each([
    ['a started root', node('X', 'started'), NO_CTX, true],
    ['a PR on the root', idle({ pr: 7 }), NO_CTX, true],
    ['an idle ticket', idle(), NO_CTX, false],
    ['the live ticket', node('L', 'unstarted'), live, true],
    ['another ticket than the live one', idle(), live, false],
    [
      'a started grandchild',
      idle({ children: [idle({ children: [node('G', 'started')] })] }),
      NO_CTX,
      true
    ],
    [
      'a grandchild with a PR',
      idle({
        children: [idle({ children: [node('G', 'backlog', { pr: 3 })] })]
      }),
      NO_CTX,
      true
    ],
    [
      'the live ticket as a grandchild',
      idle({ children: [idle({ children: [node('L', 'backlog')] })] }),
      live,
      true
    ],
    [
      'a finished child with a merged PR',
      idle({ children: [node('D', 'completed', { pr: 9 })] }),
      NO_CTX,
      false
    ],
    [
      'a canceled ticket with a closed PR',
      node('X', 'canceled', { pr: 4 }),
      NO_CTX,
      false
    ],
    [
      'an open grandchild under a finished child',
      idle({
        children: [node('D', 'completed', { children: [node('G', 'started')] })]
      }),
      NO_CTX,
      true
    ],
    ['a queued root', idle({ position: 2 }), NO_CTX, true],
    ['a waiting root', node('X', 'backlog', { waiting: true }), NO_CTX, true],
    [
      'a queued part under an idle parent',
      idle({ children: [node('P', 'backlog', { position: 1 })] }),
      NO_CTX,
      true
    ],
    [
      'a waiting part under an idle parent',
      idle({ children: [node('P', 'backlog', { waiting: true })] }),
      NO_CTX,
      true
    ],
    [
      'a finished ticket with a position',
      node('X', 'completed', { position: 1 }),
      NO_CTX,
      false
    ],
    [
      'a finished ticket that waits',
      node('X', 'completed', { waiting: true }),
      NO_CTX,
      false
    ]
  ] satisfies [string, QueueTreeNode, TreeContext, boolean][])(
    'is decided by %s',
    (_name, root, ctx, expected) => {
      expect(isActive(root, ctx)).toBe(expected);
    }
  );
});

describe('liveTicketOf', () => {
  it.each([
    ['alive', { state: 'alive', ticket: 'COD-1' }, 'COD-1'],
    ['waiting', { state: 'waiting', ticket: 'COD-1' }, 'COD-1'],
    ['ended', { state: 'ended', ticket: 'COD-1' }, null],
    ['alive without a ticket', { state: 'alive' }, null]
  ] satisfies [string, SessionState, string | null][])(
    'a %s session',
    (_name, session, expected) => {
      expect(liveTicketOf(session)).toBe(expected);
    }
  );
});

describe('Active', () => {
  const tree = [
    node('A', 'unstarted'),
    node('B', 'unstarted', { children: [node('B1', 'started')] }),
    node('C', 'backlog', { pr: 5 }),
    node('D', 'backlog', { children: [node('D1', 'backlog')] }),
    node('E', 'backlog', { waiting: true }),
    node('F', 'backlog', {
      children: [node('F1', 'unstarted', { position: 1 })]
    })
  ];

  it('lists the roots with work under way, queued or waiting, the live session included', () => {
    expect(
      filterTree(tree, only({ show: 'active' }), NO_CTX).map((n) => n.ticket)
    ).toEqual(['B', 'C', 'E', 'F']);
    expect(
      filterTree(tree, only({ show: 'active' }), { liveTicket: 'D1' }).map(
        (n) => n.ticket
      )
    ).toEqual(['B', 'C', 'D', 'E', 'F']);
  });

  it('leaves out a completed root with a PR, finished shown or not', () => {
    const done = [node('Z', 'completed', { pr: 8 })];
    expect(
      filterTree(done, only({ show: 'active', finished: true }), NO_CTX)
    ).toEqual([]);
  });

  it('counts what it lists', () => {
    const ctx = { liveTicket: 'A' };
    expect(showCounts(tree, false, ctx).active).toBe(
      filterTree(tree, only({ show: 'active' }), ctx).length
    );
  });
});

describe('showCounts', () => {
  it.each([
    [false, { open: 4, gaps: 3, unqueued: 2, active: 3 }],
    [true, { open: 6, gaps: 3, unqueued: 4, active: 3 }]
  ])('with finished %s counts what each show lists', (shown, expected) => {
    expect(showCounts(TREE, shown, NO_CTX)).toEqual(expected);
  });
});

describe('visibleChildren', () => {
  const closed = (id: string, kids: QueueTreeNode[] = []) =>
    node(id, 'completed', { children: kids });
  const parent = node('P', 'started', {
    children: [
      node('P1', 'started'),
      closed('P2', [closed('P21'), closed('P22')]),
      closed('P3')
    ]
  });

  it('folds the closed children and counts them, not their descendants', () => {
    const { shown, hidden } = visibleChildren(parent, false);
    expect(shown.map((c) => c.ticket)).toEqual(['P1']);
    expect(hidden).toBe(2);
  });

  it('never folds a child in keep', () => {
    const { shown, hidden } = visibleChildren(parent, false, new Set(['P2']));
    expect(shown.map((c) => c.ticket)).toEqual(['P1', 'P2']);
    expect(hidden).toBe(1);
  });

  it('lists all of them when finished ones are shown', () => {
    const { shown, hidden } = visibleChildren(parent, true);
    expect(shown.map((c) => c.ticket)).toEqual(['P1', 'P2', 'P3']);
    expect(hidden).toBe(0);
  });

  it('keeps a finished child that has a gap', () => {
    const gapped = node('G', 'started', {
      children: [node('G1', 'completed', { gaps: [real('x')] })]
    });
    expect(visibleChildren(gapped, false)).toEqual({
      shown: gapped.children,
      hidden: 0
    });
  });
});

describe('hiddenBranches', () => {
  const tree = [
    node('A', 'completed', {
      children: [node('A1', 'completed'), node('A2', 'completed')]
    }),
    node('B', 'started', {
      children: [
        node('B1', 'started', {
          children: [node('B11', 'completed'), node('B12', 'started')]
        }),
        node('B2', 'completed', { children: [node('B21', 'completed')] })
      ]
    })
  ];

  it.each([
    ['open', 3],
    ['gaps', 0],
    ['unqueued', 3],
    ['active', 2]
  ] satisfies [TreeShow, number][])(
    'counts the branches Show finished adds for %s',
    (show, expected) => {
      expect(hiddenBranches(tree, show, NO_CTX)).toBe(expected);
    }
  );
});

describe('childProgress', () => {
  it('counts the finished direct children', () => {
    const n = node('P', 'started', {
      children: [
        node('P1', 'completed', { children: [node('P11', 'started')] }),
        node('P2', 'canceled'),
        node('P3', 'started')
      ]
    });
    expect(childProgress(n)).toEqual({ done: 2, total: 3, more: false });
    expect(childProgress(node('X', 'started'))).toEqual({
      done: 0,
      total: 0,
      more: false
    });
  });

  it('says when the children were cut short', () => {
    const n = node('P', 'started', {
      truncated: true,
      children: [node('P1', 'completed')]
    });
    expect(childProgress(n)).toEqual({ done: 1, total: 1, more: true });
  });
});

describe('descendantProgress', () => {
  it('counts the finished tickets among all descendants, at any depth', () => {
    const n = node('P', 'started', {
      children: [
        node('P1', 'completed', {
          children: [node('P11', 'started'), node('P12', 'canceled')]
        }),
        node('P2', 'started')
      ]
    });
    expect(descendantProgress(n)).toEqual({ done: 2, total: 4, more: false });
    expect(descendantProgress(node('X', 'started'))).toEqual({
      done: 0,
      total: 0,
      more: false
    });
  });

  it('says when a list below was cut short', () => {
    const n = node('P', 'started', {
      children: [
        node('P1', 'started', {
          truncated: true,
          children: [node('P11', 'completed')]
        })
      ]
    });
    expect(descendantProgress(n)).toEqual({ done: 1, total: 2, more: true });
  });
});

describe('pathTo', () => {
  const tree = [
    node('A', 'started'),
    node('B', 'started', {
      children: [node('B1', 'started', { children: [node('B11', 'started')] })]
    })
  ];

  it.each([
    ['a root', 'B', []],
    ['a child', 'B1', ['B']],
    ['a grandchild', 'B11', ['B', 'B1']],
    ['a missing ticket', 'Z', []]
  ])('is the ancestors of %s', (_name, ticket, expected) => {
    expect(pathTo(tree, ticket)).toEqual(expected);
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

describe('worstOwn', () => {
  it('ranks the ticket’s own gaps and blockers, and ignores its children', () => {
    const child = node('C', 'started', { gaps: [real('stale')] });
    expect(
      worstOwn(node('R', 'started', { blockers: ['COD-9'], children: [child] }))
    ).toEqual({ kind: 'blocked', text: 'blocked by COD-9' });
    expect(
      worstOwn(
        node('R', 'started', { blockers: ['COD-9'], gaps: [cand('untouched')] })
      )
    ).toEqual({ kind: 'held', text: 'untouched' });
    expect(worstOwn(node('R', 'started', { children: [child] }))).toBeNull();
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
