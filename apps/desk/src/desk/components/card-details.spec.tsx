// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CardDetails } from '../types';
import type { NotReadyOrder } from '../view/deck';
import type { PhoneProgressPr } from '../view/phone';

import { CardDetailsFold } from './card-details';
import { NotReadyPage } from './not-ready-page';

afterEach(cleanup);

const NOW = new Date('2026-12-26T10:00:00Z');

const details = (over: Partial<CardDetails> = {}): CardDetails => ({
  state: 'backlog',
  priority: 2,
  labels: ['agent:review', 'sentry'],
  description: null,
  comment: null,
  parent: null,
  children: [],
  blockers: [],
  updatedAt: '2026-12-26T08:00:00Z',
  ...over
});

const PR: PhoneProgressPr = {
  number: 42,
  ci: 'green',
  copilot: 'reviewed',
  mergeable: 'mergeable',
  threads: 2
};

const fold = (d: CardDetails | null, pr: PhoneProgressPr | null = null) =>
  render(
    <CardDetailsFold
      details={d}
      pr={pr}
      url="https://linear.app/codeware/issue/COD-1"
      now={NOW}
    />
  );

const row = (name: string) =>
  document.querySelector<HTMLElement>(`[data-row="${name}"]`);

describe('CardDetailsFold', () => {
  it('renders nothing without details and without a PR', () => {
    fold(null);
    expect(screen.queryByTestId('card-details')).toBeNull();
  });

  it('is shut by default and opens from its summary', () => {
    fold(details());
    const el = screen.getByTestId('card-details') as HTMLDetailsElement;
    expect(el.open).toBe(false);
    expect(screen.getByText('Details').tagName).toBe('SUMMARY');
    el.open = true;
    expect(el.open).toBe(true);
  });

  it('shows state, priority and label chips, and omits what is empty', () => {
    fold(details());
    expect(row('status')?.textContent).toContain('Backlog');
    expect(row('status')?.textContent).toContain('High');
    expect(
      [...document.querySelectorAll('[data-label]')].map((e) => e.textContent)
    ).toEqual(['agent:review', 'sentry']);
    expect(row('description')).toBeNull();
    expect(row('comment')).toBeNull();
    expect(row('PR')).toBeNull();
    expect(row('Parent')).toBeNull();
  });

  it('shows the PR line when the ticket has a PR', () => {
    fold(details(), PR);
    expect(row('PR')?.textContent).toBe(
      'PR: #42 · CI green · Copilot reviewed · mergeable · 2 unresolved threads'
    );
  });

  it('shows only the PR for a view without details', () => {
    fold(null, PR);
    expect(row('PR')).not.toBeNull();
    expect(row('status')).toBeNull();
  });

  it('clamps a long description with Show more and Show less', () => {
    fold(details({ description: 'word '.repeat(100) }));
    const text = row('description')?.querySelector('p') as HTMLElement;
    expect(text.className).toContain('line-clamp-4');
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(text.className).not.toContain('line-clamp-4');
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(text.className).toContain('line-clamp-4');
  });

  it('offers no Show more for a short description', () => {
    fold(details({ description: 'Short report' }));
    expect(row('description')?.textContent).toBe('Short report');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the newest comment with who wrote it and how long ago', () => {
    fold(
      details({
        comment: {
          by: 'person',
          at: '2026-12-26T07:00:00Z',
          text: 'Go on\nwith it'
        }
      })
    );
    expect(row('comment')?.textContent).toBe('Håkan · 3 h ago: Go on\nwith it');
    cleanup();
    fold(
      details({
        comment: { by: 'agent', at: '2026-12-26T09:30:00Z', text: 'Planned' }
      })
    );
    expect(row('comment')?.textContent).toBe('Agent · 30 min ago: Planned');
  });

  it('lists parent, sub-issues and blockers with their state', () => {
    fold(
      details({
        parent: { ticket: 'COD-9', title: 'Epic', state: 'started' },
        children: [{ ticket: 'COD-11', title: 'Part', state: 'completed' }],
        blockers: [{ ticket: 'COD-7', state: 'unstarted' }]
      })
    );
    expect(row('Parent')?.textContent).toContain('COD-9 · Epic · In progress');
    expect(row('Sub-issues')?.textContent).toContain('COD-11 · Part · Done');
    expect(row('Blocked by')?.textContent).toContain('COD-7 · Todo');
    expect(row('Last updated')?.textContent).toBe('Last updated: 2 h ago');
  });

  it('links to Linear in a new tab', () => {
    fold(details());
    const a = screen.getByRole('link', { name: 'Open in Linear' });
    expect(a.getAttribute('href')).toBe(
      'https://linear.app/codeware/issue/COD-1'
    );
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noreferrer');
  });
});

describe('the fold on a deck card', () => {
  const card = (ticket: string): NotReadyOrder['cards'][number] => ({
    ticket,
    title: `Title ${ticket}`,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
    changedAt: null,
    parent: null,
    blockers: [],
    asks: null,
    details: details(),
    pr: null,
    bucket: 7,
    whyFirst: 'Oldest',
    reviewLine: null,
    sentry: false,
    verdict: null,
    primary: 'ready',
    reason: ''
  });

  // jsdom has no PointerEvent, and its Event drops clientX and pointerType
  beforeEach(() =>
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerType: string;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerType = init.pointerType ?? '';
        }
      }
    )
  );
  afterEach(() => vi.unstubAllGlobals());

  const mount = (onShow: () => void) =>
    render(
      <NotReadyPage
        deck={{
          cards: [card('COD-1'), card('COD-2')],
          later: [],
          piled: new Set()
        }}
        loaded
        deckLoaded
        ticket="COD-1"
        onShow={onShow}
        can
        now={NOW}
        readyStates={new Map()}
        sending={new Set()}
        notes={new Map()}
        actions={{
          ready: vi.fn(() => Promise.resolve(true)),
          later: vi.fn(() => Promise.resolve(true)),
          clearLater: vi.fn(() => Promise.resolve(true)),
          pile: vi.fn(() => Promise.resolve(true)),
          ask: vi.fn()
        }}
        threads={[]}
        onPress={vi.fn()}
      />
    );

  const drag = (el: Element) => {
    fireEvent.pointerDown(el, {
      clientX: 300,
      clientY: 10,
      pointerType: 'touch'
    });
    fireEvent.pointerMove(el, {
      clientX: 100,
      clientY: 12,
      pointerType: 'touch'
    });
    fireEvent.pointerUp(el, {
      clientX: 100,
      clientY: 12,
      pointerType: 'touch'
    });
  };

  it('a drag on the card steps the deck, so the harness can tell', () => {
    const onShow = vi.fn();
    mount(onShow);
    onShow.mockClear();
    drag(screen.getByText('Title COD-1'));
    expect(onShow).toHaveBeenCalledWith('COD-2');
  });

  it('does not start a swipe or move the deck from the fold', () => {
    const onShow = vi.fn();
    mount(onShow);
    onShow.mockClear();
    const el = screen.getByTestId('card-details') as HTMLDetailsElement;
    drag(el);
    drag(screen.getByText('Details'));
    expect(onShow).not.toHaveBeenCalled();
    expect(screen.getByTestId('deck-position').textContent).toBe('1 of 2');
    // Opening it changes nothing either
    fireEvent.click(screen.getByText('Details'));
    el.open = true;
    expect(onShow).not.toHaveBeenCalled();
  });

  it('stops the press and touch of the fold from reaching the card', () => {
    const outer = { down: vi.fn(), touch: vi.fn() };
    render(
      <div onPointerDown={outer.down} onTouchStart={outer.touch}>
        <CardDetailsFold
          details={details()}
          pr={null}
          url="https://linear.app/codeware/issue/COD-1"
          now={NOW}
        />
      </div>
    );
    fireEvent.pointerDown(screen.getByText('Details'));
    fireEvent.touchStart(screen.getByText('Details'));
    expect(outer.down).not.toHaveBeenCalled();
    expect(outer.touch).not.toHaveBeenCalled();
  });
});
