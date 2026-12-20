// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Reel, ReelCard } from '../view/reel';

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
  area: 'desk',
  wild: false,
  why: 'Because',
  before: `https://x/${ticket}-before.png`,
  after: `https://x/${ticket}-after.png`,
  diff: null,
  day: '2026-10-29',
  state: { kind: 'deciding' },
  command: { phase: 'idle', note: '' },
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
  canCommand = false
) => {
  const on = { onSelect: vi.fn(), onPress: vi.fn() };
  render(
    <SuggestionReel
      reel={reel}
      ticket={ticket}
      now={NOW}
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

  it('swipes right for Yes and left for No, but not with a mouse', () => {
    // jsdom has no PointerEvent, and its Event drops clientX and pointerType
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerType: string;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerType = init.pointerType ?? '';
        }
      }
    );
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
});
