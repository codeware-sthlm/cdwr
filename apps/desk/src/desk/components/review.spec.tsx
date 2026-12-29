// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import { NO_TREE_FILTER, createState } from '../state';
import type { QueueTreeNode } from '../types';
import { NOW, reviewRecord, runs, view } from '../view/fixtures';
import { findingsByTicket } from '../view/review';

import { QueueTree } from './queue-tree';
import { FindingsPart, ReviewPanel } from './review';

const text = (el: Element | null): string => el?.textContent ?? '';

const panel = (over: Partial<Parameters<typeof ReviewPanel>[0]> = {}) => {
  const onReview = vi.fn();
  const onOpen = vi.fn();
  const c = render(
    <ReviewPanel
      review={reviewRecord()}
      now={NOW}
      can
      busy={false}
      note={null}
      onReview={onReview}
      onTicket={vi.fn()}
      open
      onOpen={onOpen}
      {...over}
    />
  ).container;
  return { c, onReview, onOpen };
};

describe('ReviewPanel closed', () => {
  it('shows one line: the first sentence, the counts and the age', () => {
    const { c } = panel({
      open: false,
      review: reviewRecord({ brief: 'Two PRs wait. COD-1 failed twice.' })
    });
    const t = text(c);
    expect(text(c.querySelector('[data-review-toggle]'))).toBe('Two PRs wait.');
    expect(text(c.querySelector('[data-review-counts]'))).toBe(
      'Do next 1 · Stale 1 · Suggestions 1 · 30 min ago'
    );
    expect(t).not.toContain('COD-1 failed twice');
    expect(t).not.toContain('Merge the PR');
    expect(c.querySelector('h3')).toBeNull();
    expect(c.querySelector('[data-review-now]')).not.toBeNull();
  });

  it('leaves a zero count out', () => {
    const { c } = panel({
      open: false,
      review: reviewRecord({ stale: [], suggestions: [] })
    });
    expect(text(c.querySelector('[data-review-counts]'))).toBe(
      'Do next 1 · 30 min ago'
    );
  });

  it('flags what the queue did on its own that failed, in the closed header', () => {
    const { c } = panel({ open: false });
    const flag = c.querySelector('[data-review-own-failed]');
    expect(text(flag)).toBe('1 own action to check');
    expect(flag?.querySelector('[data-slot="badge"]')?.className).toContain(
      'text-warn-text'
    );
  });

  it('counts several own actions to check, and flags none when all went well', () => {
    const item = (result: string, n: number) => ({
      at: `2026-10-28T0${n}:00:00`,
      kind: 'merge',
      ticket: `COD-${n}`,
      pr: n,
      title: null,
      target: null,
      result,
      reason: null
    });
    const own = (results: string[]) => ({
      since: '2026-10-28T08:00:00',
      until: '',
      items: results.map((r, n) => item(r, n + 1))
    });
    const two = panel({
      open: false,
      review: reviewRecord({ own: own(['held', 'refused', 'merged']) })
    });
    expect(text(two.c.querySelector('[data-review-own-failed]'))).toBe(
      '2 own actions to check'
    );
    cleanup();
    const none = panel({
      open: false,
      review: reviewRecord({ own: own(['merged']) })
    });
    expect(none.c.querySelector('[data-review-own-failed]')).toBeNull();
    cleanup();
    const unread = panel({ open: false, review: reviewRecord({ own: null }) });
    expect(unread.c.querySelector('[data-review-own-failed]')).toBeNull();
  });

  it('asks to open from the header', () => {
    const { c, onOpen } = panel({ open: false });
    fireEvent.click(c.querySelector('[data-review-toggle]') as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith(true);
  });
});

describe('ReviewPanel open', () => {
  it('keeps the header and shows the sections under it', () => {
    const { c } = panel();
    expect(c.querySelector('[data-review-toggle]')).not.toBeNull();
    expect([...c.querySelectorAll('h3')].map((h) => text(h))).toEqual(
      expect.arrayContaining(['Do next', 'Stale', 'Suggestions'])
    );
    expect(c.querySelectorAll('[data-review-now]')).toHaveLength(1);
  });

  it('asks to close from the header', () => {
    const { c, onOpen } = panel();
    fireEvent.click(c.querySelector('[data-review-toggle]') as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith(false);
  });
});

describe('ReviewPanel', () => {
  it('shows the brief, the numbered actions, stale tickets and suggestions', () => {
    const { c } = panel();
    const t = text(c);
    expect(t).toContain('Two PRs wait on you');
    expect(t).toContain('Merge the PR');
    expect(t).toContain('Checks passed');
    expect(c.querySelectorAll('ol > li')).toHaveLength(1);
    expect(t).toContain('Untouched for 30 days');
    expect(t).toContain('A quick win');
  });

  it('links an action to its ticket', () => {
    const { c } = panel();
    expect(c.querySelector('ol a')?.getAttribute('href')).toContain('COD-1');
  });

  it('says when it ran and what it cost', () => {
    expect(text(panel().c)).toContain('reviewed 30 min ago · $0.42 · sonnet');
  });

  it('lists what the queue did on its own, oldest first, and marks trouble', () => {
    const { c } = panel();
    const t = text(c);
    expect(t).toContain('On its own since Oct 28');
    const rows = [...c.querySelectorAll('[data-own-item]')];
    expect(rows).toHaveLength(3);
    expect(text(rows[0])).toContain('merged');
    expect(text(rows[0])).toContain('Add the thing');
    // With no ticket the target leads the row, and only there
    expect(text(rows[1])).toContain('deploy success');
    expect(text(rows[1]).split('cms')).toHaveLength(2);
    expect(text(rows[2])).toContain('held');
    expect(text(rows[2])).toContain('a rename needs your look');
    expect(rows.map((r) => r.getAttribute('data-own-item'))).toEqual([
      '',
      '',
      'trouble'
    ]);
    expect(rows[0].querySelector('a')?.getAttribute('href')).toContain('COD-6');
  });

  it('says so when the queue did nothing on its own', () => {
    const own = { since: '2026-10-28T08:00:00', until: '', items: [] };
    const { c } = panel({ review: reviewRecord({ own }) });
    expect(text(c)).toContain('Nothing on its own since Oct 28.');
    expect(c.querySelector('[data-own]')).toBeNull();
  });

  it('shows nothing about it when the review did not read it', () => {
    const { c } = panel({ review: reviewRecord({ own: null }) });
    expect(text(c)).not.toContain('on its own');
    expect(c.querySelector('[data-own]')).toBeNull();
  });

  it('sends a review from its button', () => {
    const { c, onReview } = panel();
    const button = c.querySelector<HTMLButtonElement>('[data-review-now]');
    expect(text(button)).toBe('Review now');
    fireEvent.click(button as HTMLElement);
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('has no button without a control token', () => {
    expect(
      panel({ can: false }).c.querySelector('[data-review-now]')
    ).toBeNull();
  });

  it('disables the button while a request is in flight and shows a refusal', () => {
    const { c } = panel({ busy: true, note: 'no scheduler reports from nuc' });
    expect(
      c.querySelector<HTMLButtonElement>('[data-review-now]')?.disabled
    ).toBe(true);
    expect(text(c)).toContain('no scheduler reports from nuc');
  });

  it('reads one line and the button when there is no review yet', () => {
    const { c } = panel({ review: null });
    expect(text(c)).toContain('No review yet.');
    expect(c.querySelector('[data-review-now]')).not.toBeNull();
  });

  it('leaves the button out of the empty line without a token', () => {
    const { c } = panel({ review: null, can: false });
    expect(text(c)).toContain('No review yet.');
    expect(c.querySelector('button')).toBeNull();
  });
});

describe('FindingsPart', () => {
  const [blocks] = reviewRecord().findings;
  const part = (can = true) => {
    const onDismiss = vi.fn();
    const c = render(
      <FindingsPart
        findings={[blocks]}
        can={can}
        dismissing={new Set()}
        notes={new Map()}
        onDismiss={onDismiss}
      />
    ).container;
    return { c, onDismiss };
  };

  it('shows the kind, the fix and the evidence', () => {
    const t = text(part().c);
    expect(t).toContain('AI · stale PR');
    expect(t).toContain('Rebase it');
    expect(t).toContain('no push in 9 days');
  });

  it('colours the badge by severity', () => {
    const badge = part().c.querySelector('[data-slot="badge"]');
    expect(badge?.className).toContain('text-warn-text');
  });

  it('dismisses with the finding id and the note', () => {
    const { c, onDismiss } = part();
    fireEvent.change(c.querySelector('input') as HTMLElement, {
      target: { value: 'not a problem' }
    });
    fireEvent.click(c.querySelector('[data-dismiss]') as HTMLElement);
    expect(onDismiss).toHaveBeenCalledWith(
      'stale-pr:COD-2:0a1b2c3d',
      'not a problem'
    );
  });

  it('dismisses without a note', () => {
    const { c, onDismiss } = part();
    fireEvent.click(c.querySelector('[data-dismiss]') as HTMLElement);
    expect(onDismiss).toHaveBeenCalledWith('stale-pr:COD-2:0a1b2c3d', '');
  });

  it('caps the note at 200 characters', () => {
    expect(part().c.querySelector('input')?.maxLength).toBe(200);
  });

  it('has no dismiss without a control token', () => {
    expect(part(false).c.querySelector('button')).toBeNull();
  });

  it('shows nothing without findings', () => {
    const c = render(
      <FindingsPart
        findings={[]}
        can
        dismissing={new Set()}
        notes={new Map()}
        onDismiss={vi.fn()}
      />
    ).container;
    expect(c.innerHTML).toBe('');
  });
});

describe('AI badges on the tree', () => {
  const node = (ticket: string): QueueTreeNode => ({
    ticket,
    title: `Tree ${ticket}`,
    state: 'started',
    label: null,
    pr: null,
    position: null,
    waiting: false,
    blockers: [],
    gaps: [],
    children: []
  });

  const tree = (dismissed: string[]) => {
    const state = createState();
    state.data.runs = runs(view({ tree: [node('COD-2'), node('COD-3')] }));
    return render(
      <QueueTree
        m={model(state, NOW)}
        details={state.details}
        now={NOW}
        filter={{ ...NO_TREE_FILTER, finished: true }}
        onFilter={vi.fn()}
        finishedOpen={{}}
        onFinishedOpen={vi.fn()}
        onOpenAll={vi.fn()}
        open={{}}
        onOpen={vi.fn()}
        selected={null}
        onSelect={vi.fn()}
        done={null}
        doneError={undefined}
        onOlder={vi.fn()}
        onRetryDone={vi.fn()}
        threads={[]}
        onPress={vi.fn()}
        findings={findingsByTicket(
          reviewRecord(),
          dismissed.map((finding_id) => ({
            finding_id,
            at: NOW.toISOString(),
            actor: 'desk',
            note: null
          }))
        )}
      />
    ).container;
  };

  const badge = (c: HTMLElement, words: string) =>
    [...c.querySelectorAll('[data-slot="badge"]')].find(
      (b) => text(b) === words
    );

  it('puts a badge on the row of its ticket, coloured by severity', () => {
    const c = tree([]);
    expect(badge(c, 'AI · stale PR')?.className).toContain('text-warn-text');
    expect(badge(c, 'AI · thin plan')?.className).toContain(
      'text-muted-foreground'
    );
    expect(
      c
        .querySelector('#tree-row-COD-2')
        ?.contains(badge(c, 'AI · stale PR') ?? null)
    ).toBe(true);
  });

  it('leaves a dismissed finding off its row', () => {
    const c = tree(['stale-pr:COD-2:0a1b2c3d']);
    expect(badge(c, 'AI · stale PR')).toBeUndefined();
    expect(badge(c, 'AI · thin plan')).not.toBeUndefined();
  });
});
