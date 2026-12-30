// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import type { ActivityTab } from '../state';
import { NOW, filled } from '../view/fixtures';

import { ActivityPage } from './activity-page';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const notice = (id: string, level: string, ticket: string | null) => ({
  id,
  at: new Date(NOW.getTime() - 5 * 6e4).toISOString(),
  host: 'nuc',
  level,
  source: 'run',
  ticket,
  text: `text ${id}`,
  state: 'forwarded',
  forwarded_at: null,
  received_at: NOW.toISOString()
});

const desk = (): DeskState => {
  const s = filled();
  s.data.activity = {
    updated: '2026-10-29 11:50',
    header: 'Updated 2026-10-29 11:50',
    dropped: '',
    rows: [
      {
        when: '2026-10-29 11:50',
        ticket: 'COD-30',
        actor: 'agent',
        change: 'moved <b>'
      },
      {
        when: '2026-10-29 11:40',
        ticket: 'COD-12',
        actor: 'scheduler',
        change: 'ran'
      },
      {
        when: '2026-10-29 11:30',
        ticket: 'scheduler',
        actor: 'scheduler',
        change: 'idle'
      }
    ]
  };
  s.data.notices = [notice('a', 'urgent', 'COD-7'), notice('b', 'info', null)];
  return s;
};

const mount = (
  s: DeskState,
  tab: ActivityTab = 'activity',
  selected: string | null = null,
  pane = false
) => {
  const on = {
    onTab: vi.fn(),
    onFilter: vi.fn(),
    onNoticeFilter: vi.fn(),
    onSelect: vi.fn()
  };
  const utils = render(
    <ActivityPage
      m={model(s, NOW)}
      state={s}
      now={NOW}
      tab={tab}
      selected={selected}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
      {...on}
    />
  );
  return { ...utils, ...on };
};

const pick = (label: string, option: string) => {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), {
    key: 'Enter'
  });
  fireEvent.click(screen.getByRole('option', { name: option }));
};

describe('ActivityPage tabs', () => {
  it('names a tab panel from the selected tab', () => {
    mount(desk(), 'notices');
    const id = screen
      .getByRole('tab', { selected: true })
      .getAttribute('aria-controls');
    expect(document.getElementById(id ?? '')?.getAttribute('role')).toBe(
      'tabpanel'
    );
  });

  it('has a tab per view, the current one selected', () => {
    mount(desk(), 'notices');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('data-tab'))).toEqual([
      'activity',
      'notices',
      'night'
    ]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  });

  it('asks for a tab on its trigger', () => {
    const { onTab } = mount(desk());
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Notices' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Notices' }));
    expect(onTab).toHaveBeenCalledWith('notices');
  });
});

describe('ActivityPage activity', () => {
  it('escapes the text of a row', () => {
    const { container } = mount(desk());
    expect(container.querySelector('tbody tr td:last-child')?.textContent).toBe(
      'moved <b>'
    );
    expect(container.querySelector('tbody td:last-child b')).toBeNull();
  });

  it('opens the pane of a row with a ticket, and no other', () => {
    const { container, onSelect } = mount(desk());
    const rows = [...container.querySelectorAll<HTMLElement>('tbody tr')];
    expect(rows.map((r) => r.getAttribute('data-ticket'))).toEqual([
      'COD-30',
      'COD-12',
      null
    ]);
    fireEvent.click(rows[0]);
    fireEvent.keyDown(rows[1], { key: 'Enter' });
    fireEvent.click(rows[2]);
    expect(onSelect.mock.calls).toEqual([['COD-30'], ['COD-12']]);
  });

  it('does not open the pane from a click on a ticket link', () => {
    const { container, onSelect } = mount(desk());
    fireEvent.click(container.querySelector('tbody a') as Element);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('marks the selected row and draws the pane beside the table', () => {
    const { container } = mount(desk(), 'activity', 'COD-30', true);
    expect(
      container
        .querySelector('tr[data-ticket="COD-30"]')
        ?.getAttribute('data-state')
    ).toBe('selected');
    expect(screen.getByLabelText('Pane')).not.toBeNull();
  });

  it('shows everything when the filter names a ticket that has left', () => {
    const s = desk();
    s.ui.actFilter = 'COD-1234';
    const { container } = mount(s);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(container.textContent).toContain('3 events');
  });

  it('tells the page which ticket the select picked', () => {
    const { onFilter } = mount(desk());
    pick('Filter by ticket', 'COD-12');
    expect(onFilter).toHaveBeenCalledWith('COD-12');
  });

  it('says when the table has not loaded', () => {
    const s = desk();
    s.data.activity = null;
    expect(mount(s).container.textContent).toContain("hasn't loaded");
  });
});

describe('ActivityPage notices', () => {
  it('opens the pane of a notice with a ticket, and no other', () => {
    const { container, onSelect } = mount(desk(), 'notices');
    const rows = [...container.querySelectorAll<HTMLElement>('tbody tr')];
    expect(rows.map((r) => r.getAttribute('data-ticket'))).toEqual([
      'COD-7',
      null
    ]);
    fireEvent.click(rows[0]);
    fireEvent.click(rows[1]);
    expect(onSelect.mock.calls).toEqual([['COD-7']]);
  });

  it('keeps only the picked level and tells the page about a pick', () => {
    const s = desk();
    s.ui.noticeFilter = 'urgent';
    const { container, onNoticeFilter } = mount(s, 'notices');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    pick('Filter by level', 'Info');
    expect(onNoticeFilter).toHaveBeenCalledWith('info');
  });
});
