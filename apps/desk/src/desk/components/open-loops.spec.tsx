// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOW } from '../view/fixtures';
import type { Loop } from '../view/loops';
import type { RowButton } from '../view/needs-buttons';

import { stubDom } from './dom-stubs';
import { OpenLoops } from './open-loops';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const loop = (
  over: Partial<Loop> & Pick<Loop, 'id' | 'kind' | 'group'>
): Loop => ({
  ticket: 'COD-1',
  since: null,
  title: null,
  why: 'because',
  detail: null,
  action: null,
  ...over
});

const LOOPS: Loop[] = [
  loop({
    id: 'apply-stopped:COD-1',
    kind: 'apply-stopped',
    group: 'broken',
    ticket: 'COD-1',
    since: ago(3 * 36e5),
    why: 'stopped at item 2'
  }),
  loop({
    id: 'command-refused:x',
    kind: 'command-refused',
    group: 'broken',
    ticket: null,
    why: 'refused'
  }),
  loop({
    id: 'review:COD-2',
    kind: 'review',
    group: 'waiting',
    ticket: 'COD-2',
    since: ago(20 * 6e4),
    why: 'review the PR'
  }),
  loop({
    id: 'plan:COD-3',
    kind: 'plan',
    group: 'waiting',
    ticket: 'COD-3',
    why: 'approve the plan'
  }),
  loop({
    id: 'after-merge:COD-4',
    kind: 'after-merge',
    group: 'watching',
    ticket: 'COD-4',
    since: ago(2 * 6e4),
    why: 'checks after the merge'
  })
];

const MERGE: RowButton = {
  label: 'Merge',
  press: { kind: 'merge', ticket: 'COD-2', host: 'h', pr: 7 },
  disabled: false
};

const mount = (loops: readonly Loop[] = LOOPS) => {
  const on = {
    onPress: vi.fn(),
    onTicket: vi.fn(),
    onSites: vi.fn(),
    onAll: vi.fn()
  };
  const buttonOf = (l: Loop) => (l.id === 'review:COD-2' ? MERGE : null);
  const utils = render(
    <OpenLoops loops={loops} buttonOf={buttonOf} now={NOW} {...on} />
  );
  return { ...utils, ...on };
};

const groups = (container: HTMLElement) =>
  [...container.querySelectorAll('section[data-group]')].map((s) =>
    s.getAttribute('data-group')
  );

describe('Open loops, the groups', () => {
  it('draws broken, waiting and watching in order with their headers', () => {
    const { container } = mount();
    expect(groups(container)).toEqual(['broken', 'waiting', 'watching']);
    const headers = [...container.querySelectorAll('h3')].map(
      (h) => h.textContent
    );
    expect(headers).toEqual([
      'Broken · stays open until you act',
      'Waiting on you',
      'Watching · closes itself, nothing to do'
    ]);
  });

  it('leaves an empty group out', () => {
    const { container } = mount(LOOPS.filter((l) => l.group !== 'waiting'));
    expect(groups(container)).toEqual(['broken', 'watching']);
  });

  it('says so quietly when nothing is open', () => {
    const { container } = mount([]);
    expect(groups(container)).toEqual([]);
    expect(screen.getByText('No open loops')).toBeTruthy();
  });

  it('counts every loop in the header', () => {
    mount();
    const card = screen.getByLabelText('Open loops');
    expect(within(card).getByRole('heading', { level: 2 }).textContent).toBe(
      'Open loops'
    );
    expect(card.textContent).toContain('5');
  });
});

describe('Open loops, the filter chips', () => {
  it('counts each group on its chip', () => {
    mount();
    expect(screen.getByRole('radio', { name: 'All' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Broken 2' })).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Waiting on you 2' })
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Watching 1' })).toBeTruthy();
  });

  it('shows one group, and every group again on All', () => {
    const { container } = mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Waiting on you 2' }));
    expect(groups(container)).toEqual(['waiting']);
    fireEvent.click(screen.getByRole('radio', { name: 'Waiting on you 2' }));
    expect(groups(container)).toEqual(['waiting']);
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    expect(groups(container)).toEqual(['broken', 'waiting', 'watching']);
  });
});

describe('Open loops, an emptied filter', () => {
  it('shows everything again when the chosen group has no loops left', () => {
    const { container, rerender } = render(
      <OpenLoops
        loops={LOOPS}
        buttonOf={() => null}
        now={NOW}
        onPress={vi.fn()}
        onTicket={vi.fn()}
        onSites={vi.fn()}
        onAll={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Waiting on you 2' }));
    expect(groups(container)).toEqual(['waiting']);
    rerender(
      <OpenLoops
        loops={LOOPS.filter((l) => l.group !== 'waiting')}
        buttonOf={() => null}
        now={NOW}
        onPress={vi.fn()}
        onTicket={vi.fn()}
        onSites={vi.fn()}
        onAll={vi.fn()}
      />
    );
    expect(groups(container)).toEqual(['broken', 'watching']);
    expect(
      screen.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')
    ).toBe('true');
  });
});

describe('Open loops, a row', () => {
  it('shows the kind, the ticket and why, and the age from since', () => {
    const { container } = mount();
    const row = container.querySelector('[data-loop="apply-stopped:COD-1"]');
    expect(row?.textContent).toContain('Apply stopped');
    expect(row?.textContent).toContain('COD-1 · stopped at item 2');
    expect(row?.querySelector('[data-age]')?.textContent).toBe('3 h');
    expect(
      container.querySelector('[data-loop="review:COD-2"] [data-age]')
        ?.textContent
    ).toBe('20 m');
  });

  it('shows no age without since', () => {
    const { container } = mount();
    expect(
      container.querySelector('[data-loop="plan:COD-3"] [data-age]')
    ).toBeNull();
  });

  it('opens the ticket pane on a click without a button', () => {
    const { onTicket, onSites } = mount();
    fireEvent.click(screen.getByRole('button', { name: /COD-3 · approve/ }));
    expect(onTicket).toHaveBeenCalledWith('COD-3');
    expect(onSites).not.toHaveBeenCalled();
  });

  it('opens Sites, Sites for a refused platform command', () => {
    const { onTicket, onSites } = mount();
    fireEvent.click(screen.getByRole('button', { name: /refused/ }));
    expect(onSites).toHaveBeenCalledWith('sites');
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('opens Sites, Deploys for a deploy without a ticket', () => {
    const { onTicket, onSites } = mount([
      loop({
        id: 'deploy:nuc:desk',
        kind: 'deploy-failed',
        group: 'broken',
        ticket: null,
        why: 'rolled back'
      })
    ]);
    fireEvent.click(screen.getByRole('button', { name: /rolled back/ }));
    expect(onSites).toHaveBeenCalledWith('deploys');
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('goes to the Loops tab for any other loop without a ticket', () => {
    const { onAll, onTicket, onSites } = mount([
      loop({
        id: 'gap:cleanup',
        kind: 'gap',
        group: 'broken',
        ticket: null,
        why: 'closed tickets to clean up'
      })
    ]);
    fireEvent.click(screen.getByRole('button', { name: /clean up/ }));
    expect(onAll).toHaveBeenCalled();
    expect(onSites).not.toHaveBeenCalled();
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('presses its button without opening the ticket', () => {
    const { onPress, onTicket } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    expect(onPress).toHaveBeenCalledWith(MERGE.press);
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('presses Retry apply on a stopped list and Resend or Dismiss on a refused command', () => {
    const RETRY: RowButton = {
      label: 'Retry apply',
      press: { kind: 'apply-retry', ticket: 'COD-1', host: 'nuc' },
      disabled: false
    };
    const RESEND: RowButton = {
      label: 'Resend',
      press: {
        kind: 'resend',
        id: 41,
        host: 'nuc',
        command: 'merge',
        args: { ticket: 'COD-1', pr: 7 }
      },
      disabled: false
    };
    const DISMISS: RowButton = {
      label: 'Dismiss',
      press: { kind: 'command-dismiss', id: 41, host: 'nuc' },
      disabled: false
    };
    const onPress = vi.fn();
    render(
      <OpenLoops
        loops={LOOPS}
        buttonOf={(l) =>
          l.kind === 'apply-stopped'
            ? RETRY
            : l.kind === 'command-refused'
              ? RESEND
              : null
        }
        secondaryOf={(l) => (l.kind === 'command-refused' ? DISMISS : null)}
        now={NOW}
        onPress={onPress}
        onTicket={vi.fn()}
        onSites={vi.fn()}
        onAll={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry apply' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onPress.mock.calls).toEqual([
      [RETRY.press],
      [RESEND.press],
      [DISMISS.press]
    ]);
  });

  it('gives a watching row no button even when one is offered', () => {
    const { container } = render(
      <OpenLoops
        loops={LOOPS}
        buttonOf={() => MERGE}
        now={NOW}
        onPress={vi.fn()}
        onTicket={vi.fn()}
        onSites={vi.fn()}
        onAll={vi.fn()}
      />
    );
    const watching = container.querySelector('section[data-group="watching"]');
    expect(
      within(watching as HTMLElement).queryAllByRole('button')
    ).toHaveLength(1);
    expect(watching?.querySelector('[data-press]')).toBeNull();
  });
});

describe('Open loops, the header link', () => {
  it('goes to the Loops tab', () => {
    const { onAll } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'All loops →' }));
    expect(onAll).toHaveBeenCalled();
  });
});
