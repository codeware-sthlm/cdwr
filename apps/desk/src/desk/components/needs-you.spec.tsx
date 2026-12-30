// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SnoozeRow } from '../../supabase';
import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, activity, filled, waitsOf } from '../view/fixtures';
import { needsRows } from '../view/overview';

import { CLEANUP_TICKETS } from './copy-command';
import { stubDom } from './dom-stubs';
import { NeedsYou } from './needs-you';
import { notReadyProps } from './not-ready-fixtures';
import { QueuePage } from './queue-page';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const snooze = (ticket: string, kind: string): SnoozeRow => ({
  ticket,
  kind,
  event_at: null,
  at: '2026-10-29T11:00:00Z',
  actor: 'desk'
});

/** The Needs you tab with no activity, so COD-3 and COD-4 are snoozed */
const desk = (open = false, controls = true): DeskState => {
  const s = filled();
  s.data.activity = { ...activity, rows: [] };
  s.data.snoozes = [snooze('COD-3', 'review'), snooze('COD-4', 'plan')];
  if (controls)
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  s.ui.queueTab = 'needs';
  s.ui.snoozedOpen = open;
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
      waits={waitsOf(s)}
      tree={null}
      pane={null}
      notReady={notReadyProps()}
      onClose={vi.fn()}
    />
  );
  return { ...utils, ...on };
};

describe('Needs you, the age', () => {
  it('is hidden on a phone so the title keeps the room', () => {
    const s = filled();
    const m = model(s, NOW);
    const { container } = render(
      <NeedsYou
        m={m}
        state={s}
        now={NOW}
        rows={needsRows(m, s.details, NOW).map((r) => ({
          ...r,
          ageMs: 3_600_000,
          snoozed: false
        }))}
        onPress={vi.fn()}
        threads={[]}
        onSnoozed={vi.fn()}
        onAll={vi.fn()}
        onCopy={vi.fn()}
        onTicket={vi.fn()}
      />
    );
    const ages = [...container.querySelectorAll('[data-age]')];
    expect(ages.length).toBeGreaterThan(0);
    for (const a of ages) expect(a.className).toContain('max-md:hidden');
  });
});

describe('Needs you, the chat icon', () => {
  it('shows on a row with a thread and opens it', () => {
    const s = filled();
    const m = model(s, NOW);
    const rows = needsRows(m, s.details, NOW).map((r) => ({
      ...r,
      snoozed: false
    }));
    const [first, second] = rows;
    const onPress = vi.fn();
    const { container } = render(
      <NeedsYou
        m={m}
        state={s}
        now={NOW}
        rows={rows}
        onPress={onPress}
        threads={[
          {
            id: 't1',
            title: `Question about ${first.ticket}`,
            status: 'open',
            labels: [],
            created_at: '2026-10-29T08:00:00Z',
            updated_at: '2026-10-29T08:00:00Z',
            reopened_at: null
          }
        ]}
        onSnoozed={vi.fn()}
        onAll={vi.fn()}
        onCopy={vi.fn()}
        onTicket={vi.fn()}
      />
    );
    const icons = container.querySelectorAll('[data-card-chat]');
    expect(icons.length).toBeGreaterThan(0);
    for (const i of icons)
      expect(i.getAttribute('data-card-chat')).toBe(first.ticket);
    if (second.ticket !== first.ticket)
      expect(
        container.querySelector(`[data-card-chat="${second.ticket}"]`)
      ).toBeNull();
    fireEvent.click(icons[0]);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 't1' });
  });
});

describe('Needs you, before the merge', () => {
  it('lists the steps under a heading on the review row and counts them in its line', () => {
    const s = filled();
    const m = model(s, NOW);
    const { container } = render(
      <NeedsYou
        m={m}
        state={s}
        now={NOW}
        rows={needsRows(
          {
            ...m,
            prs: m.prs.map((p) => ({ ...p, before: ['set it', 'run it'] }))
          },
          s.details,
          NOW
        ).map((r) => ({ ...r, snoozed: false }))}
        onPress={vi.fn()}
        threads={[]}
        onSnoozed={vi.fn()}
        onAll={vi.fn()}
      />
    );
    const row = container.querySelector('[data-kind="review"]');
    expect(row?.textContent).toContain('Before the merge');
    expect(row?.textContent).toContain('set it');
    expect(row?.textContent).toContain('2 before merge');
  });

  it('shows no list without steps', () => {
    const s = filled();
    const m = model(s, NOW);
    const { container } = render(
      <NeedsYou
        m={m}
        state={s}
        now={NOW}
        rows={needsRows(m, s.details, NOW)}
        onPress={vi.fn()}
        threads={[]}
        onSnoozed={vi.fn()}
        onAll={vi.fn()}
      />
    );
    expect(container.querySelector('[data-before]')).toBeNull();
  });
});

describe('Needs you, the snoozed fold', () => {
  it('shows the count on a trigger with a stable id, closed', () => {
    mount(desk());
    const trigger = screen.getByRole('button', { name: /Snoozed/ });
    expect(trigger.textContent).toContain('Snoozed · 2');
    expect(trigger.id).toBe('snoozed');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/Title of COD-4/)).toBeNull();
  });

  it('asks to open and to close through onSnoozedOpen', () => {
    const closed = mount(desk());
    fireEvent.click(screen.getByRole('button', { name: /Snoozed/ }));
    expect(closed.onSnoozedOpen).toHaveBeenLastCalledWith(true);
    cleanup();
    const open = mount(desk(true));
    fireEvent.click(screen.getByRole('button', { name: /Snoozed/ }));
    expect(open.onSnoozedOpen).toHaveBeenLastCalledWith(false);
  });

  it('lists the snoozed rows when open', () => {
    const { container } = mount(desk(true));
    const rows = [...container.querySelectorAll('[data-snoozed]')];
    expect(rows.map((r) => r.getAttribute('data-snoozed'))).toEqual([
      'COD-3',
      'COD-4'
    ]);
    expect(rows[0]?.textContent).toContain('Title of COD-3');
  });

  it('presses a wake for the row, disabled while it is in flight', () => {
    const s = desk(true);
    const { onPress } = mount(s);
    fireEvent.click(screen.getByRole('button', { name: 'Wake COD-3' }));
    expect(onPress).toHaveBeenCalledWith({ kind: 'wake', ticket: 'COD-3' });
    cleanup();
    s.controls.snoozing.add('COD-3');
    mount(s);
    expect(
      screen
        .getByRole('button', { name: 'Wake COD-3' })
        .hasAttribute('disabled')
    ).toBe(true);
  });

  it('shows the note a refusal left', () => {
    const s = desk(true);
    s.controls.snoozeNotes.set('COD-3', 'not snoozed');
    mount(s);
    expect(screen.getByRole('status').textContent).toBe('not snoozed');
  });

  it('has no Wake button without controls', () => {
    mount(desk(true, false));
    expect(screen.queryByRole('button', { name: /^Wake/ })).toBeNull();
  });

  it('is not drawn without a snoozed row', () => {
    const s = desk();
    s.data.snoozes = [];
    mount(s);
    expect(screen.queryByRole('button', { name: /Snoozed/ })).toBeNull();
  });
});

describe('Needs you, the gap rows', () => {
  const tickets = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `COD-${800 + i}`,
      title: `Closed ${i}`
    }));

  const mountGap = (
    kind: 'gap' | 'cleanup',
    gap: NonNullable<ReturnType<typeof needsRows>[number]['gap']>
  ) => {
    const s = filled();
    const m = model(s, NOW);
    const [first] = needsRows(m, s.details, NOW);
    const on = { onCopy: vi.fn(), onTicket: vi.fn() };
    const row = { ...first, kind, gap, snoozed: false, snooze: null };
    const utils = render(
      <NeedsYou
        m={m}
        state={s}
        now={NOW}
        rows={[row]}
        onPress={vi.fn()}
        threads={[]}
        onSnoozed={vi.fn()}
        onAll={vi.fn()}
        {...on}
      />
    );
    return { ...utils, ...on };
  };

  it('shows the fix command with a Copy button that hands the code span over', () => {
    const { container, onCopy } = mountGap('gap', {
      command: 'cdwr agent attend COD-898',
      tickets: tickets(1)
    });
    const code = container.querySelector('[data-command]');
    expect(code?.textContent).toBe('cdwr agent attend COD-898');
    fireEvent.click(screen.getByRole('button', { name: /^Copy cdwr/ }));
    expect(onCopy).toHaveBeenCalledWith('cdwr agent attend COD-898', code);
  });

  it('says Copied for a moment after a click', () => {
    vi.useFakeTimers();
    mountGap('gap', { command: 'cdwr x', tickets: tickets(1) });
    const button = screen.getByRole('button', { name: 'Copy cdwr x' });
    expect(button.textContent).toBe('Copy');
    fireEvent.click(button);
    expect(button.textContent).toBe('Copied');
    act(() => vi.advanceTimersByTime(2100));
    expect(button.textContent).toBe('Copy');
    vi.useRealTimers();
  });

  it('shows no command and lists no tickets for a gap of one ticket without a command', () => {
    const { container } = mountGap('gap', {
      command: null,
      tickets: tickets(1)
    });
    expect(container.querySelector('[data-command]')).toBeNull();
    expect(container.querySelector('[data-gap-tickets]')).toBeNull();
  });

  it('lists the closed tickets of a cleanup row, each opening its pane', () => {
    const { container, onTicket } = mountGap('cleanup', {
      command: null,
      tickets: tickets(3)
    });
    const list = container.querySelector('[data-gap-tickets]') as HTMLElement;
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['COD-800', 'COD-801', 'COD-802']);
    expect(list.querySelector('[data-gap-more]')).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: 'COD-801' }));
    expect(onTicket).toHaveBeenCalledWith('COD-801');
  });

  it('caps the cleanup tickets and counts the rest', () => {
    const { container } = mountGap('cleanup', {
      command: null,
      tickets: tickets(CLEANUP_TICKETS + 3)
    });
    const list = container.querySelector('[data-gap-tickets]') as HTMLElement;
    expect(within(list).getAllByRole('button')).toHaveLength(CLEANUP_TICKETS);
    expect(list.querySelector('[data-gap-more]')?.textContent).toBe('+ 3 more');
  });
});
