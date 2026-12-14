import { describe, expect, it } from 'vitest';

import { model } from '../model';
import type { ApplyItem } from '../parsers';

import {
  NOW,
  filled,
  gap,
  issue,
  reviewRecord,
  runs,
  ticketDesk,
  view,
  waitsOf
} from './fixtures';
import { NOTE_CHARS, paneOf, trimNote } from './pane';

const pane = (id: string, s = ticketDesk()) =>
  paneOf(model(s, NOW), s, id, NOW, waitsOf(s));

const stand = (id: string, label: string, s = ticketDesk()) =>
  pane(id, s).stands.find((x) => x.label === label);

describe('paneOf', () => {
  it('names the ticket, its status and its PR', () => {
    expect(pane('COD-3')).toMatchObject({
      id: 'COD-3',
      known: true,
      title: 'Title of COD-3',
      status: { label: 'Todo', tone: 'muted' },
      pr: { number: 7 }
    });
  });

  it("carries the steps due before the merge from the ticket's PR", () => {
    const s = ticketDesk();
    const m = model(s, NOW);
    const withSteps = {
      ...m,
      prs: m.prs.map((p) => ({ ...p, before: ['set it'] }))
    };
    expect(paneOf(withSteps, s, 'COD-3', NOW, waitsOf(s)).before).toEqual([
      'set it'
    ]);
    expect(pane('COD-3').before).toEqual([]);
  });

  it('says where the PR stands: checks, Copilot, threads and whether it merges', () => {
    expect(stand('COD-3', 'Checks')).toEqual({
      label: 'Checks',
      value: 'passing',
      tone: 'ok'
    });
    expect(stand('COD-3', 'Copilot')?.value).toBe('reviewed');
    expect(stand('COD-3', 'Threads')).toMatchObject({
      value: '1 unresolved',
      tone: 'warn'
    });
    expect(stand('COD-3', 'Merge')?.value).toBe('1 unresolved thread');
  });

  it('names the blocker a next item waits for', () => {
    const s = ticketDesk();
    const qv = s.data.runs?.qv;
    if (!qv) throw new Error('the fixture has a queue view');
    qv.next = [
      {
        ticket: 'COD-1',
        reason: 'ready',
        waitsFor: { kind: 'blocker', tickets: ['COD-60'] }
      }
    ];
    expect(stand('COD-1', 'Waits on', s)?.value).toBe(
      'the agent · after COD-60 is done'
    );
  });

  it('says whom it waits on, and what the session does', () => {
    expect(stand('COD-3', 'Waits on')).toMatchObject({
      value: 'you · Merge',
      tone: 'warn'
    });
    expect(stand('COD-3', 'Session')?.value).toBe('nuc · alive · working');
    expect(stand('COD-1', 'Waits on')?.value).toBe('the agent · next, ready');
  });

  it('lists the snooze, the priority and when Linear last changed it, and no blockers as none', () => {
    expect(stand('COD-3', 'Snoozed')?.value).toContain('on review');
    expect(stand('COD-3', 'Priority')?.value).toBe('Medium');
    expect(stand('COD-3', 'Updated')?.value).toContain('28 days ago');
    expect(stand('COD-3', 'Blockers')).toEqual({
      label: 'Blockers',
      value: 'none',
      tone: 'muted'
    });
  });

  it('says why an idea was discarded, and nothing for one that was not', () => {
    const s = filled();
    expect(stand('COD-51', 'Discarded', s)).toEqual({
      label: 'Discarded',
      value: 'not worth it',
      tone: 'muted'
    });
    expect(stand('COD-50', 'Discarded', s)).toBeUndefined();
  });

  it('names the open blockers of a ticket', () => {
    const s = filled();
    s.details.set('COD-4', {
      steps: 0,
      done: 0,
      next: null,
      idea: null,
      sentry: null,
      blockedBy: ['COD-2'],
      pr: null,
      prAt: null
    });
    expect(stand('COD-4', 'Blockers', s)).toEqual({
      label: 'Blockers',
      value: 'COD-2',
      tone: 'warn'
    });
    expect(stand('COD-6', 'Waits on', s)?.value).toBe('you · agent:ready');
  });

  it('has no PR lines for a ticket without a PR', () => {
    const labels = pane('COD-1').stands.map((x) => x.label);
    expect(labels).not.toContain('Checks');
    expect(pane('COD-1').pr).toBeNull();
  });

  it('carries the plan rows, and the note once it has been read', () => {
    const s = ticketDesk();
    s.details.set('COD-3', {
      ...(s.details.get('COD-3') ?? {
        steps: 0,
        done: 0,
        next: null,
        idea: null,
        sentry: null,
        blockedBy: [],
        pr: null,
        prAt: null
      }),
      stepList: [
        { text: 'One', mark: 'done' },
        { text: 'Two', mark: 'now' }
      ]
    });
    expect(pane('COD-3', s).steps).toHaveLength(2);
    expect(pane('COD-3', s)).toMatchObject({ note: null, noteRead: false });
    s.agentNotes.set('COD-3', { body: '**Agent: PR ready**\nDone.', at: 'x' });
    expect(pane('COD-3', s)).toMatchObject({
      note: { text: 'Agent: PR ready Done.', at: 'x' },
      noteRead: true
    });
    s.agentNotes.set('COD-3', null);
    expect(pane('COD-3', s)).toMatchObject({ note: null, noteRead: true });
  });

  it('carries the labels, the gap, the spend and no review, hand-offs or apply list', () => {
    expect(pane('COD-3')).toMatchObject({
      labels: ['review'],
      gaps: [
        {
          id: 'COD-3:stale',
          kind: 'stale',
          text: 'PR is stale. rebase it.',
          command: null
        }
      ],
      candidates: [],
      dismissedGaps: [],
      findings: [],
      handoffs: [],
      apply: [],
      done: false,
      spend: { total: '$6.00' }
    });
    expect(pane('COD-3').spend?.split).toContain('implementing');
  });

  it('moves a dismissed gap from the gaps to the dismissed ones, with its note', () => {
    const s = ticketDesk();
    s.data.gapDismissals = [
      {
        gap_id: 'COD-3:stale',
        at: NOW.toISOString(),
        actor: 'desk',
        note: 'waiting on the deploy'
      },
      // Its gap left the audit
      { gap_id: 'COD-3:gone', at: NOW.toISOString(), actor: null, note: null }
    ];
    const v = pane('COD-3', s);
    expect(v.gaps).toEqual([]);
    expect(v.dismissedGaps.map((d) => [d.gap.id, d.note])).toEqual([
      ['COD-3:stale', 'waiting on the deploy']
    ]);
    s.data.gapDismissals = [];
    expect(pane('COD-3', s).gaps).toHaveLength(1);
  });

  it('carries the open findings of the review, and not a dismissed one', () => {
    const s = ticketDesk();
    s.data.reviews = reviewRecord();
    expect(pane('COD-3', s).findings.map((f) => f.id)).toEqual([
      'thin-plan:COD-3:1b2c3d4e'
    ]);
    s.data.dismissals = [
      {
        finding_id: 'thin-plan:COD-3:1b2c3d4e',
        at: NOW.toISOString(),
        actor: 'desk',
        note: null
      }
    ];
    expect(pane('COD-3', s).findings).toEqual([]);
  });

  it('carries the hand-offs, and the apply list in its states', () => {
    const s = ticketDesk();
    s.data.closed = [
      ...(s.data.closed ?? []),
      issue('COD-5', {
        status: 'Done',
        statusType: 'completed',
        completedAt: '2026-10-28T10:00:00'
      })
    ];
    const item = (spec: string, over: Partial<ApplyItem> = {}): ApplyItem => ({
      text: spec,
      spec,
      kind: spec.split(' ')[0],
      args: spec.split(' ').slice(1),
      afterDeploy: false,
      checked: false,
      dropped: false,
      outcome: null,
      ...over
    });
    s.liveApply.set('COD-5', [
      item('restart a', { checked: true, outcome: 'applied 07:12Z' }),
      item('restart b', { dropped: true }),
      item('restart c', { outcome: 'refused: no token' }),
      item('restart d', { afterDeploy: true }),
      item('restart e')
    ]);
    const p = pane('COD-5', s);
    expect(p).toMatchObject({
      handoffs: ['check it'],
      done: true,
      completedAt: '2026-10-28T10:00:00'
    });
    expect(p.apply.map(({ label, tone, note }) => [label, tone, note])).toEqual(
      [
        ['applied', 'ok', 'applied 07:12Z'],
        ['dropped', 'muted', null],
        ['refused', 'bad', 'no token'],
        ['waiting for deploy', 'muted', null],
        ['pending', 'warn', null]
      ]
    );
  });

  it('holds only the id for a ticket the desk does not know', () => {
    expect(pane('COD-999')).toMatchObject({
      known: false,
      status: null,
      pr: null,
      needs: null,
      relatives: null,
      history: []
    });
  });

  it('names the parent and the siblings of a sub-issue, with their states', () => {
    expect(pane('COD-3').relatives).toEqual({
      parent: {
        id: 'COD-10',
        title: 'The root',
        state: { label: 'in progress', tone: 'info' }
      },
      children: [],
      siblings: [
        {
          id: 'COD-11',
          title: 'The sibling',
          state: { label: 'todo', tone: 'muted' }
        }
      ],
      truncated: false
    });
  });

  it('names the sub-issues of a parent, and when the scheduler cut them short', () => {
    const s = ticketDesk();
    const m = model(s, NOW);
    expect(paneOf(m, s, 'COD-10', NOW, waitsOf(s)).relatives).toMatchObject({
      parent: null,
      children: [{ id: 'COD-3' }, { id: 'COD-11' }],
      siblings: [],
      truncated: false
    });
    const cut = { ...m, tree: m.tree.map((r) => ({ ...r, truncated: true })) };
    expect(paneOf(cut, s, 'COD-10', NOW, waitsOf(s)).relatives?.truncated).toBe(
      true
    );
  });

  it('has no relatives for a ticket outside the tree, or a root without sub-issues', () => {
    expect(pane('COD-4').relatives).toBeNull();
    const s = ticketDesk();
    const m = model(s, NOW);
    const bare = { ...m, tree: m.tree.map((r) => ({ ...r, children: [] })) };
    expect(paneOf(bare, s, 'COD-10', NOW, waitsOf(s)).relatives).toBeNull();
  });

  it('keeps the relatives of a root whose sub-issues the scheduler cut off', () => {
    const s = ticketDesk();
    const m = model(s, NOW);
    const cut = {
      ...m,
      tree: m.tree.map((r) => ({ ...r, children: [], truncated: true }))
    };
    expect(paneOf(cut, s, 'COD-10', NOW, waitsOf(s)).relatives).toEqual({
      parent: null,
      children: [],
      siblings: [],
      truncated: true
    });
  });

  it('finds a ticket deeper in the tree, with its parent and its own sub-issues', () => {
    const s = ticketDesk();
    const m = model(s, NOW);
    const leaf = { ...m.tree[0].children[1], children: [] };
    const deep = {
      ...m,
      tree: m.tree.map((r) => ({
        ...r,
        children: r.children.map((c) =>
          c.ticket === 'COD-11'
            ? {
                ...c,
                children: [
                  { ...leaf, ticket: 'COD-12', title: 'Grandchild' },
                  { ...leaf, ticket: 'COD-13', title: 'Its sibling' }
                ]
              }
            : c
        )
      }))
    };
    expect(paneOf(deep, s, 'COD-12', NOW, waitsOf(s)).relatives).toMatchObject({
      parent: { id: 'COD-11' },
      siblings: [{ id: 'COD-13' }],
      children: []
    });
    expect(paneOf(deep, s, 'COD-11', NOW, waitsOf(s)).relatives).toMatchObject({
      parent: { id: 'COD-10' },
      siblings: [{ id: 'COD-3' }],
      children: [{ id: 'COD-12' }, { id: 'COD-13' }]
    });
  });

  it('carries the history newest first, from Linear and from GitHub', () => {
    const history = pane('COD-3').history;
    expect(history).toHaveLength(10);
    expect(history.map((h) => h.at)).toEqual(
      [...history.map((h) => h.at)].sort((a, b) => b - a)
    );
    expect(history.filter((h) => h.source === 'GitHub')).toEqual([
      {
        at: Date.parse('2026-10-29T10:05:00'),
        text: 'PR 7 check_suite:completed:success',
        source: 'GitHub'
      }
    ]);
    expect(history[0]).toMatchObject({ text: 'change 11', source: 'Linear' });
  });
});

describe('trimNote', () => {
  it('flattens the bold and the line breaks', () => {
    expect(trimNote('**Agent: PR ready**\n\nSteps 1–3\nlanded.')).toBe(
      'Agent: PR ready Steps 1–3 landed.'
    );
  });

  it('cuts a long comment at a word with an ellipsis', () => {
    const out = trimNote('word '.repeat(200));
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(NOTE_CHARS + 1);
    expect(out).not.toMatch(/wor…$/);
  });

  it('leaves a short comment whole', () => {
    expect(trimNote('Short.')).toBe('Short.');
  });
});

describe('paneOf, a gap with a command', () => {
  it('lifts the command out of the text', () => {
    const s = ticketDesk();
    s.data.runs = runs(
      view({
        audit: [
          gap('COD-3', 'stale-claim', {
            fix: 'Start `cdwr agent attend COD-3` to clear it'
          })
        ]
      })
    );
    const [g] = pane('COD-3', s).gaps;
    expect(g.command).toBe('cdwr agent attend COD-3');
    expect(g.text).toBe(
      'COD-3 is stale-claim. Start the command below to clear it.'
    );
  });
});
