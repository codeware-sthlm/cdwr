// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Reel, ReelCard } from '../view/reel';

import { stubDom } from './dom-stubs';
import { SuggestionReel } from './suggestion-reel';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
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

const mount = (ticket: string | null = null, reel: Reel | null = REEL) => {
  const on = { onSelect: vi.fn(), onPress: vi.fn() };
  render(<SuggestionReel reel={reel} ticket={ticket} {...on} />);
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
    expect(screen.getByText('No suggestion')).toBeTruthy();
  });

  it('lists today and earlier, and stages the first to decide', () => {
    mount();
    expect(screen.getByRole('region', { name: 'Today' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Earlier' })).toBeTruthy();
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

  it('opens the ticket from No, a word and Yes until the desk decides itself', () => {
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
