// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NotReadyOrder } from '../view/deck';
import type { DecideRow } from '../view/overview-flow';

import { DecideChips, DecidePage } from './decide-page';

afterEach(cleanup);

const NOW = new Date('2026-12-26T10:00:00Z');

const row = (over: Partial<DecideRow> = {}): DecideRow => ({
  key: 'not-ready',
  title: 'Not ready',
  count: 3,
  changed: null,
  link: { page: 'queue', tab: 'not-ready' },
  ...over
});

const card = (ticket: string): NotReadyOrder['cards'][number] => ({
  ticket,
  title: `Title ${ticket}`,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  changedAt: null,
  parent: null,
  blockers: [],
  asks: null,
  details: null,
  pr: null,
  bucket: 7,
  whyFirst: 'Oldest',
  reviewLine: null,
  sentry: false,
  verdict: null,
  primary: 'ready',
  reason: ''
});

const mount = (over: Partial<Parameters<typeof DecidePage>[0]> = {}) => {
  const props: Parameters<typeof DecidePage>[0] = {
    decide: [row()],
    onOpenDecide: vi.fn(),
    pile: 2,
    onPile: vi.fn(),
    deck: { cards: [card('COD-1')], later: [], piled: new Set() },
    loaded: true,
    deckLoaded: true,
    ticket: 'COD-1',
    onShow: vi.fn(),
    can: true,
    now: NOW,
    readyStates: new Map(),
    sending: new Set(),
    notes: new Map(),
    actions: {
      ready: vi.fn(() => Promise.resolve(true)),
      later: vi.fn(() => Promise.resolve(true)),
      clearLater: vi.fn(() => Promise.resolve(true)),
      pile: vi.fn(() => Promise.resolve(true)),
      ask: vi.fn()
    },
    threads: [],
    onPress: vi.fn(),
    ...over
  };
  render(<DecidePage {...props} />);
  return props;
};

describe('DecideChips', () => {
  it('draws a chip per row with its count, a dash while unread, and opens its target', () => {
    const onOpen = vi.fn();
    render(
      <DecideChips
        rows={[
          row(),
          row({
            key: 'cinema',
            title: 'Cinema',
            count: null,
            link: { page: 'cinema' }
          })
        ]}
        onOpen={onOpen}
      />
    );
    const chips = screen.getAllByRole('button');
    expect(chips[0].textContent).toContain('3');
    expect(chips[1].textContent).toContain('–');
    fireEvent.click(chips[0]);
    expect(onOpen).toHaveBeenLastCalledWith({
      page: 'queue',
      tab: 'not-ready'
    });
  });

  it('says how many cards changed today', () => {
    render(<DecideChips rows={[row({ changed: 2 })]} onOpen={vi.fn()} />);
    expect(screen.getByText('2 changed today')).toBeTruthy();
  });
});

describe('DecidePage', () => {
  it('puts the chips on top of the Not ready deck', () => {
    mount();
    const chips = screen.getByTestId('decide-chips');
    const deck = screen.getByTestId('not-ready-page');
    expect(chips.compareDocumentPosition(deck)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(screen.getByTestId('deck-card')).toBeTruthy();
  });

  it('opens a chip through the page', () => {
    const p = mount();
    fireEvent.click(screen.getByRole('button', { name: /Not ready/ }));
    expect(p.onOpenDecide).toHaveBeenCalledWith({
      page: 'queue',
      tab: 'not-ready'
    });
  });

  it('leaves out the chips when no row is left', () => {
    mount({ decide: [] });
    expect(screen.queryByTestId('decide-chips')).toBeNull();
    expect(screen.getByTestId('not-ready-page')).toBeTruthy();
  });

  it('reaches the Dismiss pile, with its count', () => {
    const p = mount();
    const pile = screen.getByTestId('decide-pile');
    expect(pile.textContent).toContain('Dismiss pile');
    expect(pile.textContent).toContain('2');
    fireEvent.click(pile);
    expect(p.onPile).toHaveBeenCalledTimes(1);
  });

  it('shows a dash for the pile until the deck rows are read', () => {
    mount({ pile: null });
    expect(screen.getByTestId('decide-pile').textContent).toContain('–');
  });
});
