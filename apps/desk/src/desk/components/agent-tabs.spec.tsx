// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { NOW, filled } from '../view/fixtures';

import { Parts, RunsFigures, SessionBody, TimersBody } from './agent-tabs';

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
});
