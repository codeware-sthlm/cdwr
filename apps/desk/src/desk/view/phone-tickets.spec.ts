import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { type DeskState, NO_TREE_FILTER } from '../state';
import type { QueueTreeNode } from '../types';

import { NOW, ticketDesk } from './fixtures';
import { phoneTicketRows } from './phone-tickets';
import { prTone } from './pr';
import { filterTree, stateName, stateTone, treeContext } from './tree';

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

  it('words the agent state and tone as the tree does', () => {
    const { m, rows } = rowsOf(ticketDesk());
    const nodes = m.tree.flatMap((n) => [n, ...n.children]);
    expect(nodes).toHaveLength(rows.length);
    for (const n of nodes) {
      const row = rows.find((r) => r.id === n.ticket);
      expect(row?.agentState).toBe(stateName(n.state));
      expect(row?.agentTone).toBe(stateTone(n.state));
    }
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
