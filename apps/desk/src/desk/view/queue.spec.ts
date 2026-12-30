import { describe, expect, it } from 'vitest';

import { NONE } from '../format';
import { model, parentChain, parentMap } from '../model';
import { QUEUE_TABS, type TableTab } from '../state';
import type { QueueTreeNode, QueueView } from '../types';

import { NOW, filled, issue, runs, view, waitsOf } from './fixtures';
import {
  NO_ROW_FILTER,
  type QueueRow,
  boardColumns,
  filterRows,
  hostOptions,
  queueCounts,
  queueRows,
  statusOptions,
  statusTone,
  waitsText
} from './queue';

const WATCH = {
  'COD-3': {
    pr: 7,
    state: 'open',
    threads: 0,
    conflicting: false,
    mergeable: 'MERGEABLE',
    ci: 'SUCCESS',
    copilot: 'none'
  }
};

/** The filled desk with COD-3's PR watched by `nuc` */
const desk = () => {
  const s = filled();
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: [{ host: 'nuc', at: NOW.toISOString(), watch: WATCH }]
    };
  return s;
};

const rowsOf = (tab: TableTab) => {
  const s = desk();
  return queueRows(tab, model(s, NOW), s.details, NOW, waitsOf(s));
};

const ids = (rows: readonly QueueRow[]) => rows.map((r) => r.ticket);

describe('queueRows', () => {
  it.each([
    ['needs', ['COD-3', 'COD-5', 'COD-4', 'COD-6']],
    ['table', ['COD-2', 'COD-3', 'COD-1']],
    ['prs', ['COD-3', 'COD-2']],
    ['handoffs', ['COD-5']],
    ['all', ['COD-1', 'COD-2', 'COD-3', 'COD-4']]
  ] as const)('lists %s in the sheet order', (tab, expected) => {
    expect(ids(rowsOf(tab))).toEqual(expected);
  });

  it('gives every row a status, and a ticket stub one too', () => {
    for (const tab of QUEUE_TABS.filter(
      (t): t is TableTab => t !== 'board' && t !== 'not-ready'
    ))
      for (const r of rowsOf(tab)) expect(r.status.label).not.toBe('');
    expect(rowsOf('handoffs')[0]?.status).toEqual({
      label: 'Merged',
      tone: 'ok'
    });
  });

  it('reads a Needs you row from its wait, with the row for its button', () => {
    const review = rowsOf('needs').find((r) => r.ticket === 'COD-3');
    expect(review).toMatchObject({
      kind: 'review',
      status: { label: 'Review', tone: 'review' },
      pr: { number: 7 },
      host: 'nuc'
    });
    expect(review?.needs?.action.kind).toBe('merge');
  });

  it('groups On the table into waiting, then next, with what each waits for', () => {
    const rows = rowsOf('table');
    expect(rows.map((r) => r.group)).toEqual(['waiting', 'waiting', 'next']);
    expect(rows.find((r) => r.ticket === 'COD-1')).toMatchObject({
      status: { label: 'ready', tone: 'ok' },
      group: 'next',
      waits: '–'
    });
    expect(rows.find((r) => r.ticket === 'COD-2')).toMatchObject({
      kind: 'parked',
      group: 'waiting',
      waits: 'CI',
      pr: { number: 5 }
    });
    expect(rows.find((r) => r.ticket === 'COD-3')).toMatchObject({
      status: { label: 'in review' },
      waits: 'Håkan’s review'
    });
  });

  it('reads a settled review row On the table as the agent’s, not Håkan’s', () => {
    const s = desk();
    s.data.githubEvents = [
      {
        subject: 'pr/7',
        pr: 7,
        action: 'pull_request:merged',
        updated_at: new Date(NOW.getTime() - 6e4).toISOString()
      }
    ];
    const rows = queueRows('table', model(s, NOW), s.details, NOW, waitsOf(s));
    expect(rows.find((r) => r.ticket === 'COD-3')).toMatchObject({
      status: { label: 'merged · agent picks it up' },
      group: 'next',
      waits: NONE
    });
  });

  describe('On the table with parents in the tree', () => {
    const node = (
      ticket: string,
      children: QueueTreeNode[] = []
    ): QueueTreeNode => ({
      ticket,
      title: `Title of ${ticket}`,
      state: 'started',
      label: null,
      pr: null,
      position: null,
      waiting: false,
      blockers: [],
      gaps: [],
      children
    });
    const withTree = (tree: QueueTreeNode[]) => {
      const s = desk();
      const qv = s.data.runs?.qv;
      if (s.data.runs && qv)
        s.data.runs = { ...s.data.runs, qv: { ...qv, tree } };
      return s;
    };
    // COD-3 is worked under COD-11, which is under COD-10; COD-2 is a root, COD-1 is not in the tree
    const TREE = [
      node('COD-10', [node('COD-11', [node('COD-3')])]),
      node('COD-2')
    ];
    const tableOf = (tree: QueueTreeNode[]) => {
      const s = withTree(tree);
      return queueRows('table', model(s, NOW), s.details, NOW, waitsOf(s));
    };

    it('names the parents of a row, nearest first', () => {
      const rows = tableOf(TREE);
      expect(rows.find((r) => r.ticket === 'COD-3')?.parents).toEqual([
        'COD-11',
        'COD-10'
      ]);
    });

    it('sets no parents on a root or on a ticket the tree does not hold', () => {
      const rows = tableOf(TREE);
      expect(rows.find((r) => r.ticket === 'COD-2')).not.toHaveProperty(
        'parents'
      );
      expect(rows.find((r) => r.ticket === 'COD-1')).not.toHaveProperty(
        'parents'
      );
    });

    it('gives the parents no rows and keeps the count', () => {
      const s = withTree(TREE);
      expect(ids(tableOf(TREE))).toEqual(['COD-2', 'COD-3', 'COD-1']);
      expect(queueCounts(model(s, NOW), waitsOf(s)).table).toBe(3);
    });

    it('sets parents only On the table', () => {
      const s = withTree(TREE);
      const m = model(s, NOW);
      for (const tab of QUEUE_TABS)
        if (tab !== 'table' && tab !== 'board' && tab !== 'not-ready')
          for (const r of queueRows(tab, m, s.details, NOW, waitsOf(s)))
            expect(r).not.toHaveProperty('parents');
    });

    it('stops the chain at a ticket it has seen', () => {
      const parentOf = new Map([
        ['COD-1', 'COD-2'],
        ['COD-2', 'COD-1']
      ]);
      expect(parentChain(parentOf, 'COD-1')).toEqual(['COD-2']);
      expect(parentMap(TREE)).toEqual(
        new Map([
          ['COD-11', 'COD-10'],
          ['COD-3', 'COD-11']
        ])
      );
    });

    it('keeps the first place of a ticket the tree holds twice', () => {
      expect(
        parentMap([node('COD-3'), node('COD-11', [node('COD-3')])]).get('COD-3')
      ).toBeUndefined();
      expect(
        parentMap([
          node('COD-10', [node('COD-3')]),
          node('COD-11', [node('COD-3')])
        ]).get('COD-3')
      ).toBe('COD-10');
    });

    it('finds a row by a parent id in the filter', () => {
      const rows = tableOf(TREE);
      expect(
        ids(filterRows(rows, { ...NO_ROW_FILTER, text: 'cod-10' }))
      ).toEqual(['COD-3']);
    });
  });

  describe('On the table with a running session', () => {
    const SINCE = '2026-10-29T10:00:00';
    const withSession = (next: QueueView['next']) => {
      const s = desk();
      const qv = s.data.runs?.qv;
      if (s.data.runs && qv)
        s.data.runs = {
          ...s.data.runs,
          qv: {
            ...qv,
            sessions: [
              {
                id: 'abc',
                host: 'agent-host',
                kind: 'implement',
                ticket: 'COD-996',
                startedAt: SINCE,
                lastSeen: SINCE,
                state: 'alive'
              }
            ],
            next
          }
        };
      return queueRows('table', model(s, NOW), s.details, NOW, waitsOf(s));
    };

    it('lists the running session before what waits for it', () => {
      const rows = withSession([
        {
          ticket: 'COD-978',
          reason: 'answered',
          waitsFor: { kind: 'session', host: 'agent-host', ticket: 'COD-996' }
        }
      ]);
      const running = rows.findIndex((r) => r.ticket === 'COD-996');
      const next = rows.findIndex((r) => r.ticket === 'COD-978');
      expect(running).toBe(0);
      expect(running).toBeLessThan(next);
      expect(rows[running]).toMatchObject({
        group: 'running',
        status: { label: 'implement' },
        waits: 'running on agent-host',
        host: 'agent-host',
        ageMs: 2 * 36e5
      });
      expect(rows[next]).toMatchObject({
        group: 'next',
        waits: 'after the session on agent-host (COD-996) ends'
      });
    });

    it('lists a ticket that runs and is next once, as running', () => {
      const rows = withSession([{ ticket: 'COD-996', reason: 'ready' }]);
      expect(rows.filter((r) => r.ticket === 'COD-996')).toEqual([
        expect.objectContaining({ group: 'running' })
      ]);
    });
  });

  it('lists a resolved park as next, with or without an open PR', () => {
    const s = desk();
    const qv = s.data.runs?.qv;
    if (s.data.runs && qv)
      s.data.runs = {
        ...s.data.runs,
        qv: {
          ...qv,
          parked: [
            { ticket: 'COD-2', wait: 'ci', pr: 5, resolved: true },
            { ticket: 'COD-3', wait: 'ci', pr: 7, resolved: true }
          ],
          next: [
            { ticket: 'COD-2', reason: 'parked wait resolved' },
            { ticket: 'COD-3', reason: 'parked wait resolved' },
            ...qv.next
          ]
        }
      };
    const rows = queueRows('table', model(s, NOW), s.details, NOW, waitsOf(s));
    for (const ticket of ['COD-2', 'COD-3'])
      expect(rows.filter((r) => r.ticket === ticket)).toEqual([
        expect.objectContaining({
          group: 'next',
          status: expect.objectContaining({ label: 'parked wait resolved' })
        })
      ]);
  });

  it('reads an open PR by its state', () => {
    expect(rowsOf('prs')).toEqual([
      expect.objectContaining({
        ticket: 'COD-3',
        status: { label: 'queued', tone: 'muted' },
        pr: { number: 7, tone: 'neutral' },
        host: 'nuc'
      }),
      expect.objectContaining({ ticket: 'COD-2' })
    ]);
  });

  describe('Open PRs with parked tickets', () => {
    const withParked = (parked: QueueView['parked']) => {
      const s = desk();
      const qv = s.data.runs?.qv;
      if (s.data.runs && qv)
        s.data.runs = { ...s.data.runs, qv: { ...qv, parked } };
      const m = model(s, NOW);
      return {
        m,
        rows: queueRows('prs', m, s.details, NOW, waitsOf(s)),
        counts: queueCounts(m, waitsOf(s))
      };
    };

    it('lists a parked working ticket after the review PRs, with its wait as status', () => {
      const { rows } = withParked([
        { ticket: 'COD-2', wait: 'ci', pr: 5 },
        { ticket: 'COD-4', wait: 'copilot', pr: 6 }
      ]);
      expect(rows).toEqual([
        expect.objectContaining({ ticket: 'COD-3' }),
        expect.objectContaining({
          ticket: 'COD-2',
          status: { label: 'waits on CI', tone: 'info' },
          pr: { number: 5, tone: 'neutral' },
          kind: 'parked'
        }),
        expect.objectContaining({
          ticket: 'COD-4',
          status: { label: 'waits on Copilot review', tone: 'info' },
          pr: { number: 6, tone: 'neutral' },
          kind: 'parked'
        })
      ]);
    });

    it('reads a resolved park by its outcome, since the limit still counts it', () => {
      const { rows } = withParked([
        { ticket: 'COD-2', wait: 'ci', pr: 5, resolved: true },
        {
          ticket: 'COD-4',
          wait: 'ci',
          pr: 6,
          resolved: true,
          outcome: 'failure'
        }
      ]);
      expect(rows.map((r) => r.status.label)).toEqual([
        'queued',
        'CI done, resumes next',
        'CI failure, resumes next'
      ]);
    });

    it('lists a park without a PR too, as the limit counts every parked working ticket', () => {
      const { rows, counts } = withParked([{ ticket: 'COD-2', wait: 'ci' }]);
      expect(rows.find((r) => r.ticket === 'COD-2')).toMatchObject({
        status: { label: 'waits on CI' },
        pr: null
      });
      expect(counts.prs).toBe(2);
    });

    it('keeps a review PR parked on CI a single review row', () => {
      const { rows, counts } = withParked([
        { ticket: 'COD-3', wait: 'ci', pr: 7 }
      ]);
      expect(ids(rows)).toEqual(['COD-3']);
      expect(rows[0]?.kind).toBeUndefined();
      expect(counts.prs).toBe(1);
    });

    it('has as many rows as the limit counts, for a review PR and a parked ticket', () => {
      const { m, rows, counts } = withParked([
        { ticket: 'COD-2', wait: 'ci', pr: 5 }
      ]);
      expect(m.limit?.used).toBe(2);
      expect(rows).toHaveLength(2);
      expect(counts.prs).toBe(2);
    });
  });

  it('gives an open ticket its Linear status and its agent state', () => {
    const row = rowsOf('all').find((r) => r.ticket === 'COD-1');
    expect(row).toMatchObject({
      status: { label: 'Todo', tone: 'muted' },
      kind: 'ready'
    });
  });

  it('is empty before the queue view has loaded', () => {
    const s = filled();
    s.data.runs = null;
    expect(
      queueRows('needs', model(s, NOW), s.details, NOW, waitsOf(s))
    ).toEqual([]);
    expect(queueRows('prs', model(s, NOW), s.details, NOW, waitsOf(s))).toEqual(
      []
    );
  });

  it('measures the age from the ticket’s last change', () => {
    const s = filled();
    s.data.buckets.set('unstarted', [
      issue('COD-1', { updatedAt: '2026-10-29T10:00:00' })
    ]);
    const row = queueRows('all', model(s, NOW), s.details, NOW, waitsOf(s))[0];
    expect(row?.ageMs).toBe(2 * 36e5);
  });
});

describe('statusTone', () => {
  it.each([
    ['In Progress', 'info'],
    ['In Review', 'review'],
    ['Done', 'ok'],
    ['Triage', 'warn'],
    ['Backlog', 'muted'],
    ['Todo', 'muted']
  ] as const)('reads %s as %s', (status, tone) => {
    expect(statusTone(status)).toBe(tone);
  });
});

describe('filterRows', () => {
  const rows = rowsOf('all').map((r, n) => ({
    ...r,
    host: n === 0 ? 'nuc' : n === 1 ? 'mac' : null
  }));

  it.each([
    [{ ...NO_ROW_FILTER }, 4],
    [{ ...NO_ROW_FILTER, text: 'cod-2' }, 1],
    [{ ...NO_ROW_FILTER, text: ' TITLE OF ' }, 4],
    [{ ...NO_ROW_FILTER, text: 'nothing like it' }, 0],
    [{ ...NO_ROW_FILTER, status: 'Todo' }, 4],
    [{ ...NO_ROW_FILTER, status: 'Done' }, 0],
    [{ ...NO_ROW_FILTER, host: 'nuc' }, 1],
    [{ text: 'cod', status: 'Todo', host: 'mac' }, 1]
  ])('filters by %j into %i rows', (filter, count) => {
    expect(filterRows(rows, filter)).toHaveLength(count);
  });

  it('lists each status and host once, in the order they first appear', () => {
    const [first, second, third] = rows;
    if (!first || !second || !third) throw new Error('rows missing');
    const mixed: QueueRow[] = [
      { ...first, status: { label: 'B', tone: 'muted' }, host: 'nuc' },
      { ...second, status: { label: 'A', tone: 'muted' }, host: null },
      { ...third, status: { label: 'B', tone: 'muted' }, host: 'mac' }
    ];
    expect(statusOptions(mixed)).toEqual(['B', 'A']);
    expect(hostOptions(mixed)).toEqual(['nuc', 'mac']);
    expect(hostOptions([])).toEqual([]);
  });
});

describe('boardColumns', () => {
  const SINCE = '2026-10-29T10:00:00';
  const LABELLED = [
    ['COD-1', 'agent:ready'],
    ['COD-2', 'agent:planned'],
    ['COD-3', 'agent:working'],
    ['COD-4', 'agent:review'],
    ['COD-5', 'agent:needs-input'],
    ['COD-6', null]
  ] as const;

  const boardDesk = (over: Partial<QueueView> = {}) => {
    const s = filled();
    s.data.buckets.set(
      'unstarted',
      LABELLED.map(([id, label]) => issue(id, { labels: label ? [label] : [] }))
    );
    s.data.runs = runs(view({ next: [], parked: [], ...over }));
    const m = model(s, NOW);
    return {
      m,
      columns: boardColumns(m, s.details, NOW),
      counts: queueCounts(m, waitsOf(s))
    };
  };

  const placed = (columns: ReturnType<typeof boardColumns>) =>
    Object.fromEntries(columns.map((c) => [c.column, ids(c.rows)]));

  it('puts a ticket in the column of its Agent label, and leaves the unlabelled off', () => {
    const { columns, counts } = boardDesk();
    expect(columns.map((c) => c.title)).toEqual([
      'Ready',
      'Planning',
      'Implementing',
      'In review',
      'Waits on Håkan'
    ]);
    expect(placed(columns)).toEqual({
      ready: ['COD-1'],
      planning: ['COD-2'],
      implementing: ['COD-3'],
      review: ['COD-4'],
      input: ['COD-5']
    });
    expect(counts.board).toBe(5);
  });

  it('moves a ready ticket with a live session on it to Planning, in the order of All open', () => {
    const { columns } = boardDesk({
      sessions: [
        {
          id: 'abc',
          host: 'agent-host',
          kind: 'plan',
          ticket: 'COD-1',
          startedAt: SINCE,
          lastSeen: SINCE,
          state: 'alive'
        }
      ]
    });
    expect(placed(columns)).toMatchObject({
      ready: [],
      planning: ['COD-1', 'COD-2']
    });
  });

  it('keeps a parked ticket in Implementing, with its wait as the status', () => {
    // Without an open review PR on it, which would show the wait as its PR's note
    const { columns } = boardDesk({
      parked: [{ ticket: 'COD-3', wait: 'ci', pr: 5 }],
      table: { before: [], label: [], after: [] }
    });
    expect(columns.find((c) => c.column === 'implementing')?.rows).toEqual([
      expect.objectContaining({
        ticket: 'COD-3',
        status: { label: 'waits on CI', tone: 'info' },
        pr: { number: 5, tone: 'neutral' },
        kind: 'parked'
      })
    ]);
  });

  it('shows the wait of a ticket parked on its open PR, too', () => {
    const { m } = boardDesk();
    const wait = { ticket: 'COD-4', wait: 'copilot', pr: 7 } as const;
    const columns = boardColumns(
      { ...m, prWaits: new Map([['COD-4', wait]]) },
      new Map(),
      NOW
    );
    expect(columns.find((c) => c.column === 'review')?.rows).toEqual([
      expect.objectContaining({
        ticket: 'COD-4',
        status: { label: 'waits on Copilot review', tone: 'info' },
        kind: 'parked'
      })
    ]);
  });

  it('leaves a ready ticket in Ready when its session has ended', () => {
    const { columns } = boardDesk({
      sessions: [
        {
          id: 'abc',
          host: 'agent-host',
          kind: 'plan',
          ticket: 'COD-1',
          startedAt: SINCE,
          lastSeen: SINCE,
          state: 'ended'
        }
      ]
    });
    expect(placed(columns)).toMatchObject({
      ready: ['COD-1'],
      planning: ['COD-2']
    });
  });

  it('gives a card the Linear status, as the table row has it', () => {
    const { columns } = boardDesk();
    expect(columns[0]?.rows[0]).toMatchObject({
      ticket: 'COD-1',
      title: 'Title of COD-1',
      status: { label: 'Todo', tone: 'muted' },
      pr: null,
      host: null
    });
  });
});

describe('queueCounts', () => {
  it('counts each tab', () => {
    const s = desk();
    const counts = queueCounts(model(s, NOW), waitsOf(s));
    expect(counts).toMatchObject({
      prs: 2,
      handoffs: 1,
      all: 4
    });
    expect(counts.needs).toBeGreaterThan(0);
    expect(counts.table).toBe(rowsOf('table').length);
    const cards = boardColumns(model(s, NOW), s.details, NOW).flatMap(
      (c) => c.rows
    );
    expect(counts.board).toBe(cards.length);
  });

  it('counts a Needs you row only once the view is in', () => {
    const s = filled();
    s.data.runs = null;
    expect(queueCounts(model(s, NOW), waitsOf(s)).needs).toBe(0);
  });
});

describe('waitsText', () => {
  it.each([
    [['COD-1023'], 'after COD-1023 is done'],
    [['COD-1023', 'COD-1024'], 'after COD-1023 and COD-1024 are done'],
    [
      ['COD-1023', 'COD-1024', 'COD-1025'],
      'after COD-1023, COD-1024 and COD-1025 are done'
    ],
    [[], 'after its blockers are done']
  ])('words a blocker wait on %j', (tickets, text) => {
    expect(waitsText({ kind: 'blocker', tickets })).toBe(text);
  });

  it('words a session wait and no wait', () => {
    expect(waitsText({ kind: 'session', host: 'nuc', ticket: 'COD-9' })).toBe(
      'after the session on nuc (COD-9) ends'
    );
    expect(waitsText(undefined)).toBe(NONE);
  });
});

describe('queueRows with a blocked ticket', () => {
  it('lists it in group next after the startable ones', () => {
    const s = desk();
    s.data.runs = runs(
      view({
        next: [
          { ticket: 'COD-60', reason: 'ready' },
          {
            ticket: 'COD-61',
            reason: 'ready',
            waitsFor: { kind: 'blocker', tickets: ['COD-60'] }
          }
        ]
      })
    );
    const rows = queueRows('table', model(s, NOW), s.details, NOW, waitsOf(s));
    const next = rows.filter((r) => r.group === 'next');
    expect(ids(next)).toEqual(['COD-60', 'COD-61']);
    expect(next[1]?.waits).toBe('after COD-60 is done');
  });
});
