// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhoneHome, PhoneItem } from '../view/phone';

import { HomePage as Page } from './home-page';
import { HIGHLIGHT_MS } from './item-highlight';

const HomePage = (
  props: Omit<ComponentProps<typeof Page>, 'prButton' | 'onPress'>
) => <Page prButton={vi.fn()} onPress={vi.fn()} {...props} />;

const item = (id: string): PhoneItem => ({
  key: `${id}:review`,
  id,
  title: `Title of ${id}`,
  url: '',
  pr: null,
  group: 'other',
  state: 'Approve now',
  tone: 'warn',
  kind: 'Your review',
  why: '',
  age: 5,
  action: { kind: 'mac' },
  fix: null,
  command: null,
  selfResolving: false,
  details: null,
  prDetails: null
});

const HOME: PhoneHome = {
  tiles: [
    { id: 'waiting', label: 'Waiting', count: 2, tone: 'warn' },
    { id: 'not-ready', label: 'Not ready', count: 0, tone: 'plain' },
    { id: 'failing', label: 'Failing', count: 0, tone: 'plain' },
    { id: 'progress', label: 'In progress', count: 1, tone: 'plain' }
  ],
  rows: [item('COD-1'), item('COD-2')],
  more: 0,
  agent: [],
  progress: [
    {
      ticket: 'COD-3',
      title: 'Three',
      done: 1,
      steps: 3,
      next: 'Next',
      ci: null
    }
  ],
  platform: { tone: 'ok', text: 'All sites up', detail: null }
};

const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lit = () =>
  [...screen.getAllByTestId(/^home-(wait|progress)$/)]
    .filter((el) => el.dataset.lit === 'true')
    .map((el) => el.dataset.ticket);

describe('HomePage item highlight', () => {
  it('scrolls the asked ticket into view, lights it, then lets it fade', () => {
    render(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-2', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(lit()).toEqual(['COD-2']);
    act(() => {
      vi.advanceTimersByTime(HIGHLIGHT_MS + 1);
    });
    expect(lit()).toEqual([]);
  });

  it('finds a ticket under Ticket progress too', () => {
    render(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-3', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(lit()).toEqual(['COD-3']);
  });

  it('does nothing for a ticket with no row', () => {
    render(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-99', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(lit()).toEqual([]);
  });

  it('waits for the queue to be read', () => {
    const { rerender } = render(
      <HomePage
        home={HOME}
        loaded={false}
        item={{ id: 'COD-1', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(lit()).toEqual([]);
    rerender(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-1', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(lit()).toEqual(['COD-1']);
  });

  it('lights the same ticket again for a second ask', () => {
    const { rerender } = render(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-1', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    act(() => {
      vi.advanceTimersByTime(HIGHLIGHT_MS + 1);
    });
    expect(lit()).toEqual([]);
    rerender(
      <HomePage
        home={HOME}
        loaded
        item={{ id: 'COD-1', seq: 2 }}
        onPage={vi.fn()}
      />
    );
    expect(lit()).toEqual(['COD-1']);
  });

  it('highlights nothing without an ask', () => {
    render(<HomePage home={HOME} loaded onPage={vi.fn()} />);
    expect(lit()).toEqual([]);
  });
});
