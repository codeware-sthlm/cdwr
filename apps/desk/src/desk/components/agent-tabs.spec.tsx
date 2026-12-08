// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { NOW, filled } from '../view/fixtures';

import {
  Parts,
  RunsFigures,
  SessionBody,
  TIMER_NARROW,
  TIMER_WIDE,
  TimersBody
} from './agent-tabs';

describe('Parts', () => {
  it('renders text, ids, PRs and code', () => {
    const { container } = render(
      <Parts
        parts={[
          'Run <b> ',
          { id: 'COD-1' },
          ' ',
          { prn: 4, tone: 'ok' },
          ' ',
          { pr: 5 },
          ' ',
          { code: 'cdwr agent install' }
        ]}
      />
    );
    expect(container.textContent).toBe(
      'Run <b> COD-1 #4 #5 cdwr agent install'
    );
    expect(container.querySelector('b')).toBeNull();
    expect(
      [...container.querySelectorAll('a')].map((a) => a.textContent)
    ).toEqual(['COD-1', '#4', '#5']);
    expect(container.querySelector('code')?.textContent).toBe(
      'cdwr agent install'
    );
  });
});

describe('the Agent tab bodies', () => {
  it('names the hosts and the heartbeat on the Session tab', () => {
    const s = filled({
      state: 'alive',
      detail: 'working',
      ticket: 'COD-1',
      lastSeen: '2026-10-29T11:59:00'
    });
    const { container } = render(
      <SessionBody m={model(s, NOW)} state={s} now={NOW} />
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Heartbeat');
    expect(text).toContain('What the states mean');
    expect(text).toContain('COD-1');
  });

  it('shows a Loading status line, not a headline, on the Session tab before the runs are read', () => {
    const s = filled();
    s.data.runs = null;
    const { getAllByRole, queryByRole } = render(
      <SessionBody m={model(s, NOW)} state={s} now={NOW} />
    );
    expect(getAllByRole('status').map((e) => e.textContent)).toContain(
      'Loading the runs…'
    );
    expect(queryByRole('heading', { name: /Loading the runs/ })).toBeNull();
  });

  it('shows Loading for the hosts, never an idle host, before the sessions are read', () => {
    const s = filled();
    s.data.sessions = null;
    const { getByRole, container } = render(
      <SessionBody m={model(s, NOW)} state={s} now={NOW} />
    );
    expect(getByRole('status').textContent).toBe('Loading…');
    expect(container.textContent).not.toContain('nothing running');
    expect(container.textContent).not.toContain('No live session');
  });

  it('shows what each host holds, and nothing running on an idle one', () => {
    const s = filled();
    s.data.sessions = [
      {
        id: 's1',
        host: 'nuc',
        kind: 'implement',
        last_seen: '2026-10-29T11:58:00',
        state: 'working',
        detail: null,
        ticket: 'COD-7',
        started_at: '2026-10-29T11:30:00'
      },
      {
        id: 's2',
        host: 'mac',
        kind: 'attended',
        last_seen: '2026-10-29T11:00:00',
        state: 'ended',
        detail: null,
        ticket: null,
        started_at: null
      }
    ];
    const { getByText } = render(
      <SessionBody m={model(s, NOW)} state={s} now={NOW} />
    );
    const nuc = getByText('nuc').closest('li')?.textContent ?? '';
    expect(nuc).toContain('COD-7');
    expect(nuc).toContain('implement · ran 30 m · heartbeat 2 m ago');
    expect(getByText('mac').closest('li')?.textContent).toContain(
      'nothing running'
    );
  });

  it('counts the runs of today', () => {
    const s = filled();
    const { container } = render(<RunsFigures m={model(s, NOW)} />);
    const text = container.textContent ?? '';
    expect(text).toContain('runs today');
    expect(text).toContain('median duration');
    expect(text).toContain('failed');
  });

  it('lists every timer group as a table', () => {
    const s = filled();
    const { container } = render(<TimersBody m={model(s, NOW)} />);
    expect(container.querySelectorAll('table')).toHaveLength(4);
    expect(container.textContent).toContain('Scheduled run (a tick)');
  });

  it('stacks value and source under What on a narrow list, and keeps the columns for a wide one', () => {
    const s = filled();
    const { container } = render(<TimersBody m={model(s, NOW)} />);
    expect(container.querySelector('[data-timers]')?.className).toContain(
      '@container'
    );
    for (const h of container.querySelectorAll('thead th')) {
      if (h.textContent === 'Value' || h.textContent === 'Source')
        expect(h.className).toContain(TIMER_WIDE);
    }
    const rows = [
      ...container.querySelectorAll<HTMLTableRowElement>('tbody tr')
    ];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const [what, value, source] = [...row.cells];
      const stackValue = what.querySelector('[data-stack="value"]');
      const stackSource = what.querySelector('[data-stack="source"]');
      expect(stackValue?.className).toContain(TIMER_NARROW);
      expect(stackSource?.className).toContain(TIMER_NARROW);
      expect(stackValue?.textContent).toBe(value.textContent);
      expect(stackSource?.textContent).toBe(source.textContent);
      expect(value.className).toContain(TIMER_WIDE);
      expect(source.className).toContain(TIMER_WIDE);
    }
  });
});
