// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhoneItem, PhoneWaiting } from '../view/phone';

import { HIGHLIGHT_MS } from './item-highlight';
import { WaitingPage as Page } from './waiting-page';

const WaitingPage = (
  props: Omit<
    ComponentProps<typeof Page>,
    'prButton' | 'onPress' | 'onAsk' | 'threads'
  >
) => (
  <Page
    prButton={vi.fn()}
    onPress={vi.fn()}
    onAsk={vi.fn()}
    threads={[]}
    {...props}
  />
);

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

const WAITING: PhoneWaiting = {
  groups: [
    { id: 'other', title: 'Other', items: [item('COD-1'), item('COD-2')] }
  ],
  count: 2,
  agent: []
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
  screen
    .getAllByTestId('phone-item')
    .filter((el) => el.dataset.lit === 'true')
    .map((el) => el.dataset.ticket);

describe('WaitingPage item highlight', () => {
  it('scrolls the asked card into view, lights it, then lets it fade', () => {
    render(
      <WaitingPage
        waiting={WAITING}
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

  it('waits for the queue to be read before it looks for the card', () => {
    const { rerender } = render(
      <WaitingPage
        waiting={WAITING}
        loaded={false}
        item={{ id: 'COD-1', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
    rerender(
      <WaitingPage
        waiting={WAITING}
        loaded
        item={{ id: 'COD-1', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(lit()).toEqual(['COD-1']);
  });

  it('lights nothing without an asked item, or for one with no card', () => {
    const { rerender } = render(
      <WaitingPage waiting={WAITING} loaded onPage={vi.fn()} />
    );
    expect(lit()).toEqual([]);
    rerender(
      <WaitingPage
        waiting={WAITING}
        loaded
        item={{ id: 'COD-9', seq: 1 }}
        onPage={vi.fn()}
      />
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(lit()).toEqual([]);
  });
});
