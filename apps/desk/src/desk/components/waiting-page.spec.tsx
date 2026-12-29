// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatThreadRow } from '../../supabase';
import { GH_PR } from '../constants';
import { model } from '../model';
import { NOW, filled, runs, view } from '../view/fixtures';
import { sitesWidget } from '../view/overview';
import {
  type PhoneItem,
  phoneHome,
  phoneItems,
  phoneWaiting
} from '../view/phone';
import { waitRows } from '../view/waiting';

import { HomePage as Home } from './home-page';
import { WaitingPage as Page } from './waiting-page';

afterEach(cleanup);

const LOADING = { kind: 'loading' } as const;

const items = (
  over: Record<string, unknown> = {},
  controls = false
): PhoneItem[] => {
  const s = filled();
  if (controls)
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  s.data.runs = {
    ...runs(view()),
    watches: [
      {
        host: 'nuc',
        at: '2026-10-29T11:55:00Z',
        watch: {
          'COD-3': {
            pr: 7,
            state: 'open',
            unresolved: 0,
            threads: 0,
            conflicting: false,
            mergeable: 'MERGEABLE',
            ci: 'SUCCESS',
            copilot: 'reviewed',
            anyApprover: true,
            ...over
          }
        }
      }
    ]
  };
  const m = model(s, NOW);
  return phoneItems(m, waitRows(m, s.details, NOW), LOADING);
};

const prButton = (a: { kind: 'rerun' | 'merge'; ticket: string }) => ({
  label: a.kind === 'rerun' ? 'Rerun' : 'Merge',
  press: { kind: a.kind, ticket: a.ticket, host: 'nuc', pr: 7 } as const,
  disabled: false
});

const WaitingPage = (
  props: Omit<
    ComponentProps<typeof Page>,
    'prButton' | 'onPress' | 'onAsk' | 'threads'
  > &
    Partial<
      Pick<
        ComponentProps<typeof Page>,
        'prButton' | 'onPress' | 'onAsk' | 'threads'
      >
    >
) => (
  <Page
    prButton={prButton}
    onPress={vi.fn()}
    onAsk={vi.fn()}
    threads={[]}
    {...props}
  />
);

const thread = (id: string, title: string): ChatThreadRow => ({
  id,
  title,
  status: 'open',
  labels: [],
  created_at: '2026-10-29T08:00:00Z',
  updated_at: '2026-10-29T08:00:00Z',
  reopened_at: null
});

const HomePage = (
  props: Omit<ComponentProps<typeof Home>, 'prButton' | 'onPress'>
) => <Home prButton={prButton} onPress={vi.fn()} {...props} />;

describe('WaitingPage', () => {
  it('sends the press of a stuck PR as a Rerun button', () => {
    const onPress = vi.fn();
    render(
      <WaitingPage
        waiting={phoneWaiting(items({ ci: 'FAILURE', state: 'failing' }))}
        loaded
        onPage={vi.fn()}
        onPress={onPress}
      />
    );
    const stuck = screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.group === 'stuck');
    fireEvent.click(
      within(stuck as HTMLElement).getByRole('button', { name: 'Rerun' })
    );
    expect(onPress).toHaveBeenCalledWith({
      kind: 'rerun',
      ticket: 'COD-3',
      host: 'nuc',
      pr: 7
    });
    expect(
      within(stuck as HTMLElement).queryByText('Needs your Mac')
    ).toBeNull();
  });

  const stuck = (note?: string) => {
    render(
      <WaitingPage
        waiting={phoneWaiting(items({ ci: 'FAILURE', state: 'failing' }, true))}
        loaded
        onPage={vi.fn()}
        prButton={(a) => ({
          ...prButton(a),
          disabled: true,
          title: 'already rerunning',
          note
        })}
      />
    );
    return screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.group === 'stuck') as HTMLElement;
  };

  it('shows why a disabled Rerun is off as a muted note under it', () => {
    const card = stuck();
    const rerun = within(card).getByRole('button', { name: 'Rerun' });
    expect((rerun as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).getByRole('status').textContent).toBe(
      'already rerunning'
    );
  });

  it('shows the red refusal note instead of the muted one', () => {
    const card = stuck('refused');
    expect(within(card).queryByRole('status')).toBeNull();
    expect(card.querySelector('[data-note]')?.textContent).toBe('refused');
  });

  it('leaves a disabled Merge to the card why, which already says it', () => {
    render(
      <WaitingPage
        waiting={phoneWaiting(items({ anyApprover: false }, true))}
        loaded
        onPage={vi.fn()}
        prButton={(a) => ({
          ...prButton(a),
          disabled: true,
          title: 'checks pending'
        })}
      />
    );
    const card = screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.state === 'Ready to merge') as HTMLElement;
    expect(within(card).queryByRole('status')).toBeNull();
  });

  it('draws the groups of cards with Approve as a link and Ask opening the chat on the item', () => {
    const onPage = vi.fn();
    const onAsk = vi.fn();
    render(
      <WaitingPage
        waiting={phoneWaiting(items())}
        loaded
        onPage={onPage}
        onAsk={onAsk}
      />
    );
    const cards = screen.getAllByTestId('phone-item');
    const approve = cards.find((c) => c.dataset.state === 'Approve now');
    expect(approve).toBeTruthy();
    const link = within(approve as HTMLElement).getByRole('link', {
      name: /Approve in GitHub/
    });
    expect(link.getAttribute('href')).toBe(`${GH_PR}7`);
    fireEvent.click(within(approve as HTMLElement).getByText('Ask'));
    const asked = phoneWaiting(items())
      .groups.flatMap((g) => g.items)
      .find((i) => i.state === 'Approve now');
    expect(onAsk).toHaveBeenCalledWith({
      id: 'COD-3',
      title: asked?.title,
      kind: asked?.kind,
      why: asked?.why || null
    });
    expect(onPage).not.toHaveBeenCalled();
  });

  it('shows the chat icon on a card with a thread, and Ask resumes the open thread', () => {
    const onPress = vi.fn();
    const onAsk = vi.fn();
    render(
      <WaitingPage
        waiting={phoneWaiting(items())}
        loaded
        onPage={vi.fn()}
        onPress={onPress}
        onAsk={onAsk}
        threads={[thread('t1', 'Question about COD-3')]}
      />
    );
    const cards = screen.getAllByTestId('phone-item');
    const approve = cards.find((c) => c.dataset.ticket === 'COD-3');
    const other = cards.find((c) => c.dataset.ticket === 'COD-6');
    expect(approve?.querySelector('[data-card-chat="COD-3"]')).not.toBeNull();
    expect(other?.querySelector('[data-card-chat]')).toBeNull();
    fireEvent.click(within(approve as HTMLElement).getByText('Ask'));
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 't1' });
    expect(onAsk).not.toHaveBeenCalled();
    fireEvent.click(within(other as HTMLElement).getByText('Ask'));
    expect(onAsk).toHaveBeenCalledTimes(1);
  });

  it('shows the ticket id on every card, and the PR beside it when there is one', () => {
    render(
      <WaitingPage waiting={phoneWaiting(items())} loaded onPage={vi.fn()} />
    );
    const cards = screen.getAllByTestId('phone-item');
    for (const card of cards)
      expect(card.querySelector('[data-id]')?.textContent).toMatch(/^COD-\d+$/);
    const withPr = cards.find((c) => c.dataset.state === 'Approve now');
    expect(withPr?.querySelector('[data-id]')?.textContent).toBe('COD-3');
    expect(withPr?.querySelector('[data-pr]')?.textContent).toBe('#7');
    const withoutPr = cards.find((c) => c.dataset.state === 'Ready to label');
    expect(withoutPr?.querySelector('[data-id]')?.textContent).toBe('COD-6');
    expect(withoutPr?.querySelector('[data-pr]')).toBeNull();
  });

  it('says Needs your Mac in place of a button for a stuck item the phone cannot act on, with a folded fix', () => {
    const stuck = items({ ci: 'FAILURE', state: 'failing' }).map((i) =>
      i.group === 'stuck' ? { ...i, action: { kind: 'mac' } as const } : i
    );
    render(
      <WaitingPage waiting={phoneWaiting(stuck)} loaded onPage={vi.fn()} />
    );
    const card = screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.group === 'stuck');
    expect(card).toBeTruthy();
    expect(
      within(card as HTMLElement).getByText('Needs your Mac')
    ).toBeTruthy();
    expect(within(card as HTMLElement).getByText(/Fix:/)).toBeTruthy();
  });

  it('draws the Agent will handle line only with something in it', () => {
    const { rerender } = render(
      <WaitingPage waiting={phoneWaiting(items())} loaded onPage={vi.fn()} />
    );
    expect(screen.queryByTestId('agent-line')).toBeNull();
    const [first] = items();
    rerender(
      <WaitingPage
        waiting={phoneWaiting([{ ...first, selfResolving: true }])}
        loaded
        onPage={vi.fn()}
      />
    );
    expect(screen.getByTestId('agent-line').textContent).toContain(
      'Agent will handle 1'
    );
  });

  it('says nothing waits on an empty list', () => {
    render(<WaitingPage waiting={phoneWaiting([])} loaded onPage={vi.fn()} />);
    expect(screen.getByText('Nothing waits on you')).toBeTruthy();
  });

  /** COD-6, ready to label in the filled desk, with or without a control token */
  const labelCard = (controls: boolean, onReady = vi.fn()) => {
    const s = filled();
    if (controls)
      s.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
    const m = model(s, NOW);
    render(
      <WaitingPage
        waiting={phoneWaiting(
          phoneItems(m, waitRows(m, s.details, NOW), LOADING)
        )}
        loaded
        onPage={vi.fn()}
        onReady={onReady}
      />
    );
    const card = screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.state === 'Ready to label');
    if (!card) throw new Error('no ready to label card');
    return within(card);
  };

  it('sends Ready on a ready to label card with controls', () => {
    const onReady = vi.fn();
    const card = labelCard(true, onReady);
    fireEvent.click(card.getByRole('button', { name: 'Ready' }));
    expect(onReady).toHaveBeenCalledWith('COD-6');
  });

  it('links a ready to label card to Linear without controls', () => {
    const card = labelCard(false);
    expect(card.queryByRole('button', { name: 'Ready' })).toBeNull();
    expect(
      card.getByRole('link', { name: /Open in Linear/ }).getAttribute('href')
    ).toContain('COD-6');
  });
});

describe('HomePage', () => {
  const home = () => {
    const s = filled();
    const m = model(s, NOW);
    return phoneHome(m, s.details, items(), sitesWidget(LOADING, [], NOW));
  };

  it('has four tiles and opens the Waiting page from its tile', () => {
    const onPage = vi.fn();
    render(<HomePage home={home()} loaded onPage={onPage} />);
    expect(screen.getAllByTestId(/^tile-/)).toHaveLength(4);
    fireEvent.click(screen.getByTestId('tile-waiting'));
    expect(onPage).toHaveBeenLastCalledWith('waiting');
    fireEvent.click(screen.getByTestId('home-platform'));
    expect(onPage).toHaveBeenLastCalledWith('platform');
  });

  it('opens Platform from the App failing tile and In progress from its tile', () => {
    const onPage = vi.fn();
    render(<HomePage home={home()} loaded onPage={onPage} />);
    fireEvent.click(screen.getByTestId('tile-failing'));
    expect(onPage).toHaveBeenLastCalledWith('platform');
    fireEvent.click(screen.getByTestId('tile-progress'));
    expect(onPage).toHaveBeenLastCalledWith('progress');
  });

  it('opens Waiting on me at the item a row names, and not from its action', () => {
    const onWaitingItem = vi.fn();
    render(
      <HomePage
        home={home()}
        loaded
        onPage={vi.fn()}
        onWaitingItem={onWaitingItem}
      />
    );
    const row = screen
      .getAllByTestId('home-wait')
      .find((r) => r.dataset.ticket === 'COD-3') as HTMLElement;
    fireEvent.click(row.querySelector('[data-open]') as HTMLElement);
    expect(onWaitingItem).toHaveBeenCalledWith('COD-3');
    onWaitingItem.mockClear();
    fireEvent.click(
      within(row).getByRole('link', { name: /Approve in GitHub/ })
    );
    expect(onWaitingItem).not.toHaveBeenCalled();
  });

  it('shows the id, PR, what it waits on and its age on a row', () => {
    render(<HomePage home={home()} loaded onPage={vi.fn()} />);
    const row = screen
      .getAllByTestId('home-wait')
      .find((r) => r.dataset.ticket === 'COD-3') as HTMLElement;
    expect(row.querySelector('[data-id]')?.textContent).toBe('COD-3');
    expect(row.querySelector('[data-pr]')?.textContent).toBe('#7');
    expect(row.querySelector('[data-why]')?.textContent).toMatch(/\S/);
  });

  it('sends Ready from a ready to label row as the card does', () => {
    const s = filled();
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
    const m = model(s, NOW);
    const onReady = vi.fn();
    const onWaitingItem = vi.fn();
    render(
      <HomePage
        home={phoneHome(
          m,
          s.details,
          phoneItems(m, waitRows(m, s.details, NOW), LOADING),
          sitesWidget(LOADING, [], NOW)
        )}
        loaded
        onPage={vi.fn()}
        onReady={onReady}
        onWaitingItem={onWaitingItem}
      />
    );
    const row = screen
      .getAllByTestId('home-wait')
      .find((r) => r.dataset.ticket === 'COD-6') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Ready' }));
    expect(onReady).toHaveBeenCalledWith('COD-6');
    expect(onWaitingItem).not.toHaveBeenCalled();
  });

  it('shows no counts before the queue is read', () => {
    render(<HomePage home={home()} loaded={false} onPage={vi.fn()} />);
    expect(screen.getByTestId('tile-waiting').textContent).toContain('–');
  });
});
