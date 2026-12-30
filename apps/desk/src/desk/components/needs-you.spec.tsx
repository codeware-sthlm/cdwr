// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SnoozeRow } from '../../supabase';
import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, activity, filled, waitsOf } from '../view/fixtures';

import { stubDom } from './dom-stubs';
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
