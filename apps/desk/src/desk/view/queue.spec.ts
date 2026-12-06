import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { QUEUE_TABS } from '../state';

import { NOW, filled, issue, waitsOf } from './fixtures';
import {
  NO_ROW_FILTER,
  type QueueRow,
  filterRows,
  hostOptions,
  queueCounts,
  queueRows,
  statusOptions,
  statusTone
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

const rowsOf = (tab: (typeof QUEUE_TABS)[number]) => {
  const s = desk();
  return queueRows(tab, model(s, NOW), s.details, NOW, waitsOf(s));
};

const ids = (rows: readonly QueueRow[]) => rows.map((r) => r.ticket);

describe('queueRows', () => {
  it.each([
    ['needs', ['COD-3', 'COD-5', 'COD-4', 'COD-6', 'COD-50']],
    ['next', ['COD-1', 'COD-2']],
    ['flight', ['COD-3']],
    ['handoffs', ['COD-5']],
    ['all', ['COD-1', 'COD-2', 'COD-3', 'COD-4']],
    ['ideas', ['COD-50', 'COD-51']],
    ['tree', []]
  ] as const)('lists %s in the sheet order', (tab, expected) => {
    expect(ids(rowsOf(tab))).toEqual(expected);
  });

  it('gives every row a status, and a ticket stub one too', () => {
    for (const tab of QUEUE_TABS)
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

  it('names why a ticket is next, and the wait of a parked one', () => {
    const rows = rowsOf('next');
    expect(rows.find((r) => r.ticket === 'COD-1')).toMatchObject({
      status: { label: 'ready', tone: 'ok' }
    });
    expect(rows.find((r) => r.ticket === 'COD-2')).toMatchObject({
      kind: 'parked',
      pr: { number: 5 }
    });
  });

  it('reads an open PR in flight by its state', () => {
    expect(rowsOf('flight')).toEqual([
      expect.objectContaining({
        ticket: 'COD-3',
        status: { label: 'queued', tone: 'muted' },
        pr: { number: 7, tone: 'neutral' },
        host: 'nuc'
      })
    ]);
  });

  it('gives an open ticket its Linear status and its agent state', () => {
    const row = rowsOf('all').find((r) => r.ticket === 'COD-1');
    expect(row).toMatchObject({
      status: { label: 'Todo', tone: 'muted' },
      kind: 'ready'
    });
  });

  it('sorts the suggestions to decide first, then accepted and discarded', () => {
    const rows = rowsOf('ideas');
    expect(rows[0]).toMatchObject({
      ticket: 'COD-50',
      status: { label: 'Suggested', tone: 'warn' },
      kind: 'to decide'
    });
    expect(rows.find((r) => r.ticket === 'COD-51')).toMatchObject({
      status: { label: 'Discarded' },
      kind: 'discarded'
    });
  });

  it('is empty before the queue view has loaded', () => {
    const s = filled();
    s.data.runs = null;
    expect(
      queueRows('needs', model(s, NOW), s.details, NOW, waitsOf(s))
    ).toEqual([]);
    expect(
      queueRows('flight', model(s, NOW), s.details, NOW, waitsOf(s))
    ).toEqual([]);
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

describe('queueCounts', () => {
  it('counts each tab, the tree none, and the ideas to decide', () => {
    const s = desk();
    const counts = queueCounts(model(s, NOW), waitsOf(s));
    expect(counts).toMatchObject({
      flight: 1,
      handoffs: 1,
      all: 4,
      ideas: 1,
      tree: null
    });
    expect(counts.needs).toBeGreaterThan(0);
    expect(counts.next).toBe(rowsOf('next').length);
  });

  it('counts a Needs you row only once the view is in', () => {
    const s = filled();
    s.data.runs = null;
    expect(queueCounts(model(s, NOW), waitsOf(s)).needs).toBe(0);
  });
});
