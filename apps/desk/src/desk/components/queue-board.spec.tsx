// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, filled, issue, runs, view } from '../view/fixtures';

import { stubDom } from './dom-stubs';
import { notReadyProps } from './not-ready-fixtures';
import { QueuePage } from './queue-page';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const desk = (ticket: string | null = null) => {
  const s = filled();
  s.ui.queueTab = 'board';
  s.ui.queueTicket = ticket;
  return s;
};

const mount = (s: DeskState) => {
  const on = {
    onTab: vi.fn(),
    onSelect: vi.fn(),
    onPrs: vi.fn(),
    onPress: vi.fn(),
    onCopy: vi.fn(),
    onSnoozedOpen: vi.fn(),
    onNeedsMode: vi.fn()
  };
  const utils = render(
    <QueuePage
      m={model(s, NOW)}
      state={s}
      now={NOW}
      {...on}
      waits={[]}
      pane={null}
      notReady={notReadyProps()}
      onClose={vi.fn()}
    />
  );
  return { ...utils, ...on };
};

const column = (name: string) =>
  screen.getByRole('region', { name }) as HTMLElement;

const cards = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-ticket]')].map((c) =>
    c.getAttribute('data-ticket')
  );

describe('QueueBoard', () => {
  it('draws a column per Agent state with the tickets in it, and the count on the tab', () => {
    mount(desk());
    expect(cards(column('Ready'))).toEqual(['COD-1']);
    expect(cards(column('Planning'))).toEqual([]);
    expect(cards(column('In review'))).toEqual(['COD-2', 'COD-3']);
    expect(cards(column('Waits on Håkan'))).toEqual(['COD-4']);
    expect(screen.getByRole('tab', { name: /Board/ }).textContent).toContain(
      '4'
    );
  });

  it('says so in a column with no card', () => {
    mount(desk());
    expect(screen.getByText('Nothing planned')).not.toBeNull();
    expect(screen.getByText('Nothing in work')).not.toBeNull();
  });

  it('shows the ticket, title, status and age on a card', () => {
    mount(desk());
    const card = column('Ready').querySelector('[data-ticket="COD-1"]');
    expect(card?.textContent).toContain('COD-1');
    expect(card?.textContent).toContain('Title of COD-1');
    expect(card?.textContent).toContain('Todo');
    expect(card?.textContent).toContain('28 d');
  });

  it('gives a card the id that focus returns to when the pane closes', () => {
    mount(desk());
    expect(column('Ready').querySelector('[data-ticket="COD-1"]')?.id).toBe(
      'queue-row-COD-1'
    );
  });

  it('announces a card as a named group, since it may hold the chat icon', () => {
    mount(desk());
    const card = column('Ready').querySelector('[data-ticket="COD-1"]');
    expect(card?.getAttribute('role')).toBe('group');
    expect(card?.getAttribute('aria-label')).toBe('COD-1');
  });

  it('ignores a key pressed inside a card', () => {
    const { onSelect } = mount(desk());
    const card = column('Ready').querySelector('[data-ticket="COD-1"]')!;
    const inner = document.createElement('button');
    card.appendChild(inner);
    fireEvent.keyDown(inner, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('is a tab stop of its own only when no card is', () => {
    const { container, unmount } = mount(desk());
    expect(
      container.querySelector('[data-board]')?.hasAttribute('tabindex')
    ).toBe(false);
    unmount();
    const s = desk();
    s.data.buckets = new Map([['unstarted', []]]);
    mount(s);
    expect(
      document.querySelector('[data-board]')?.getAttribute('tabindex')
    ).toBe('0');
  });

  it('selects a card on a click and on Enter, and marks the selected one', () => {
    const { container, onSelect } = mount(desk('COD-2'));
    fireEvent.click(column('Ready').querySelector('[data-ticket="COD-1"]')!);
    expect(onSelect).toHaveBeenLastCalledWith('COD-1');
    fireEvent.keyDown(
      column('In review').querySelector('[data-ticket="COD-3"]')!,
      { key: 'Enter' }
    );
    expect(onSelect).toHaveBeenLastCalledWith('COD-3');
    expect(
      container
        .querySelector('[data-ticket="COD-2"]')
        ?.getAttribute('data-state')
    ).toBe('selected');
    expect(
      container
        .querySelector('[data-ticket="COD-1"]')
        ?.hasAttribute('data-state')
    ).toBe(false);
  });

  it('shows a parked ticket in Implementing with its wait', () => {
    const s = desk();
    s.data.buckets.set('unstarted', [
      issue('COD-7', { labels: ['agent:working'] })
    ]);
    s.data.runs = runs(
      view({ parked: [{ ticket: 'COD-7', wait: 'ci', pr: 5 }] })
    );
    mount(s);
    const card = column('Implementing').querySelector('[data-ticket="COD-7"]');
    expect(card?.textContent).toContain('waits on CI');
    expect(card?.textContent).toContain('#5');
  });

  it('keeps the strip inside the page and scrolls it sideways', () => {
    const { container } = mount(desk());
    const board = container.querySelector('[data-board]');
    expect(board?.className).toContain('overflow-x-auto');
    expect(board?.className).toContain('min-w-0');
    expect(board?.className).toContain('snap-x');
    expect(column('Ready').className).toContain('basis-5/6');
  });

  it('waits for the ticket lists before it says anything', () => {
    const s = desk();
    s.data.buckets = new Map();
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
  });
});
