// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createState } from '../state';
import type { DeskState } from '../state';

import { NightTab } from './night-tab';

afterEach(cleanup);

// A Wednesday, 11:00 in Stockholm (CET)
const NOW = new Date('2026-12-09T10:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 36e5).toISOString();

const seg = (
  ticket: string,
  phase: 'queued' | 'working' | 'needs-input' | 'review' | 'done',
  from: number,
  to: number | null
) => ({
  ticket,
  phase,
  started_at: ago(from),
  ended_at: to === null ? null : ago(to),
  actor: 'agent' as const
});

const desk = (): DeskState => {
  const s = createState();
  s.data.flow = {
    segments: [
      seg('COD-1', 'working', 6, 3),
      seg('COD-1', 'done', 3, null),
      seg('COD-2', 'needs-input', 4, null)
    ],
    waits: [],
    sessions: []
  };
  return s;
};

const mount = (s: DeskState, selected: string | null = null) => {
  const onSelect = vi.fn();
  const utils = render(
    <NightTab state={s} now={NOW} selected={selected} onSelect={onSelect} />
  );
  return { ...utils, onSelect };
};

describe('NightTab', () => {
  it('draws a lane per ticket', () => {
    const { container } = mount(desk());
    const lanes = [...container.querySelectorAll('li[data-ticket]')];
    expect(lanes.map((l) => l.getAttribute('data-ticket')).sort()).toEqual([
      'COD-1',
      'COD-2'
    ]);
  });

  it('opens the pane from a click and from Enter', () => {
    const { container, onSelect } = mount(desk());
    fireEvent.click(
      container.querySelector('[data-ticket="COD-1"]') as Element
    );
    fireEvent.keyDown(
      container.querySelector('[data-ticket="COD-2"]') as Element,
      { key: 'Enter' }
    );
    expect(onSelect.mock.calls).toEqual([['COD-1'], ['COD-2']]);
  });

  it('does not open the pane from a click on a ticket link', () => {
    const { container, onSelect } = mount(desk());
    fireEvent.click(container.querySelector('li a') as Element);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('marks the selected lane', () => {
    const { container } = mount(desk(), 'COD-2');
    const lane = container.querySelector('[data-ticket="COD-2"]');
    expect(lane?.getAttribute('data-state')).toBe('selected');
    expect(lane?.getAttribute('aria-current')).toBe('true');
    expect(
      container
        .querySelector('[data-ticket="COD-1"]')
        ?.getAttribute('data-state')
    ).toBeNull();
  });

  it('says so when no ticket moved', () => {
    const s = desk();
    s.data.flow = { segments: [], waits: [], sessions: [] };
    mount(s);
    expect(
      screen.getByText(/No tickets moved in the last 12 hours/)
    ).toBeTruthy();
  });

  it('says so when the flow has not loaded, or failed', () => {
    mount(createState());
    expect(screen.getByText(/hasn't loaded/)).toBeTruthy();
    cleanup();
    const s = createState();
    s.errors.set('flow', { code: 'x', message: 'x' });
    mount(s);
    expect(screen.getByText(/couldn't load/)).toBeTruthy();
  });
});
