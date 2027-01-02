// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Reel, ReelCard, ReelState } from '../view/reel';

import { stubDom } from './dom-stubs';
import { SuggestionReel } from './suggestion-reel';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const card = (ticket: string, over: Partial<ReelCard> = {}): ReelCard => ({
  ticket,
  title: `Title of ${ticket}`,
  url: `https://linear.app/codeware/issue/${ticket}`,
  kind: 'ui',
  lane: 'desk',
  area: null,
  wild: false,
  why: 'Because',
  before: `https://x/${ticket}-before.png`,
  after: `https://x/${ticket}-after.png`,
  diff: null,
  day: '2026-10-29',
  state: { kind: 'deciding' },
  command: { phase: 'idle', note: '' },
  thread: null,
  ...over
});

const REEL: Reel = {
  today: [
    card('COD-50'),
    card('COD-52', { kind: 'code', diff: '+added\n-removed', before: null })
  ],
  earlier: [
    card('COD-51', {
      day: '2026-10-20',
      state: { kind: 'no', word: 'later' }
    })
  ]
};

const NOW = new Date('2026-10-29T10:00:00');

const mount = (
  ticket: string | null = null,
  reel: Reel | null = REEL,
  canCommand = false,
  nextLine: string | null = null
) => {
  const on = { onSelect: vi.fn(), onPress: vi.fn() };
  render(
    <SuggestionReel
      reel={reel}
      cardsLoaded
      ticket={ticket}
      now={NOW}
      nextLine={nextLine}
      canCommand={canCommand}
      {...on}
    />
  );
  return on;
};

const open = (ticket: string) => ({
  kind: 'url',
  url: `https://linear.app/codeware/issue/${ticket}`
});

describe('SuggestionReel', () => {
  it('is loading before the ideas load, and says so when there is no card', () => {
    mount(null, null);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    cleanup();
    mount(null, { today: [], earlier: [] });
    expect(screen.getByText('Nothing on screen today')).toBeTruthy();
  });

  it('shows the next reel line above the strip and in the empty state', () => {
    const line = 'Next reel tomorrow after 06:00 · up to 2 new';
    mount(null, REEL, false, line);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText(line).className).toContain('text-muted-foreground');
    cleanup();
    mount(null, { today: [], earlier: [] }, false, line);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText('Nothing on screen today')).toBeTruthy();
    cleanup();
    mount(null, REEL);
    expect(screen.queryByText(/Next reel/)).toBeNull();
  });

  it('strips today’s cards and lists every screening', () => {
    mount();
    const strip = screen.getByRole('navigation', { name: "Today's reel" });
    expect(strip.querySelectorAll('[data-ticket]')).toHaveLength(2);
    expect(strip.querySelector('[data-ticket="COD-51"]')).toBeNull();
    const panel = screen.getByRole('complementary', { name: 'Screenings' });
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(3);
    expect(screen.getByText('3 ideas')).toBeTruthy();
  });

  it('filters the screenings and shows each one’s outcome', () => {
    mount();
    const panel = screen.getByRole('complementary', { name: 'Screenings' });
    expect(panel.textContent).toContain('code · open');
    fireEvent.click(screen.getByRole('radio', { name: 'No 1' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(1);
    expect(panel.textContent).toContain('ui · no · later');
  });

  it('filters the screenings by lane along with the status', () => {
    const reel: Reel = {
      today: [
        card('COD-50', { lane: 'admin' }),
        card('COD-52', { lane: 'desk', kind: 'code' }),
        card('COD-53', { lane: null, area: 'cms' })
      ],
      earlier: []
    };
    mount(null, reel);
    const panel = screen.getByRole('complementary', { name: 'Screenings' });
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(3);
    expect(
      screen
        .getByRole('radio', { name: 'All lanes' })
        .getAttribute('aria-checked')
    ).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'admin' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(1);
    expect(
      screen
        .getByRole('radio', { name: 'All lanes' })
        .getAttribute('aria-checked')
    ).toBe('false');
    expect(panel.querySelector('[data-ticket="COD-50"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'No 0' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    fireEvent.click(screen.getByRole('radio', { name: 'admin' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(3);
    fireEvent.click(screen.getByRole('radio', { name: 'desk' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('radio', { name: 'All lanes' }));
    expect(panel.querySelectorAll('[data-ticket]')).toHaveLength(3);
    expect(
      screen
        .getByRole('radio', { name: 'All lanes' })
        .getAttribute('aria-checked')
    ).toBe('true');
  });

  it('shows the lane of the card on the stage as a badge, else the old area', () => {
    mount('COD-50', {
      today: [
        card('COD-50', { lane: 'admin' }),
        card('COD-52', { lane: null, area: 'cms' })
      ],
      earlier: []
    });
    const stage = document.querySelector('[data-stage="COD-50"]');
    expect(stage?.textContent).toContain('admin');
    cleanup();
    mount('COD-52', {
      today: [
        card('COD-50', { lane: 'admin' }),
        card('COD-52', { lane: null, area: 'cms' })
      ],
      earlier: []
    });
    expect(
      document.querySelector('[data-stage="COD-52"]')?.textContent
    ).toContain('cms');
  });

  it('keeps the overview open or shut per viewer, and offers earlier cards while shut', () => {
    localStorage.clear();
    mount();
    expect(
      screen.queryByRole('button', { name: 'Earlier screenings' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse overview' }));
    expect(
      screen.queryByRole('complementary', { name: 'Screenings' })
    ).toBeNull();
    expect(localStorage.getItem('aq-cinema-overview')).toBe('closed');
    expect(
      screen.getByRole('button', { name: 'Earlier screenings' })
    ).toBeTruthy();
    cleanup();
    mount();
    expect(
      screen.queryByRole('complementary', { name: 'Screenings' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(
      screen.getByRole('complementary', { name: 'Screenings' })
    ).toBeTruthy();
    expect(localStorage.getItem('aq-cinema-overview')).toBe('open');
  });

  it('stages a card from the filmstrip', () => {
    const on = mount();
    const strip = screen.getByRole('navigation', { name: "Today's reel" });
    fireEvent.click(
      within(strip).getByRole('button', { name: /Title of COD-52/ })
    );
    expect(on.onSelect).toHaveBeenCalledWith('COD-52');
  });

  it('stages the first to decide', () => {
    mount();
    expect(
      screen.getByRole('heading', { name: 'Title of COD-50' })
    ).toBeTruthy();
    expect(screen.getByAltText('COD-50 before')).toBeTruthy();
    expect(screen.getByAltText('COD-50 after')).toBeTruthy();
  });

  it('puts a code card’s diff on the stage', () => {
    mount('COD-52');
    expect(screen.getByText('+added').classList).toContain('text-ok-text');
    expect(screen.queryByAltText('COD-52 after')).toBeNull();
  });

  it('moves to the previous and next card from the pips, disabled at the ends', () => {
    let on = mount('COD-52');
    let pips = screen.getByRole('navigation', { name: 'Card 2 of 3' });
    fireEvent.click(within(pips).getByRole('button', { name: 'Next card' }));
    expect(on.onSelect).toHaveBeenLastCalledWith('COD-51');
    fireEvent.click(
      within(pips).getByRole('button', { name: 'Previous card' })
    );
    expect(on.onSelect).toHaveBeenLastCalledWith('COD-50');
    cleanup();
    on = mount('COD-50');
    pips = screen.getByRole('navigation', { name: 'Card 1 of 3' });
    const prev = within(pips).getByRole('button', { name: 'Previous card' });
    expect(prev.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(prev);
    expect(on.onSelect).not.toHaveBeenCalled();
    cleanup();
    on = mount('COD-51');
    pips = screen.getByRole('navigation', { name: 'Card 3 of 3' });
    const next = within(pips).getByRole('button', { name: 'Next card' });
    expect(next.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(next);
    expect(on.onSelect).not.toHaveBeenCalled();
  });

  it('decides nothing from an arrow key on the pips, and keeps the dots out of the tab order', () => {
    const on = mount('COD-52');
    const pips = screen.getByRole('navigation', { name: 'Card 2 of 3' });
    const next = within(pips).getByRole('button', { name: 'Next card' });
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    fireEvent.keyDown(next, { key: 'ArrowLeft' });
    expect(on.onPress).not.toHaveBeenCalled();
    const dot = within(pips).getByRole('button', { name: 'Show COD-51' });
    expect(dot.tabIndex).toBe(-1);
  });

  it('stages a card from its pip and marks the current one', () => {
    const on = mount('COD-52');
    const pips = screen.getByRole('navigation', { name: 'Card 2 of 3' });
    const current = within(pips).getByRole('button', { name: 'Show COD-52' });
    expect(current.getAttribute('aria-current')).toBe('true');
    const other = within(pips).getByRole('button', { name: 'Show COD-51' });
    expect(other.hasAttribute('aria-current')).toBe(false);
    fireEvent.click(other);
    expect(on.onSelect).toHaveBeenCalledWith('COD-51');
  });

  it('selects a card from the list', () => {
    const on = mount();
    fireEvent.click(screen.getByRole('button', { name: /Title of COD-51/ }));
    expect(on.onSelect).toHaveBeenCalledWith('COD-51');
  });

  it('opens the ticket from No, a word and Yes without commands', () => {
    const on = mount();
    fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'wrong direction' }));
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Yes, build it' })[0]
    );
    expect(on.onPress.mock.calls).toEqual([
      [open('COD-50')],
      [open('COD-50')],
      [open('COD-50')]
    ]);
  });

  it('sends Yes and a No word as desk commands with commands, and opens Linear for a bare No', () => {
    const on = mount(null, REEL, true);
    fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'wrong direction' }));
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Yes, build it' })[0]
    );
    expect(on.onPress.mock.calls).toEqual([
      [open('COD-50')],
      [{ kind: 'idea-decline', ticket: 'COD-50', word: 'wrong direction' }],
      [{ kind: 'idea-accept', ticket: 'COD-50' }]
    ]);
  });

  it('asks about the card in a new chat thread from both layouts, in Comment’s place', () => {
    const on = mount();
    expect(screen.queryByRole('button', { name: 'Comment' })).toBeNull();
    const asks = screen.getAllByRole('button', { name: 'Ask' });
    // Beside Yes at 1280 and up, under No and Yes below
    expect(asks).toHaveLength(2);
    for (const b of asks) fireEvent.click(b);
    const ask = {
      kind: 'ask',
      text: 'Question about COD-50 "Title of COD-50": '
    };
    expect(on.onPress.mock.calls).toEqual([[ask], [ask]]);
  });

  it('keeps Ask while a Yes or No is on its way', () => {
    mount(
      'COD-50',
      {
        today: [card('COD-50', { command: { phase: 'pending', note: '' } })],
        earlier: []
      },
      true
    );
    const asks = screen.getAllByRole('button', { name: 'Ask' });
    expect(asks.every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('links a card with a thread to it, decided or not, and shows no line without one', () => {
    const thread = {
      id: 't-1',
      title: 'Question about COD-50 "Title of COD-50": why?',
      at: '2026-10-29T09:20:00'
    };
    const on = mount('COD-50', {
      today: [card('COD-50', { thread })],
      earlier: [card('COD-51', { state: { kind: 'yes', label: 'ready' } })]
    });
    const line = document.querySelector('[data-reel-thread="t-1"]');
    expect(line?.textContent).toContain(thread.title);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    expect(on.onPress).toHaveBeenCalledWith({
      kind: 'chat-thread',
      thread: 't-1'
    });
    cleanup();
    mount('COD-51', {
      today: [],
      earlier: [
        card('COD-51', {
          state: { kind: 'yes', label: 'ready' },
          thread: { ...thread, id: 't-2' }
        })
      ]
    });
    expect(document.querySelector('[data-reel-thread="t-2"]')).toBeTruthy();
    cleanup();
    mount('COD-50');
    expect(document.querySelector('[data-reel-thread]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open thread' })).toBeNull();
  });

  it('disables Yes and No while the command is sending, pending or applied, keys and swipes included', () => {
    const phases = [
      ['sending', 'sending…'],
      ['pending', 'pending…'],
      ['applied', 'applied']
    ] as const;
    for (const [phase, text] of phases) {
      const on = mount(
        'COD-50',
        {
          today: [card('COD-50', { command: { phase, note: '' } })],
          earlier: []
        },
        true
      );
      const buttons = screen.getAllByRole('button', { name: text });
      // Yes and No, in both layouts
      expect(buttons).toHaveLength(4);
      expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(
        true
      );
      expect(
        (
          screen.getByRole('button', {
            name: 'later'
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
      fireEvent.keyDown(document.body, { key: 'ArrowRight' });
      fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
      expect(on.onPress).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('shows a refusal note beside the buttons and keeps them enabled', () => {
    mount(
      'COD-50',
      {
        today: [
          card('COD-50', { command: { phase: 'idle', note: 'not an idea' } })
        ],
        earlier: []
      },
      true
    );
    expect(screen.getAllByText('not an idea').length).toBeGreaterThan(0);
    expect(
      (
        screen.getAllByRole('button', {
          name: 'Yes, build it'
        })[0] as HTMLButtonElement
      ).disabled
    ).toBe(false);
  });

  it('shows a decided card’s word instead of the buttons', () => {
    mount('COD-51');
    expect(screen.getAllByText('no · later').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Yes, build it' })).toBeNull();
  });

  it('moves with j and k, and decides with the arrows', () => {
    const on = mount();
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(on.onSelect).toHaveBeenLastCalledWith('COD-52');
    fireEvent.keyDown(document.body, { key: 'k' });
    // Nothing before the first card
    expect(on.onSelect).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(on.onPress).toHaveBeenCalledTimes(2);
  });

  it('leaves the arrows to a control outside the stage', () => {
    const on = mount();
    const strip = screen.getByRole('navigation', { name: "Today's reel" });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Overview' }), {
      key: 'ArrowRight'
    });
    fireEvent.keyDown(within(strip).getAllByRole('button')[0], {
      key: 'ArrowRight'
    });
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Collapse overview' }),
      { key: 'ArrowLeft' }
    );
    expect(on.onPress).not.toHaveBeenCalled();
    // From the stage's own button, as from the page, they decide
    fireEvent.keyDown(
      screen.getAllByRole('button', { name: 'Yes, build it' })[0],
      { key: 'ArrowRight' }
    );
    expect(on.onPress).toHaveBeenCalledTimes(1);
  });

  it('opens the day of a card that reaches the stage', () => {
    const reel: Reel = {
      today: [card('COD-50')],
      earlier: [
        card('COD-51', { day: '2026-10-28' }),
        card('COD-52', { day: '2026-10-20' })
      ]
    };
    const props = {
      reel,
      cardsLoaded: true,
      now: NOW,
      canCommand: false,
      onSelect: vi.fn(),
      onPress: vi.fn()
    };
    const { rerender } = render(<SuggestionReel {...props} ticket="COD-50" />);
    const panel = screen.getByRole('complementary', { name: 'Screenings' });
    expect(panel.querySelector('[data-ticket="COD-52"]')).toBeNull();
    rerender(<SuggestionReel {...props} ticket="COD-52" />);
    expect(
      panel
        .querySelector('[data-ticket="COD-52"]')
        ?.getAttribute('aria-current')
    ).toBe('true');
  });

  describe('new cards', () => {
    const props = {
      cardsLoaded: true,
      now: NOW,
      nextLine: null,
      canCommand: false,
      onSelect: vi.fn(),
      onPress: vi.fn()
    };
    const arrived: Reel = {
      ...REEL,
      today: [card('COD-60'), card('COD-61'), ...REEL.today]
    };

    it('counts the cards that arrive after mounting in a pill from 1280 up, and keeps the stage', () => {
      const { rerender } = render(
        <SuggestionReel {...props} reel={REEL} ticket={null} />
      );
      expect(screen.queryByRole('button', { name: '2 new' })).toBeNull();
      rerender(<SuggestionReel {...props} reel={arrived} ticket={null} />);
      const pill = screen.getByRole('button', { name: '2 new' });
      expect(pill.parentElement?.classList).toContain('max-xl:hidden');
      expect(
        document.querySelector('[data-stage]')?.getAttribute('data-stage')
      ).toBe('COD-50');
    });

    it('selects the first new card on click, which drops it from the count', () => {
      const onSelect = vi.fn();
      const { rerender } = render(
        <SuggestionReel
          {...props}
          onSelect={onSelect}
          reel={REEL}
          ticket={null}
        />
      );
      rerender(
        <SuggestionReel
          {...props}
          onSelect={onSelect}
          reel={arrived}
          ticket={null}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: '2 new' }));
      expect(onSelect).toHaveBeenCalledWith('COD-60');
      // The hash follows the click
      rerender(
        <SuggestionReel
          {...props}
          onSelect={onSelect}
          reel={arrived}
          ticket="COD-60"
        />
      );
      expect(screen.getByRole('button', { name: '1 new' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '1 new' }));
      expect(onSelect).toHaveBeenLastCalledWith('COD-61');
      rerender(
        <SuggestionReel
          {...props}
          onSelect={onSelect}
          reel={arrived}
          ticket="COD-61"
        />
      );
      expect(screen.queryByRole('button', { name: /new$/ })).toBeNull();
    });

    it('moves on to the next seen card when the staged one is decided, new cards or not', () => {
      const { rerender } = render(
        <SuggestionReel {...props} reel={REEL} ticket={null} />
      );
      rerender(<SuggestionReel {...props} reel={arrived} ticket={null} />);
      const yes: ReelState = { kind: 'yes', label: 'ready' };
      const decided: Reel = {
        ...arrived,
        today: arrived.today.map((c) =>
          c.ticket === 'COD-50' ? { ...c, state: yes } : c
        )
      };
      rerender(<SuggestionReel {...props} reel={decided} ticket={null} />);
      expect(
        document.querySelector('[data-stage]')?.getAttribute('data-stage')
      ).toBe('COD-52');
      expect(screen.getByRole('button', { name: '2 new' })).toBeTruthy();
    });

    it('leaves a new card that was decided out of the count', () => {
      const { rerender } = render(
        <SuggestionReel {...props} reel={REEL} ticket={null} />
      );
      rerender(<SuggestionReel {...props} reel={arrived} ticket={null} />);
      const no: ReelState = { kind: 'no', word: null };
      const decided: Reel = {
        ...arrived,
        today: arrived.today.map((c) =>
          c.ticket === 'COD-61' ? { ...c, state: no } : c
        )
      };
      rerender(<SuggestionReel {...props} reel={decided} ticket={null} />);
      expect(screen.getByRole('button', { name: '1 new' })).toBeTruthy();
    });

    it('takes no card as new from a reel built before the card rows loaded', () => {
      const textOnly: Reel = { today: [card('COD-50')], earlier: [] };
      const { rerender } = render(
        <SuggestionReel
          {...props}
          cardsLoaded={false}
          reel={textOnly}
          ticket={null}
        />
      );
      rerender(<SuggestionReel {...props} reel={REEL} ticket={null} />);
      expect(screen.queryByRole('button', { name: /new$/ })).toBeNull();
    });
  });

  it('shows the newest day with cards in the strip when today has none', () => {
    mount(null, {
      today: [],
      earlier: [
        card('COD-51', { day: '2026-10-28' }),
        card('COD-52', { day: '2026-10-20' })
      ]
    });
    const strip = screen.getByRole('navigation', { name: /Yesterday .* reel/ });
    expect(strip.querySelectorAll('[data-ticket]')).toHaveLength(1);
    expect(strip.querySelector('[data-ticket="COD-51"]')).not.toBeNull();
  });

  it('turns before and after with space and the toggle', () => {
    mount();
    const hidden = () =>
      screen
        .getByAltText('COD-50 after')
        .closest('figure')
        ?.classList.contains('max-xl:hidden');
    expect(hidden()).toBe(false);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(hidden()).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'After' }));
    expect(hidden()).toBe(false);
  });

  it('leaves a key in a field alone', () => {
    const on = mount();
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'j' });
    expect(on.onSelect).not.toHaveBeenCalled();
    input.remove();
  });

  describe('viewer', () => {
    const enlarge = (name: string) =>
      fireEvent.click(screen.getByRole('button', { name }));
    const dialog = () => screen.getByRole('dialog');

    it('opens from either side, with a title and no button for a failed shot', () => {
      mount();
      expect(screen.queryByRole('dialog')).toBeNull();
      enlarge('Enlarge COD-50 before');
      expect(within(dialog()).getByText('Before · COD-50')).toBeTruthy();
      expect(
        within(dialog()).getByAltText('COD-50 before').classList
      ).toContain('max-w-none');
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      enlarge('Enlarge COD-50 after');
      expect(within(dialog()).getByText('After · COD-50')).toBeTruthy();
      expect(within(dialog()).getByAltText('COD-50 after')).toBeTruthy();
    });

    it('has no button for a shot whose render failed', () => {
      mount('COD-50', {
        today: [card('COD-50', { before: null })],
        earlier: []
      });
      expect(
        screen.queryByRole('button', { name: 'Enlarge COD-50 before' })
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Enlarge COD-50 after' })
      ).toBeTruthy();
    });

    it('switches side with the toggle and with space', () => {
      mount();
      enlarge('Enlarge COD-50 after');
      fireEvent.click(within(dialog()).getByRole('radio', { name: 'Before' }));
      expect(within(dialog()).getByText('Before · COD-50')).toBeTruthy();
      // Focus sits on the shot after opening
      expect(document.activeElement).toBe(
        within(dialog()).getByRole('region', { name: 'Shot' })
      );
      fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' });
      expect(within(dialog()).getByText('After · COD-50')).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' });
      expect(within(dialog()).getByText('Before · COD-50')).toBeTruthy();
    });

    it('turns the side with space on a toggle item, and leaves the close button its own', () => {
      mount();
      enlarge('Enlarge COD-50 after');
      const item = within(dialog()).getByRole('radio', { name: 'After' });
      expect(fireEvent.keyDown(item, { key: ' ' })).toBe(false);
      expect(within(dialog()).getByText('Before · COD-50')).toBeTruthy();
      const close = within(dialog()).getByRole('button', { name: 'Close' });
      expect(fireEvent.keyDown(close, { key: ' ' })).toBe(true);
      expect(within(dialog()).getByText('Before · COD-50')).toBeTruthy();
    });

    it('never switches to a side whose render failed', () => {
      mount('COD-50', {
        today: [card('COD-50', { before: null })],
        earlier: []
      });
      enlarge('Enlarge COD-50 after');
      const before = within(dialog()).getByRole('radio', { name: 'Before' });
      expect((before as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(before);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' });
      expect(within(dialog()).getByText('After · COD-50')).toBeTruthy();
      expect(within(dialog()).getByAltText('COD-50 after')).toBeTruthy();
    });

    it('closes with Escape and the close button, and focus returns to the shot', async () => {
      mount();
      const shot = screen.getByRole('button', { name: 'Enlarge COD-50 after' });
      shot.focus();
      fireEvent.click(shot);
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(shot));
      fireEvent.click(shot);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(shot));
    });

    it('takes the reel’s keys while open', () => {
      const on = mount();
      enlarge('Enlarge COD-50 after');
      for (const key of ['ArrowLeft', 'ArrowRight', 'j', 'k'])
        fireEvent.keyDown(dialog(), { key });
      fireEvent.keyDown(document.body, { key: 'ArrowRight' });
      fireEvent.keyDown(document.body, { key: 'j' });
      expect(on.onPress).not.toHaveBeenCalled();
      expect(on.onSelect).not.toHaveBeenCalled();
    });

    it('closes when the card on the stage changes, and stays shut on return', () => {
      const props = {
        reel: REEL,
        cardsLoaded: true,
        now: NOW,
        canCommand: false,
        onSelect: vi.fn(),
        onPress: vi.fn()
      };
      const { rerender } = render(
        <SuggestionReel {...props} ticket="COD-50" />
      );
      enlarge('Enlarge COD-50 after');
      rerender(<SuggestionReel {...props} ticket="COD-52" />);
      expect(screen.queryByRole('dialog')).toBeNull();
      rerender(<SuggestionReel {...props} ticket="COD-50" />);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('swipes', () => {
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

    it('sends no press for a swipe inside the viewer, nor for the tap that opens it', () => {
      const on = mount();
      const shot = screen.getByRole('button', { name: 'Enlarge COD-50 after' });
      fireEvent.pointerDown(shot, { clientX: 100, pointerType: 'touch' });
      fireEvent.pointerUp(shot, { clientX: 100, pointerType: 'touch' });
      fireEvent.click(shot);
      const img = within(screen.getByRole('dialog')).getByAltText(
        'COD-50 after'
      );
      fireEvent.pointerDown(img, { clientX: 10, pointerType: 'touch' });
      fireEvent.pointerUp(img, { clientX: 300, pointerType: 'touch' });
      fireEvent.pointerDown(img, { clientX: 300, pointerType: 'touch' });
      fireEvent.pointerUp(img, { clientX: 10, pointerType: 'touch' });
      expect(on.onPress).not.toHaveBeenCalled();
    });

    it('swipes right for Yes and left for No, but not with a mouse', () => {
      const on = mount();
      const stage = document.querySelector('[data-stage]') as HTMLElement;
      const swipe = (from: number, to: number, pointerType = 'touch') => {
        fireEvent.pointerDown(stage, { clientX: from, pointerType });
        fireEvent.pointerUp(stage, { clientX: to, pointerType });
      };
      swipe(10, 200);
      swipe(200, 10);
      swipe(10, 200, 'mouse');
      swipe(10, 30);
      expect(on.onPress).toHaveBeenCalledTimes(2);
    });

    it('takes no press on the pips for a swipe, but still one that starts on the shot', () => {
      const on = mount();
      const stage = document.querySelector('[data-stage]') as HTMLElement;
      const next = screen.getByRole('button', { name: 'Next card' });
      fireEvent.pointerDown(next, { clientX: 10, pointerType: 'touch' });
      fireEvent.pointerUp(stage, { clientX: 200, pointerType: 'touch' });
      expect(on.onPress).not.toHaveBeenCalled();
      const shot = screen.getByAltText('COD-50 after');
      fireEvent.pointerDown(shot, { clientX: 10, pointerType: 'touch' });
      fireEvent.pointerUp(shot, { clientX: 200, pointerType: 'touch' });
      expect(on.onPress).toHaveBeenCalledTimes(1);
    });
  });
});
