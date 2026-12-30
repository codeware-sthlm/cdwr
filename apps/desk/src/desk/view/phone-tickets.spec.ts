import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { type DeskState, NO_TREE_FILTER } from '../state';
import type { QueueTreeNode } from '../types';

import { NOW, ticketDesk } from './fixtures';
import { activeRows, phoneShowOf, phoneTicketRows } from './phone-tickets';
import { prTone } from './pr';
import { filterTree, treeContext } from './tree';

const node = (
  ticket: string,
  state: string,
  over: Partial<QueueTreeNode> = {}
): QueueTreeNode => ({
  ticket,
  title: `Title of ${ticket}`,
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

/** The ticket desk with `extra` roots after its own tree */
const withRoots = (extra: QueueTreeNode[]): DeskState => {
  const s = ticketDesk();
  const qv = s.data.runs?.qv;
  if (!qv) throw new Error('the ticket desk has a queue view');
  qv.tree = [...qv.tree, ...extra];
  return s;
};

const rowsOf = (s: DeskState) => {
  const m = model(s, NOW);
  return { m, rows: phoneTicketRows(m, s.details) };
};

describe('phoneTicketRows', () => {
  it('lists the roots in the order the tree does, each followed by its sub-issues', () => {
    const { m, rows } = rowsOf(
      withRoots([node('COD-20', 'unstarted'), node('COD-21', 'started')])
    );
    const roots = filterTree(m.tree, NO_TREE_FILTER, treeContext(m));
    expect(rows.filter((r) => r.depth === 0).map((r) => r.id)).toEqual(
      roots.map((r) => r.ticket)
    );
    expect(rows.map((r) => r.id)).toEqual([
      'COD-10',
      'COD-3',
      'COD-11',
      'COD-20',
      'COD-21'
    ]);
  });

  it('sets depth 1 and the parent on a sub-issue, and none on a root', () => {
    const { rows } = rowsOf(ticketDesk());
    expect(rows.map((r) => [r.id, r.depth, r.parent])).toEqual([
      ['COD-10', 0, null],
      ['COD-3', 1, 'COD-10'],
      ['COD-11', 1, 'COD-10']
    ]);
  });

  it('badges a ticket by its agent label, and as not queued without one', () => {
    const labels = [
      ['agent:needs-input', 'needs input', 'warn'],
      ['agent:review', 'review', 'review'],
      ['agent:working', 'working', 'info'],
      ['agent:planned', 'planned', 'muted'],
      ['agent:ready', 'ready', 'ok']
    ] as const;
    const { rows } = rowsOf(
      withRoots([
        ...labels.map(([label], i) =>
          node(`COD-5${i}`, 'unstarted', { label })
        ),
        node('COD-59', 'unstarted')
      ])
    );
    const badge = (id: string) => {
      const row = rows.find((r) => r.id === id);
      return [row?.agentState, row?.agentTone];
    };
    labels.forEach(([, word, tone], i) =>
      expect(badge(`COD-5${i}`)).toEqual([word, tone])
    );
    expect(badge('COD-59')).toEqual(['not queued', 'muted']);
    expect(badge('COD-11')).toEqual(['not queued', 'muted']);
    // The Linear state is not the badge
    expect(badge('COD-3')).toEqual(['review', 'review']);
  });

  it('badges an unlabelled ticket by its place in the queue, so the badge and the line agree', () => {
    const { rows } = rowsOf(
      withRoots([
        node('COD-60', 'unstarted', { position: 4 }),
        node('COD-61', 'unstarted', { waiting: true }),
        node('COD-62', 'unstarted', { label: 'agent:unknown', position: 5 }),
        node('COD-63', 'unstarted', { label: 'agent:unknown' }),
        node('COD-64', 'unstarted', { label: 'agent:ready', position: 6 })
      ])
    );
    const of = (id: string) => {
      const row = rows.find((r) => r.id === id);
      return [row?.agentState, row?.agentTone, row?.line];
    };
    expect(of('COD-60')).toEqual(['queued', 'muted', 'no PR · queue #4']);
    expect(of('COD-61')).toEqual(['waiting', 'muted', 'no PR · waiting']);
    expect(of('COD-62')).toEqual(['queued', 'muted', 'no PR · queue #5']);
    expect(of('COD-63')).toEqual(['not queued', 'muted', 'no PR']);
    expect(of('COD-64')).toEqual(['ready', 'ok', 'no PR · queue #6']);
  });

  it('carries the worst thing on the ticket as one chip, worded and toned as the tree does', () => {
    const { rows } = rowsOf(
      withRoots([
        node('COD-70', 'unstarted', { blockers: ['COD-5', 'COD-6'] }),
        node('COD-71', 'unstarted', {
          blockers: ['COD-5'],
          gaps: [
            { kind: 'held', candidate: true },
            { kind: 'conflict', candidate: false }
          ]
        }),
        node('COD-72', 'unstarted', {
          gaps: [{ kind: 'held', candidate: true }]
        }),
        node('COD-73', 'unstarted', {
          children: [node('COD-74', 'unstarted', { blockers: ['COD-5'] })]
        })
      ])
    );
    const chip = (id: string) => rows.find((r) => r.id === id)?.chip;
    expect(chip('COD-70')).toEqual({ text: 'blocked by COD-5', tone: 'warn' });
    // A real gap outranks a candidate and a blocker
    expect(chip('COD-71')).toEqual({ text: 'conflict', tone: 'bad' });
    expect(chip('COD-72')).toEqual({ text: 'held', tone: 'warn' });
    // Its own, not a part's
    expect(chip('COD-73')).toBeNull();
    expect(chip('COD-74')?.text).toBe('blocked by COD-5');
    expect(chip('COD-11')).toBeNull();
  });

  it('carries the PR and its state for a ticket with one, null without', () => {
    const { rows } = rowsOf(ticketDesk());
    const withPr = rows.find((r) => r.id === 'COD-3');
    expect(withPr?.pr?.number).toBe(7);
    expect(withPr?.pr?.state).toBe('checks finished');
    expect(withPr?.pr?.tone).toBe(prTone('checks finished'));
    expect(rows.find((r) => r.id === 'COD-11')?.pr).toBeNull();
  });

  it('calls a PR no github event has reached queued', () => {
    const s = withRoots([node('COD-22', 'started', { pr: 99 })]);
    const row = rowsOf(s).rows.find((r) => r.id === 'COD-22');
    expect(row?.pr).toEqual({ number: 99, state: 'queued', tone: 'neutral' });
  });

  it("words a tree-only PR Copilot reviewed as the Queue Board's pill does", () => {
    const s = withRoots([node('COD-23', 'started', { pr: 98 })]);
    s.data.githubEvents = [
      {
        pr: 98,
        subject: 'x',
        action: 'pull_request_review:copilot',
        updated_at: new Date(NOW.getTime() - 6e4).toISOString()
      } as never
    ];
    const row = rowsOf(s).rows.find((r) => r.id === 'COD-23');
    expect(row?.pr).toEqual({
      number: 98,
      state: 'Copilot reviewed — your turn',
      tone: 'wait'
    });
  });

  it('words the line under the title: the PR and its state, the parts done, the place in the queue', () => {
    const { rows } = rowsOf(
      withRoots([
        node('COD-40', 'unstarted'),
        node('COD-41', 'unstarted', {
          position: 2,
          children: [
            node('COD-42', 'completed'),
            node('COD-43', 'unstarted'),
            node('COD-44', 'unstarted')
          ]
        }),
        node('COD-45', 'unstarted', { waiting: true })
      ])
    );
    const line = (id: string) => rows.find((r) => r.id === id)?.line;
    expect(line('COD-3')).toBe('PR 7 · checks finished · queue #1');
    expect(line('COD-11')).toBe('no PR');
    expect(line('COD-40')).toBe('no PR');
    expect(line('COD-41')).toBe('1 of 3 parts done · queue #2');
    expect(line('COD-45')).toBe('no PR · waiting');
  });

  it('counts the parts over every descendant, so the line matches the rows hung under the ticket', () => {
    const { rows } = rowsOf(
      withRoots([
        node('COD-20', 'unstarted', {
          children: [
            node('COD-21', 'completed', {
              children: [
                node('COD-22', 'unstarted'),
                node('COD-23', 'unstarted')
              ]
            })
          ]
        }),
        node('COD-24', 'unstarted', {
          truncated: true,
          children: [node('COD-25', 'completed')]
        })
      ])
    );
    const under = rows.filter((r) => r.parent === 'COD-20').map((r) => r.id);
    expect(under).toEqual(['COD-22', 'COD-23']);
    // The two listed rows and the finished part between them
    expect(rows.find((r) => r.id === 'COD-20')?.line).toBe('1 of 3 parts done');
    expect(rows.find((r) => r.id === 'COD-24')?.line).toBe(
      '1 of 1+ parts done'
    );
  });

  it('leaves out finished tickets, keeping an open child under its nearest listed ancestor', () => {
    const { rows } = rowsOf(
      withRoots([
        node('COD-30', 'completed', {
          children: [node('COD-31', 'completed')]
        }),
        node('COD-32', 'started', {
          children: [
            node('COD-33', 'completed', {
              children: [node('COD-34', 'unstarted')]
            })
          ]
        })
      ])
    );
    const ids = rows.map((r) => r.id);
    expect(ids).not.toContain('COD-30');
    expect(ids).not.toContain('COD-31');
    expect(ids).not.toContain('COD-33');
    expect(rows.find((r) => r.id === 'COD-34')).toMatchObject({
      depth: 1,
      parent: 'COD-32'
    });
  });
});

describe('phoneTicketRows, Active', () => {
  const activeIds = (s: DeskState) => {
    const m = model(s, NOW);
    return activeRows(phoneTicketRows(m, s.details)).map((r) => r.id);
  };

  it('lists what the agent works on, leaving out the rest', () => {
    // COD-11 is todo, with no PR and no place in the queue
    expect(activeIds(ticketDesk())).toEqual(['COD-10', 'COD-3']);
    expect(
      activeIds(withRoots([node('COD-20', 'unstarted')])).includes('COD-20')
    ).toBe(false);
  });

  it('lists a ticket that waits on you: a PR, a place in the queue, or a question', () => {
    const ids = activeIds(
      withRoots([
        node('COD-21', 'unstarted', { pr: 5 }),
        node('COD-22', 'unstarted', { position: 3 }),
        node('COD-23', 'unstarted', { waiting: true }),
        node('COD-24', 'unstarted', { label: 'agent:needs-input' }),
        node('COD-25', 'unstarted', { label: 'agent:ready' })
      ])
    );
    expect(ids).toEqual(
      expect.arrayContaining(['COD-21', 'COD-22', 'COD-23', 'COD-24'])
    );
    expect(ids).not.toContain('COD-25');
  });

  it('keeps a parent as context when only its sub-issues are active', () => {
    const s = withRoots([
      node('COD-30', 'unstarted', {
        children: [
          node('COD-31', 'started'),
          node('COD-32', 'unstarted'),
          node('COD-33', 'completed')
        ]
      })
    ]);
    const m = model(s, NOW);
    const rows = activeRows(phoneTicketRows(m, s.details)).filter((r) =>
      ['COD-30', 'COD-31', 'COD-32', 'COD-33'].includes(r.id)
    );
    expect(rows.map((r) => [r.id, r.depth, r.parent])).toEqual([
      ['COD-30', 0, null],
      ['COD-31', 1, 'COD-30']
    ]);
  });

  it('is never longer than Open', () => {
    const s = ticketDesk();
    const m = model(s, NOW);
    const rows = phoneTicketRows(m, s.details);
    const open = rows.map((r) => r.id);
    for (const r of activeRows(rows)) expect(open).toContain(r.id);
  });

  it('flags a parent active for an active part, under a finished one too', () => {
    const s = withRoots([
      node('COD-30', 'unstarted', {
        children: [
          node('COD-31', 'completed', {
            children: [node('COD-32', 'started')]
          })
        ]
      }),
      node('COD-33', 'unstarted')
    ]);
    const m = model(s, NOW);
    const flags = phoneTicketRows(m, s.details)
      .filter((r) => ['COD-30', 'COD-32', 'COD-33'].includes(r.id))
      .map((r) => [r.id, r.active, r.parent]);
    expect(flags).toEqual([
      ['COD-30', true, null],
      ['COD-32', true, 'COD-30'],
      ['COD-33', false, null]
    ]);
  });
});

describe('phoneShowOf', () => {
  it('keeps Active and Done and reads every other show as Open', () => {
    expect(phoneShowOf('active')).toBe('active');
    expect(phoneShowOf('done')).toBe('done');
    expect(phoneShowOf('open')).toBe('open');
    expect(phoneShowOf('gaps')).toBe('open');
    expect(phoneShowOf('unqueued')).toBe('open');
  });
});
