// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Issue } from '../../linear';
import type { ChatThreadRow } from '../../supabase';
import { model } from '../model';
import {
  type DeskState,
  type DoneList,
  NO_TREE_FILTER,
  type TreeFilter
} from '../state';
import type { QueueTreeNode } from '../types';
import { NOW, runs, ticketDesk, view } from '../view/fixtures';
import type { Press } from '../view/needs-buttons';

import { stubDom } from './dom-stubs';
import { PhoneTickets } from './phone-tickets';

beforeEach(() => stubDom(true));
afterEach(cleanup);

const node = (
  ticket: string,
  over: Partial<QueueTreeNode> = {}
): QueueTreeNode => ({
  ticket,
  title: `Title of ${ticket}`,
  state: 'unstarted',
  label: null,
  pr: null,
  position: null,
  waiting: false,
  blockers: [],
  gaps: [],
  children: [],
  ...over
});

const issue = (id: string, completedAt: string | null): Issue =>
  ({ id, title: `Done ${id}`, completedAt }) as unknown as Issue;

const mount = ({
  state = ticketDesk(),
  filter = NO_TREE_FILTER,
  done = null,
  onFilter = vi.fn(),
  onSelect = vi.fn(),
  threads = [],
  onPress = vi.fn()
}: {
  state?: DeskState;
  filter?: TreeFilter;
  done?: DoneList | null;
  onFilter?: (filter: TreeFilter) => void;
  onSelect?: (ticket: string) => void;
  threads?: ChatThreadRow[];
  onPress?: (press: Press) => void;
} = {}): HTMLElement =>
  render(
    <PhoneTickets
      m={model(state, NOW)}
      details={state.details}
      filter={filter}
      onFilter={onFilter}
      onSelect={onSelect}
      done={done}
      doneError={undefined}
      onOlder={vi.fn()}
      onRetryDone={vi.fn()}
      threads={threads}
      onPress={onPress}
    />
  ).container;

const treeOf = (tree: QueueTreeNode[]): DeskState => {
  const s = ticketDesk();
  s.data.runs = runs(view({ tree }));
  return s;
};

const row = (c: HTMLElement, id: string): HTMLElement =>
  c.querySelector(`#tree-row-${id}`) as HTMLElement;

const ids = (c: HTMLElement): string[] =>
  [...c.querySelectorAll('[data-rows] [data-ticket]')].map(
    (r) => r.getAttribute('data-ticket') ?? ''
  );

describe('PhoneTickets', () => {
  it('draws one card of rows with the id, the state and the PR line, each a single button', () => {
    const c = mount();
    expect(c.querySelectorAll('[data-slot="card"]')).toHaveLength(1);
    expect(ids(c)).toEqual(['COD-10', 'COD-3', 'COD-11']);
    const r = row(c, 'COD-3');
    expect(r.tagName).toBe('BUTTON');
    expect(r.textContent).toContain('COD-3');
    expect(r.textContent).toContain('review');
    expect(r.textContent).not.toContain('in progress');
    expect(row(c, 'COD-11').textContent).toContain('not queued');
    expect(r.textContent).toContain('Title of COD-3');
    expect(r.querySelector('[data-line]')?.textContent).toBe(
      'PR 7 · checks finished · queue #1'
    );
    expect(row(c, 'COD-11').querySelector('[data-line]')?.textContent).toBe(
      'no PR'
    );
  });

  it('says how many parts of a parent are done, and hangs a sub-issue on a rail', () => {
    const c = mount();
    expect(row(c, 'COD-10').querySelector('[data-line]')?.textContent).toBe(
      '0 of 2 parts done · queue #1'
    );
    expect(row(c, 'COD-10').getAttribute('data-depth')).toBe('0');
    expect(row(c, 'COD-3').getAttribute('data-depth')).toBe('1');
    expect(
      row(c, 'COD-3').parentElement?.querySelector('span[aria-hidden]')
    ).not.toBeNull();
    expect(
      row(c, 'COD-10').parentElement?.querySelector(
        ':scope > span[aria-hidden]'
      )
    ).toBeNull();
  });

  it('opens the ticket of the row that is tapped', () => {
    const onSelect = vi.fn();
    const c = mount({ onSelect });
    fireEvent.click(row(c, 'COD-11'));
    expect(onSelect).toHaveBeenCalledWith('COD-11');
  });

  it('shows the chat icon beside a row with a thread, which opens it without opening the pane', () => {
    const onSelect = vi.fn();
    const onPress = vi.fn();
    const c = mount({
      onSelect,
      onPress,
      threads: [
        {
          id: 't1',
          title: 'Question about COD-3',
          status: 'open',
          labels: [],
          created_at: '2026-10-29T08:00:00Z',
          updated_at: '2026-10-29T08:00:00Z',
          reopened_at: null
        }
      ]
    });
    const icons = c.querySelectorAll('[data-card-chat]');
    expect(icons).toHaveLength(1);
    expect(row(c, 'COD-3').parentElement?.contains(icons[0])).toBe(true);
    fireEvent.click(icons[0]);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 't1' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('counts Open and Active on the switch, and marks the show in force', () => {
    const c = mount();
    const open = c.querySelector('[data-filter="open"]');
    const active = c.querySelector('[data-filter="active"]');
    expect(open?.textContent).toBe('Open3');
    expect(active?.textContent).toBe('Active2');
    expect(open?.getAttribute('data-state')).toBe('on');
    expect(active?.getAttribute('data-state')).toBe('off');
  });

  it('switches to Active and Done, and keeps the show when the active one is pressed again', () => {
    const onFilter = vi.fn();
    const c = mount({ onFilter });
    fireEvent.click(c.querySelector('[data-filter="active"]') as HTMLElement);
    expect(onFilter).toHaveBeenLastCalledWith({
      show: 'active',
      finished: false
    });
    fireEvent.click(c.querySelector('[data-filter="done"]') as HTMLElement);
    expect(onFilter).toHaveBeenLastCalledWith({
      show: 'done',
      finished: false
    });
    onFilter.mockClear();
    fireEvent.click(c.querySelector('[data-filter="open"]') as HTMLElement);
    expect(onFilter).not.toHaveBeenCalled();
  });

  it('presses Open on a show the phone has no button for: Open is written, and nothing is when it is already the show', () => {
    const onFilter = vi.fn();
    const c = mount({ onFilter, filter: { show: 'gaps', finished: true } });
    fireEvent.click(c.querySelector('[data-filter="open"]') as HTMLElement);
    expect(onFilter).toHaveBeenCalledWith({ show: 'open', finished: true });
    onFilter.mockClear();
    c.remove();
    const again = mount({ onFilter });
    fireEvent.click(again.querySelector('[data-filter="open"]') as HTMLElement);
    expect(onFilter).not.toHaveBeenCalled();
  });

  it('shows the worst thing on a ticket as a chip after its badge', () => {
    const c = mount({
      state: treeOf([
        node('COD-30', { blockers: ['COD-5'], label: 'agent:ready' }),
        node('COD-31')
      ])
    });
    const chip = [...row(c, 'COD-30').querySelectorAll('[data-slot="badge"]')];
    expect(chip.map((b) => b.textContent)).toEqual([
      'ready',
      'blocked by COD-5'
    ]);
    expect(
      row(c, 'COD-31').querySelectorAll('[data-slot="badge"]')
    ).toHaveLength(1);
  });

  it('lists only the active tickets under Active, and keeps a parent as context for its active part', () => {
    const c = mount({
      filter: { show: 'active', finished: false },
      state: treeOf([
        node('COD-30', {
          children: [node('COD-31', { state: 'started' }), node('COD-32')]
        }),
        node('COD-33')
      ])
    });
    expect(ids(c)).toEqual(['COD-30', 'COD-31']);
    expect(row(c, 'COD-31').getAttribute('data-depth')).toBe('1');
  });

  it('reads a show the phone has no button for as Open', () => {
    const c = mount({ filter: { show: 'gaps', finished: false } });
    expect(ids(c)).toEqual(['COD-10', 'COD-3', 'COD-11']);
    expect(
      c.querySelector('[data-filter="open"]')?.getAttribute('data-state')
    ).toBe('on');
  });

  it('draws the empty state, which shows the finished tickets or links to Linear', () => {
    const onFilter = vi.fn();
    const c = mount({ onFilter, state: treeOf([]) });
    expect(c.querySelector('[data-rows]')).toBeNull();
    expect(c.querySelector('[data-nothing]')?.textContent).toContain(
      'No open tickets'
    );
    fireEvent.click(c.querySelector('[data-show-finished]') as HTMLElement);
    expect(onFilter).toHaveBeenCalledWith({ show: 'done', finished: false });
    const link = [...c.querySelectorAll('a')].find(
      (a) => a.textContent === 'Open Linear'
    );
    expect(link?.getAttribute('href')).toBe('https://linear.app/codeware');
  });

  it('draws an empty Active, with a way back to Open', () => {
    const onFilter = vi.fn();
    const c = mount({
      onFilter,
      filter: { show: 'active', finished: false },
      state: treeOf([node('COD-30')])
    });
    expect(c.querySelector('[data-nothing]')?.textContent).toContain(
      'No active tickets'
    );
    fireEvent.click(c.querySelector('[data-show-open]') as HTMLElement);
    expect(onFilter).toHaveBeenCalledWith({ show: 'open', finished: false });
  });

  it('lists the finished tickets newest first under Done, each opening its ticket', () => {
    const onSelect = vi.fn();
    const c = mount({
      onSelect,
      filter: { show: 'done', finished: false },
      done: {
        windows: 1,
        loading: false,
        issues: [
          issue('COD-90', '2026-10-01T10:00:00Z'),
          issue('COD-92', '2026-10-03T10:00:00Z'),
          issue('COD-91', '2026-10-02T10:00:00Z')
        ]
      }
    });
    expect(
      [...c.querySelectorAll('[data-ticket]')].map((r) =>
        r.getAttribute('data-ticket')
      )
    ).toEqual(['COD-92', 'COD-91', 'COD-90']);
    expect(c.querySelector('[data-filter="done"]')?.textContent).toBe('Done3');
    fireEvent.click(row(c, 'COD-91'));
    expect(onSelect).toHaveBeenCalledWith('COD-91');
  });

  it('says it is reading while the Done list has not arrived', () => {
    const c = mount({ filter: { show: 'done', finished: false } });
    expect(c.querySelector('[data-loading]')?.textContent).toContain(
      'Loading finished tickets'
    );
  });
});
