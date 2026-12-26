// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NotReadyOrder } from '../view/deck';

import { type NotReadyActions, NotReadyPage } from './not-ready-page';
import { type PileActions, PilePage } from './pile-page';

afterEach(cleanup);

const NOW = new Date('2026-12-26T10:00:00Z');

const card = (
  ticket: string,
  over: Partial<NotReadyOrder['cards'][number]> = {}
): NotReadyOrder['cards'][number] => ({
  ticket,
  title: `Title ${ticket}`,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  parent: null,
  blockers: [],
  asks: null,
  bucket: 5,
  whyFirst: 'Oldest',
  reviewLine: null,
  sentry: false,
  verdict: null,
  primary: 'ready',
  reason: '',
  ...over
});

const actions = (): NotReadyActions => ({
  ready: vi.fn(() => Promise.resolve(true)),
  later: vi.fn(() => Promise.resolve(true)),
  clearLater: vi.fn(() => Promise.resolve(true)),
  pile: vi.fn(() => Promise.resolve(true)),
  ask: vi.fn()
});

const mount = (
  deck: NotReadyOrder,
  a: NotReadyActions = actions(),
  can = true
) => {
  render(
    <NotReadyPage
      deck={deck}
      loaded
      can={can}
      now={NOW}
      readyStates={new Map()}
      sending={new Set()}
      notes={new Map()}
      actions={a}
    />
  );
  return a;
};

const button = (name: string) => screen.getByRole('button', { name });

describe('NotReadyPage', () => {
  it('draws the first card with why it comes first, and how many are left', () => {
    mount({
      cards: [
        card('COD-1', {
          whyFirst: 'Open question',
          asks: 'Which tenant?',
          reviewLine: 'Done on main',
          blockers: ['COD-9'],
          parent: { ticket: 'COD-2', title: 'Parent' }
        }),
        card('COD-3')
      ],
      later: []
    });
    const c = screen.getByTestId('deck-card');
    expect(c.getAttribute('data-ticket')).toBe('COD-1');
    expect(c.querySelector('[data-why-first]')?.textContent).toBe(
      'Open question'
    );
    expect(c.textContent).toContain('Which tenant?');
    expect(c.textContent).toContain('Done on main');
    expect(c.textContent).toContain('COD-9');
    expect(c.textContent).toContain('COD-2');
    expect(screen.getByTestId('deck-left').textContent).toBe('1 left');
  });

  it('presses ready, then shows the next card', async () => {
    const a = mount({ cards: [card('COD-1'), card('COD-3')], later: [] });
    fireEvent.click(button('Ready'));
    expect(a.ready).toHaveBeenCalledWith('COD-1');
    await waitFor(() =>
      expect(screen.getByTestId('deck-card').getAttribute('data-ticket')).toBe(
        'COD-3'
      )
    );
  });

  it('makes Dismiss the main move of a noise Sentry card, prefilled', () => {
    const a = mount({
      cards: [
        card('COD-1', {
          sentry: true,
          verdict: 'noise',
          primary: 'dismiss',
          reason: 'Sentry verdict: noise'
        })
      ],
      later: []
    });
    expect(screen.getByText('Sentry: noise')).toBeTruthy();
    expect(button('Ready').className).not.toContain('bg-primary');
    fireEvent.click(button('Dismiss'));
    expect((screen.getByLabelText('Reason') as HTMLInputElement).value).toBe(
      'Sentry verdict: noise'
    );
    expect(screen.getByTestId('dismiss-form').textContent).toContain(
      'Do not put secrets'
    );
    fireEvent.click(button('Add to the pile'));
    expect(a.pile).toHaveBeenCalledWith('COD-1', 'Sentry verdict: noise');
  });

  it('adds a dismissed ticket to the pile with the reason typed', () => {
    const a = mount({ cards: [card('COD-1')], later: [] });
    fireEvent.click(button('Dismiss'));
    expect((screen.getByLabelText('Reason') as HTMLInputElement).value).toBe(
      ''
    );
    expect(button('Add to the pile').hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Done on main' }
    });
    fireEvent.click(button('Add to the pile'));
    expect(a.pile).toHaveBeenCalledWith('COD-1', 'Done on main');
  });

  it('puts a ticket off until it changes, with the ticket updated time', () => {
    const a = mount({ cards: [card('COD-1')], later: [] });
    fireEvent.click(button('Later'));
    fireEvent.click(button('Until it changes'));
    expect(a.later).toHaveBeenCalledWith('COD-1', null, '2026-12-20T00:00:00Z');
  });

  it('opens the chat with a question or a rewrite request', () => {
    const a = mount({ cards: [card('COD-1')], later: [] });
    fireEvent.click(button('Ask'));
    fireEvent.click(button('Sharpen'));
    const asks = vi.mocked(a.ask).mock.calls.map(([text]) => text);
    expect(asks[0]).toContain('COD-1');
    expect(asks[1]).toMatch(/propose a rewrite of the description$/);
  });

  it('lists the put-off tickets, each with a Clear', () => {
    const a = mount({
      cards: [],
      later: [
        {
          ticket: 'COD-4',
          title: 'Four',
          until: null,
          label: 'until it changes'
        }
      ]
    });
    expect(screen.getByTestId('later-list').textContent).toContain(
      'until it changes'
    );
    fireEvent.click(button('Clear'));
    expect(a.clearLater).toHaveBeenCalledWith('COD-4');
  });

  it('sends nothing without the control token', () => {
    mount({ cards: [card('COD-1')], later: [] }, actions(), false);
    expect(button('Ready').hasAttribute('disabled')).toBe(true);
  });
});

describe('PilePage', () => {
  const pile = [
    { ticket: 'COD-1', reason: 'Done on main', at: '', actor: 'desk' },
    { ticket: 'COD-2', reason: 'done on main', at: '', actor: 'desk' },
    { ticket: 'COD-3', reason: 'Duplicate', at: '', actor: 'desk' }
  ];
  const mountPile = (
    over: Partial<Parameters<typeof PilePage>[0]> = {}
  ): PileActions => {
    const a: PileActions = {
      remove: vi.fn(() => Promise.resolve(true)),
      apply: vi.fn(() => Promise.resolve(true))
    };
    render(
      <PilePage
        pile={pile}
        loaded
        can
        batch={null}
        sending={new Set()}
        notes={new Map()}
        actions={a}
        {...over}
      />
    );
    return a;
  };

  it('names the reason most items share and applies the whole pile', () => {
    const a = mountPile();
    expect(screen.getByTestId('pile-note').textContent).toContain(
      '2 of 3 share the reason “Done on main”'
    );
    fireEvent.click(button('Apply · dismiss 3'));
    expect(a.apply).toHaveBeenCalledWith([
      { ticket: 'COD-1', reason: 'Done on main' },
      { ticket: 'COD-2', reason: 'done on main' },
      { ticket: 'COD-3', reason: 'Duplicate' }
    ]);
  });

  it('applies the first 25 of a longer pile', () => {
    const long = Array.from({ length: 30 }, (_, i) => ({
      ticket: `COD-${i + 1}`,
      reason: `Reason ${i}`,
      at: '',
      actor: 'desk'
    }));
    const a = mountPile({ pile: long });
    fireEvent.click(button('Apply · dismiss 25'));
    expect(vi.mocked(a.apply).mock.calls[0][0]).toHaveLength(25);
  });

  it('removes one ticket', () => {
    const a = mountPile();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[2]);
    expect(a.remove).toHaveBeenCalledWith('COD-3');
  });

  it('shows a pending batch and the note of an applied one', () => {
    mountPile({ batch: { state: 'pending' } });
    expect(document.querySelector('[data-batch]')?.textContent).toContain(
      'waiting for the scheduler'
    );
    cleanup();
    mountPile({
      batch: { state: 'applied', at: null, note: 'COD-3 refused: started' }
    });
    expect(document.querySelector('[data-batch]')?.textContent).toContain(
      'COD-3 refused: started'
    );
  });
});
