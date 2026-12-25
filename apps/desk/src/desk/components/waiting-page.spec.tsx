// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { HomePage } from './home-page';
import { WaitingPage } from './waiting-page';

afterEach(cleanup);

const LOADING = { kind: 'loading' } as const;

const items = (over: Record<string, unknown> = {}): PhoneItem[] => {
  const s = filled();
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

describe('WaitingPage', () => {
  it('draws the groups of cards with Approve as a link and Ask opening the chat', () => {
    const onPage = vi.fn();
    render(
      <WaitingPage waiting={phoneWaiting(items())} loaded onPage={onPage} />
    );
    const cards = screen.getAllByTestId('phone-item');
    const approve = cards.find((c) => c.dataset.state === 'Approve now');
    expect(approve).toBeTruthy();
    const link = within(approve as HTMLElement).getByRole('link', {
      name: /Approve in GitHub/
    });
    expect(link.getAttribute('href')).toBe(`${GH_PR}7`);
    fireEvent.click(within(approve as HTMLElement).getByText('Ask'));
    expect(onPage).toHaveBeenCalledWith('chat');
  });

  it('says Needs your Mac in place of a button for a stuck item, with a folded fix', () => {
    render(
      <WaitingPage
        waiting={phoneWaiting(items({ ci: 'FAILURE', state: 'failing' }))}
        loaded
        onPage={vi.fn()}
      />
    );
    const stuck = screen
      .getAllByTestId('phone-item')
      .find((c) => c.dataset.group === 'stuck');
    expect(stuck).toBeTruthy();
    expect(
      within(stuck as HTMLElement).getByText('Needs your Mac')
    ).toBeTruthy();
    expect(within(stuck as HTMLElement).getByText(/Fix:/)).toBeTruthy();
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
});

describe('HomePage', () => {
  const home = () => {
    const s = filled();
    const m = model(s, NOW);
    return phoneHome(m, s.details, items(), sitesWidget(LOADING, [], NOW));
  };

  it('has four tiles and opens the Waiting page from its tile and its rows', () => {
    const onPage = vi.fn();
    render(<HomePage home={home()} loaded onPage={onPage} />);
    expect(screen.getAllByTestId(/^tile-/)).toHaveLength(4);
    fireEvent.click(screen.getByTestId('tile-waiting'));
    expect(onPage).toHaveBeenLastCalledWith('waiting');
    fireEvent.click(screen.getAllByTestId('home-wait')[0]);
    expect(onPage).toHaveBeenLastCalledWith('waiting');
    fireEvent.click(screen.getByTestId('home-platform'));
    expect(onPage).toHaveBeenLastCalledWith('sites');
  });

  it('shows no counts before the queue is read', () => {
    render(<HomePage home={home()} loaded={false} onPage={vi.fn()} />);
    expect(screen.getByTestId('tile-waiting').textContent).toContain('–');
  });
});
