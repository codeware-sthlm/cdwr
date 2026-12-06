// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, ticketDesk, waitsOf } from '../view/fixtures';

import { stubDom } from './dom-stubs';
import { TicketPane } from './ticket-pane';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The ticket desk with COD-3 a plan of three steps, the agent's last word, and the controls on */
const desk = (): DeskState => {
  const s = ticketDesk();
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  // Its threads resolved, so the PR can merge
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: (s.data.runs.watches ?? []).map((w) => ({
        ...w,
        watch: Object.fromEntries(
          Object.entries(w.watch).map(([id, e]) => [
            id,
            { ...e, unresolved: 0, threads: 0 }
          ])
        )
      }))
    };
  const d = s.details.get('COD-3');
  if (d)
    s.details.set('COD-3', {
      ...d,
      stepList: [
        { text: 'Parse the rows', mark: 'done' },
        { text: 'Draw the pane', mark: 'now' },
        { text: 'Hand-off: redeploy', mark: 'next' }
      ]
    });
  s.agentNotes.set('COD-3', {
    body: '**Agent: PR ready**\nSteps 1–3 landed.',
    at: '2026-10-29T11:48:00'
  });
  return s;
};

const mount = (s: DeskState = desk(), ticket = 'COD-3') => {
  const on = {
    onClose: vi.fn(),
    onPress: vi.fn(),
    onNote: vi.fn(),
    onActivity: vi.fn(),
    onDetails: vi.fn()
  };
  const utils = render(
    <TicketPane
      m={model(s, NOW)}
      state={s}
      now={NOW}
      ticket={ticket}
      waits={waitsOf(s)}
      {...on}
    />
  );
  return { ...utils, ...on };
};

describe('TicketPane', () => {
  it('names the ticket with its status and PR, and its title', () => {
    mount();
    const pane = screen.getByRole('complementary', { name: 'Ticket COD-3' });
    expect(pane.textContent).toContain('COD-3');
    expect(pane.textContent).toContain('Todo');
    expect(pane.textContent).toContain('#7');
    expect(
      screen.getByRole('heading', { name: 'Title of COD-3' })
    ).not.toBeNull();
  });

  it('says where it stands', () => {
    mount();
    const card = screen
      .getByText('Where it stands')
      .closest('[data-slot="card"]');
    const text = card?.textContent ?? '';
    for (const part of [
      'Waits on',
      'you · Merge',
      'Checks',
      'passing',
      'Copilot',
      'reviewed',
      'Blockers',
      'Session'
    ])
      expect(text).toContain(part);
  });

  it('marks the plan rows done, now and next', () => {
    const { container } = mount();
    expect(screen.getByText('1 of 3')).not.toBeNull();
    expect(
      [...container.querySelectorAll('li[data-mark]')].map((li) => [
        li.getAttribute('data-mark'),
        li.textContent
      ])
    ).toEqual([
      ['done', 'Parse the rows'],
      ['now', 'Draw the panerunning'],
      ['next', 'Hand-off: redeploy']
    ]);
  });

  it('quotes the agent’s latest comment, trimmed, and opens the ticket’s activity', () => {
    const { onActivity } = mount();
    expect(
      screen.getByText('Agent: PR ready Steps 1–3 landed.')
    ).not.toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: /Activity for this ticket/ })
    );
    expect(onActivity).toHaveBeenCalledWith('COD-3');
  });

  it('waits for the comment while it is being read, and says when there is none', () => {
    const s = desk();
    s.agentNotes.delete('COD-3');
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
    cleanup();
    s.agentNotes.set('COD-3', null);
    mount(s);
    expect(
      screen.getByText('The agent has not commented on this ticket.')
    ).not.toBeNull();
  });

  it('says when the comment could not be read, and reads it again from Retry', () => {
    const s = desk();
    s.agentNotes.delete('COD-3');
    s.errors.set('note:COD-3', { code: 'network', message: 'x' });
    const { onNote } = mount(s);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(
      screen.getByText("Couldn't read the latest comment.")
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onNote).toHaveBeenCalledWith('COD-3');
  });

  it('leaves the plan out for a ticket without one', () => {
    const s = desk();
    const d = s.details.get('COD-3');
    if (d) s.details.set('COD-3', { ...d, stepList: [] });
    mount(s);
    expect(screen.queryByText('Plan')).toBeNull();
  });

  it('offers the button that settles the ticket, and the rest in a menu', () => {
    const { onPress, onDetails } = mount();
    const pane = screen.getByRole('complementary');
    fireEvent.click(within(pane).getByRole('button', { name: 'Merge' }));
    expect(onPress).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'merge', ticket: 'COD-3' })
    );
    fireEvent.pointerDown(
      within(pane).getByRole('button', { name: 'More actions for COD-3' }),
      { button: 0, ctrlKey: false }
    );
    fireEvent.keyDown(
      within(pane).getByRole('button', { name: 'More actions for COD-3' }),
      { key: 'Enter' }
    );
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(
      expect.arrayContaining([
        'Open PR #7',
        'Open in Linear',
        'All details',
        'Snooze'
      ])
    );
    // Snooze comes last, below a rule
    expect(items.at(-1)).toBe('Snooze');
    fireEvent.click(screen.getByRole('menuitem', { name: 'All details' }));
    expect(onDetails).toHaveBeenCalledWith('COD-3');
  });

  it('has no button of its own for a ticket nothing waits on', () => {
    const { onClose } = mount(desk(), 'COD-1');
    const pane = screen.getByRole('complementary', { name: 'Ticket COD-1' });
    expect(within(pane).queryByRole('button', { name: 'Merge' })).toBeNull();
    expect(
      within(pane).getByRole('button', { name: 'More actions for COD-1' })
    ).not.toBeNull();
    fireEvent.click(within(pane).getByRole('button', { name: 'Close pane' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from the back button too', () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says the desk holds nothing for a ticket it does not know', () => {
    mount(desk(), 'COD-999');
    expect(
      screen.getByText('The desk holds nothing more for this ticket.')
    ).not.toBeNull();
    expect(screen.queryByText('Plan')).toBeNull();
  });
});
