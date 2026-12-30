// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChatThreadRow } from '../../supabase';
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

/** A deck of the cards, with nothing put off and nothing on the pile unless given */
const orderOf = (
  cards: NotReadyOrder['cards'],
  later: NotReadyOrder['later'] = [],
  piled: readonly string[] = []
): NotReadyOrder => ({ cards, later, piled: new Set(piled) });

type Extra = Partial<
  Pick<
    Parameters<typeof NotReadyPage>[0],
    'ticket' | 'onShow' | 'loaded' | 'deckLoaded' | 'threads'
  >
>;

/** Holds the cursor as the app does: `ticket` starts it, and `onShow` writes it back */
const Host = ({
  extra,
  ...rest
}: Omit<Parameters<typeof NotReadyPage>[0], 'ticket' | 'onShow'> & {
  extra: Extra;
}) => {
  const [ticket, setTicket] = useState<string | null>(extra.ticket ?? null);
  return (
    <NotReadyPage
      {...rest}
      ticket={ticket}
      onShow={(next) => {
        extra.onShow?.(next);
        setTicket(next);
      }}
    />
  );
};

const onPress = vi.fn();

const page = (
  deck: NotReadyOrder,
  a: NotReadyActions,
  can = true,
  sending: ReadonlySet<string> = new Set(),
  extra: Extra = {}
) => (
  <Host
    deck={deck}
    loaded={extra.loaded ?? true}
    deckLoaded={extra.deckLoaded ?? true}
    can={can}
    now={NOW}
    readyStates={new Map()}
    sending={sending}
    notes={new Map()}
    actions={a}
    threads={extra.threads ?? []}
    onPress={onPress}
    extra={extra}
  />
);

const mount = (
  deck: NotReadyOrder,
  a: NotReadyActions = actions(),
  can = true,
  sending: ReadonlySet<string> = new Set(),
  extra: Extra = {}
) => {
  render(page(deck, a, can, sending, extra));
  return a;
};

const button = (name: string) => screen.getByRole('button', { name });

describe('NotReadyPage', () => {
  it('shows the chat icon on a card with a thread, and opens it', () => {
    const t: ChatThreadRow = {
      id: 't1',
      title: 'Question about COD-1',
      status: 'open',
      labels: [],
      created_at: '2026-12-25T08:00:00Z',
      updated_at: '2026-12-25T08:00:00Z',
      reopened_at: null
    };
    mount(orderOf([card('COD-1'), card('COD-3')]), actions(), true, new Set(), {
      threads: [t]
    });
    const c = screen.getByTestId('deck-card');
    const icon = c.querySelector('[data-card-chat="COD-1"]');
    expect(icon).not.toBeNull();
    fireEvent.click(icon as HTMLElement);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 't1' });
    fireEvent.click(button('Next'));
    expect(
      screen.getByTestId('deck-card').querySelector('[data-card-chat]')
    ).toBeNull();
  });

  it('shows when a card was filed, and when it changed if that differs', () => {
    mount(orderOf([card('COD-1')]));
    const age = () =>
      screen.getByTestId('deck-card').querySelector('[data-age]')?.textContent;
    expect(age()).toBe('filed 25 d');
    cleanup();
    mount(orderOf([card('COD-1', { changedAt: '2026-12-26T08:00:00Z' })]));
    expect(age()).toBe('filed 25 d · changed 2 h');
    cleanup();
    // Changed as long ago as it was filed: one age is enough
    mount(orderOf([card('COD-1', { changedAt: '2026-12-01T00:00:00Z' })]));
    expect(age()).toBe('filed 25 d');
  });

  it('draws the first card with why it comes first, and how many are left', () => {
    mount(
      orderOf([
        card('COD-1', {
          whyFirst: 'Open question',
          asks: 'Which tenant?',
          reviewLine: 'Done on main',
          blockers: ['COD-9'],
          parent: { ticket: 'COD-2', title: 'Parent' }
        }),
        card('COD-3')
      ])
    );
    const c = screen.getByTestId('deck-card');
    expect(c.getAttribute('data-ticket')).toBe('COD-1');
    expect(c.querySelector('[data-why-first]')?.textContent).toBe(
      'Open question'
    );
    expect(c.textContent).toContain('Which tenant?');
    expect(c.textContent).toContain('Done on main');
    expect(c.textContent).toContain('COD-9');
    expect(c.textContent).toContain('COD-2');
    expect(screen.getByTestId('deck-position').textContent).toBe('1 of 2');
  });

  const three = (): NotReadyOrder =>
    orderOf([card('COD-1'), card('COD-2'), card('COD-3')]);
  const shownTicket = () =>
    screen.getByTestId('deck-card').getAttribute('data-ticket');
  const position = () => screen.getByTestId('deck-position').textContent;
  const noActionCalled = (a: NotReadyActions) => {
    for (const fn of [a.ready, a.later, a.clearLater, a.pile, a.ask])
      expect(fn).not.toHaveBeenCalled();
  };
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
  const drag = (
    el: Element,
    [x1, y1]: [number, number],
    [x2, y2]: [number, number],
    pointerType = 'touch'
  ) => {
    fireEvent.pointerDown(el, { clientX: x1, clientY: y1, pointerType });
    fireEvent.pointerMove(el, { clientX: x2, clientY: y2, pointerType });
    fireEvent.pointerUp(el, { clientX: x2, clientY: y2, pointerType });
  };

  it('steps with Previous and Next, stopping at both ends, and calls no action', () => {
    const a = mount(three());
    expect(position()).toBe('1 of 3');
    expect(button('Previous').hasAttribute('disabled')).toBe(true);
    fireEvent.click(button('Next'));
    expect(shownTicket()).toBe('COD-2');
    expect(position()).toBe('2 of 3');
    fireEvent.click(button('Next'));
    expect(shownTicket()).toBe('COD-3');
    expect(position()).toBe('3 of 3');
    expect(button('Next').hasAttribute('disabled')).toBe(true);
    expect(button('Previous').hasAttribute('disabled')).toBe(false);
    fireEvent.click(button('Previous'));
    expect(shownTicket()).toBe('COD-2');
    noActionCalled(a);
  });

  it('moves the card with a horizontal swipe, left for next and right for previous', () => {
    const a = mount(three());
    const c = screen.getByTestId('deck-card');
    drag(c, [200, 100], [100, 110]);
    expect(shownTicket()).toBe('COD-2');
    drag(screen.getByTestId('deck-card'), [100, 100], [200, 90]);
    expect(shownTicket()).toBe('COD-1');
    // no wrap at the first card
    drag(screen.getByTestId('deck-card'), [100, 100], [200, 100]);
    expect(shownTicket()).toBe('COD-1');
    noActionCalled(a);
  });

  it('ignores a short, a vertical-ish or a button-started drag', () => {
    const a = mount(three());
    const c = screen.getByTestId('deck-card');
    drag(c, [200, 100], [170, 100]);
    drag(c, [200, 100], [120, 300]);
    drag(button('Later'), [200, 100], [50, 100]);
    expect(shownTicket()).toBe('COD-1');
    noActionCalled(a);
  });

  it('ignores a mouse drag, so a text selection never steps', () => {
    mount(three());
    drag(screen.getByTestId('deck-card'), [200, 100], [50, 100], 'mouse');
    expect(shownTicket()).toBe('COD-1');
  });

  it('forgets a drag that left the card before it ended', () => {
    mount(three());
    const c = screen.getByTestId('deck-card');
    fireEvent.pointerDown(c, {
      clientX: 200,
      clientY: 100,
      pointerType: 'touch'
    });
    fireEvent.pointerLeave(c);
    fireEvent.pointerUp(c, { clientX: 50, clientY: 100, pointerType: 'touch' });
    expect(shownTicket()).toBe('COD-1');
  });

  it('does not start a swipe on the Later or Dismiss panel', () => {
    mount(three());
    fireEvent.click(button('Later'));
    drag(screen.getByTestId('later-choice'), [200, 100], [50, 100]);
    expect(shownTicket()).toBe('COD-1');
    fireEvent.click(button('Dismiss'));
    drag(
      screen.getByText(/The reason becomes a comment/),
      [200, 100],
      [50, 100]
    );
    expect(shownTicket()).toBe('COD-1');
  });

  it('keeps the card on show while its move is in flight', () => {
    mount(three(), actions(), true, new Set(['ready COD-1']));
    expect(button('Next').hasAttribute('disabled')).toBe(true);
    drag(screen.getByTestId('deck-card'), [200, 100], [50, 100]);
    expect(shownTicket()).toBe('COD-1');
  });

  it('stays at the place when a refresh drops the shown ticket', () => {
    const a = actions();
    const { rerender } = render(page(three(), a));
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(shownTicket()).toBe('COD-3');
    rerender(
      page(
        orderOf([card('COD-1'), card('COD-2'), card('COD-4'), card('COD-5')]),
        a
      )
    );
    expect(shownTicket()).toBe('COD-4');
    expect(position()).toBe('3 of 4');
  });

  it('shows the legend with both groups, always', () => {
    mount(three());
    const l = screen.getByTestId('deck-legend');
    expect(l.textContent).toContain('Changes the ticket');
    expect(l.textContent).toContain('Only opens the chat');
    expect(l.textContent).toContain('Previous, Next and a swipe');
  });

  it('shows the right card after a move that follows browsing', async () => {
    const a = mount(three());
    fireEvent.click(button('Next'));
    fireEvent.click(button('Ready'));
    expect(a.ready).toHaveBeenCalledWith('COD-2');
    await waitFor(() => expect(shownTicket()).toBe('COD-3'));
    expect(position()).toBe('2 of 2');
    expect(button('Previous').hasAttribute('disabled')).toBe(false);
    expect(button('Next').hasAttribute('disabled')).toBe(true);
  });

  it('stays on the next card when a refresh drops the moved one', async () => {
    const a = actions();
    const { rerender } = render(page(three(), a));
    fireEvent.click(button('Ready'));
    await waitFor(() => expect(shownTicket()).toBe('COD-2'));
    rerender(page(orderOf([card('COD-2'), card('COD-3')]), a));
    expect(shownTicket()).toBe('COD-2');
    expect(position()).toBe('1 of 2');
  });

  describe('deep link', () => {
    const notOnDeck = () => screen.queryByTestId('not-on-deck')?.textContent;

    it('opens on the card the link names, once the queue has loaded', () => {
      const a = actions();
      const { rerender } = render(
        page(three(), a, true, new Set(), { ticket: 'COD-3', loaded: false })
      );
      expect(screen.queryByTestId('deck-card')).toBeNull();
      rerender(
        page(three(), a, true, new Set(), { ticket: 'COD-3', loaded: true })
      );
      expect(shownTicket()).toBe('COD-3');
      expect(position()).toBe('3 of 3');
      expect(notOnDeck()).toBeUndefined();
    });

    const later = [
      {
        ticket: 'COD-9',
        title: 'Nine',
        until: '2027-01-03',
        label: 'until 3 Jan'
      }
    ];

    it.each([
      [
        'a ticket put off until a date',
        later,
        [],
        'COD-9 is not on the deck: put off until 3 Jan'
      ],
      [
        'a ticket put off until it changes',
        [{ ...later[0], until: null, label: 'until it changes' }],
        [],
        'COD-9 is not on the deck: put off until it changes'
      ],
      [
        'a ticket on the pile',
        [],
        ['COD-9'],
        'COD-9 is not on the deck: on the pile'
      ],
      [
        'a ticket that waits for no label',
        [],
        [],
        'COD-9 is not on the deck: not waiting for a label'
      ]
    ])('opens on the first card with a line for %s', (_, put, piled, line) => {
      mount(orderOf(three().cards, put, piled), actions(), true, new Set(), {
        ticket: 'COD-9'
      });
      expect(shownTicket()).toBe('COD-1');
      expect(position()).toBe('1 of 3');
      expect(notOnDeck()).toBe(line);
    });

    it('waits for the deck rows before it says a ticket is not on the deck', () => {
      const a = actions();
      const { rerender } = render(
        page(three(), a, true, new Set(), {
          ticket: 'COD-9',
          deckLoaded: false
        })
      );
      expect(screen.queryByTestId('deck-card')).toBeNull();
      expect(notOnDeck()).toBeUndefined();
      expect(screen.getByRole('status').textContent).toBe('Loading…');
      rerender(
        page(orderOf(three().cards, [], ['COD-9']), a, true, new Set(), {
          ticket: 'COD-9',
          deckLoaded: true
        })
      );
      expect(shownTicket()).toBe('COD-1');
      expect(notOnDeck()).toBe('COD-9 is not on the deck: on the pile');
    });

    // The deck rows can land before the queue view, whose cards are still empty then
    it('concludes nothing about a link before the queue view is read', () => {
      const onShow = vi.fn();
      mount(orderOf([], [], []), actions(), true, new Set(), {
        ticket: 'COD-9',
        loaded: false,
        deckLoaded: true,
        onShow
      });
      expect(notOnDeck()).toBeUndefined();
      expect(onShow).not.toHaveBeenCalled();
    });

    it('shows the card of a link that is on the deck before the deck rows are read', () => {
      mount(three(), actions(), true, new Set(), {
        ticket: 'COD-2',
        deckLoaded: false
      });
      expect(shownTicket()).toBe('COD-2');
      expect(notOnDeck()).toBeUndefined();
    });

    it('keeps the asked ticket in the hash until a move, then writes the card', () => {
      const onShow = vi.fn();
      mount(three(), actions(), true, new Set(), { ticket: 'COD-9', onShow });
      expect(onShow).not.toHaveBeenCalled();
      fireEvent.click(button('Next'));
      expect(onShow).toHaveBeenLastCalledWith('COD-2');
    });

    it.each(['Next', 'swipe', 'Ready'])(
      'clears the line on %s',
      async (move) => {
        mount(three(), actions(), true, new Set(), { ticket: 'COD-9' });
        expect(notOnDeck()).toBeDefined();
        if (move === 'swipe')
          drag(screen.getByTestId('deck-card'), [200, 100], [50, 100]);
        else fireEvent.click(button(move));
        await waitFor(() => expect(notOnDeck()).toBeUndefined());
      }
    );

    it('shows the line for a ticket just acted on, which the deck still lists', async () => {
      const a = actions();
      // The cursor is held here, so a link to another ticket is a new `ticket`
      const bare = (ticket: string | null) => (
        <NotReadyPage
          deck={three()}
          loaded
          deckLoaded
          ticket={ticket}
          onShow={vi.fn()}
          can
          now={NOW}
          readyStates={new Map()}
          sending={new Set()}
          notes={new Map()}
          actions={a}
          threads={[]}
          onPress={vi.fn()}
        />
      );
      const { rerender } = render(bare('COD-1'));
      fireEvent.click(button('Ready'));
      await waitFor(() => expect(shownTicket()).toBe('COD-2'));
      expect(notOnDeck()).toBeUndefined();
      rerender(bare('COD-2'));
      rerender(bare('COD-1'));
      expect(shownTicket()).toBe('COD-2');
      expect(position()).toBe('1 of 2');
      expect(notOnDeck()).toBe(
        'COD-1 is not on the deck: not waiting for a label'
      );
    });

    it('writes the card on show into the hash as it moves', async () => {
      const onShow = vi.fn();
      mount(three(), actions(), true, new Set(), { onShow });
      expect(onShow).toHaveBeenLastCalledWith('COD-1');
      fireEvent.click(button('Next'));
      expect(onShow).toHaveBeenLastCalledWith('COD-2');
      fireEvent.click(button('Previous'));
      expect(onShow).toHaveBeenLastCalledWith('COD-1');
      fireEvent.click(button('Next'));
      fireEvent.click(button('Ready'));
      await waitFor(() => expect(onShow).toHaveBeenLastCalledWith('COD-3'));
    });

    it('leaves the hash alone when it already names the card, as a re-visit does', () => {
      const onShow = vi.fn();
      mount(three(), actions(), true, new Set(), { ticket: 'COD-2', onShow });
      expect(shownTicket()).toBe('COD-2');
      expect(onShow).not.toHaveBeenCalled();
    });

    it('writes none once the last card is moved, so the hash goes back to the page', async () => {
      const onShow = vi.fn();
      mount(orderOf([card('COD-1')]), actions(), true, new Set(), { onShow });
      expect(onShow).toHaveBeenLastCalledWith('COD-1');
      fireEvent.click(button('Ready'));
      await waitFor(() => expect(onShow).toHaveBeenLastCalledWith(null));
      expect(screen.getByText('No ticket waits for a decision')).toBeTruthy();
    });

    it('writes none when a refresh empties the deck under the card on show', () => {
      const onShow = vi.fn();
      const a = actions();
      const { rerender } = render(
        page(orderOf([card('COD-1')]), a, true, new Set(), { onShow })
      );
      rerender(page(orderOf([]), a, true, new Set(), { onShow }));
      expect(onShow).toHaveBeenLastCalledWith(null);
    });

    it('keeps the place after a deep link when a refresh drops the card', () => {
      const a = actions();
      const { rerender } = render(
        page(
          orderOf([card('COD-1'), card('COD-2'), card('COD-3'), card('COD-4')]),
          a,
          true,
          new Set(),
          { ticket: 'COD-3' }
        )
      );
      expect(shownTicket()).toBe('COD-3');
      rerender(
        page(
          orderOf([card('COD-1'), card('COD-2'), card('COD-4'), card('COD-5')]),
          a,
          true,
          new Set(),
          { ticket: 'COD-3' }
        )
      );
      expect(shownTicket()).toBe('COD-4');
      expect(position()).toBe('3 of 4');
      expect(notOnDeck()).toBeUndefined();
    });

    it('keeps the same card when a refresh adds and reorders rows', () => {
      const a = actions();
      const { rerender } = render(page(three(), a));
      fireEvent.click(button('Next'));
      expect(shownTicket()).toBe('COD-2');
      rerender(
        page(
          orderOf([card('COD-7'), card('COD-3'), card('COD-1'), card('COD-2')]),
          a
        )
      );
      expect(shownTicket()).toBe('COD-2');
      expect(position()).toBe('4 of 4');
    });

    it('keeps the first card on show when a refresh puts a new one ahead of it', () => {
      const a = actions();
      const { rerender } = render(page(three(), a));
      rerender(
        page(
          orderOf([card('COD-7'), card('COD-1'), card('COD-2'), card('COD-3')]),
          a
        )
      );
      expect(shownTicket()).toBe('COD-1');
    });
  });

  it('presses ready, then shows the next card', async () => {
    const a = mount(orderOf([card('COD-1'), card('COD-3')]));
    fireEvent.click(button('Ready'));
    expect(a.ready).toHaveBeenCalledWith('COD-1');
    await waitFor(() =>
      expect(screen.getByTestId('deck-card').getAttribute('data-ticket')).toBe(
        'COD-3'
      )
    );
  });

  it('makes Dismiss the main move of a noise Sentry card, prefilled', () => {
    const a = mount(
      orderOf([
        card('COD-1', {
          sentry: true,
          verdict: 'noise',
          primary: 'dismiss',
          reason: 'Sentry verdict: noise'
        })
      ])
    );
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
    const a = mount(orderOf([card('COD-1')]));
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
    const a = mount(orderOf([card('COD-1')]));
    fireEvent.click(button('Later'));
    fireEvent.click(button('Until it changes'));
    expect(a.later).toHaveBeenCalledWith('COD-1', null, '2026-12-20T00:00:00Z');
  });

  it('opens the chat with a question or a rewrite request', () => {
    const a = mount(orderOf([card('COD-1')]));
    fireEvent.click(button('Ask'));
    fireEvent.click(button('Sharpen'));
    const [question, rewrite] = vi.mocked(a.ask).mock.calls;
    const item = expect.objectContaining({ id: 'COD-1', kind: 'Not ready' });
    expect(question[0]).toEqual(item);
    expect(question[1]).toBeUndefined();
    expect(rewrite[0]).toEqual(item);
    expect(rewrite[1]).toMatch(/propose a rewrite of the description$/);
  });

  it('lists the put-off tickets, each with a Clear', () => {
    const a = mount(
      orderOf(
        [],
        [
          {
            ticket: 'COD-4',
            title: 'Four',
            until: null,
            label: 'until it changes'
          }
        ]
      )
    );
    expect(screen.getByTestId('later-list').textContent).toContain(
      'until it changes'
    );
    fireEvent.click(button('Clear'));
    expect(a.clearLater).toHaveBeenCalledWith('COD-4');
  });

  it('sends nothing without the control token', () => {
    mount(orderOf([card('COD-1')]), actions(), false);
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
