// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import {
  NOW,
  at,
  connection,
  down,
  filled,
  live,
  runs
} from '../view/fixtures';

import { ConnectionLine, SlackButton } from './status';

describe('SlackButton', () => {
  const slack = (
    notify: NonNullable<ReturnType<typeof runs>['notify']> | undefined,
    onNotices = vi.fn()
  ) => {
    const state = filled();
    if (state.data.runs) state.data.runs = { ...state.data.runs, notify };
    const { container } = render(
      <SlackButton m={model(state, NOW)} now={NOW} onNotices={onNotices} />
    );
    return {
      onNotices,
      button: container.querySelector<HTMLElement>('button.slack')
    };
  };

  it('shows the level and opens the notices', () => {
    const { button, onNotices } = slack({ level: 'action' });
    expect(button?.textContent).toBe('Slack: action');
    fireEvent.click(button as HTMLElement);
    expect(onNotices).toHaveBeenCalledTimes(1);
  });

  it('says urgent only until the time while a mute is ahead', () => {
    const until = new Date(NOW.getTime() + 3600_000);
    const { button } = slack({ level: 'all', muteUntil: until.toISOString() });
    expect(button?.textContent).toBe(
      `Slack: urgent only until ${until.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    );
  });

  it('reads a mute that has passed as none', () => {
    const { button } = slack({
      level: 'all',
      muteUntil: new Date(NOW.getTime() - 60_000).toISOString()
    });
    expect(button?.textContent).toBe('Slack: all');
  });

  it('puts the day in front when the mute ends on another day', () => {
    const until = new Date(NOW.getTime() + 30 * 3600_000);
    const { button } = slack({ level: 'all', muteUntil: until.toISOString() });
    const time = until.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
    expect(button?.textContent).toContain(time);
    expect(button?.textContent).not.toBe(`Slack: urgent only until ${time}`);
  });

  it('is absent without a dial', () => {
    expect(slack(undefined).button).toBeNull();
  });
});

describe('ConnectionLine', () => {
  it('shows the unknown state while polling', () => {
    const { container } = render(
      <ConnectionLine m={model(filled(), NOW)} connection={connection(false)} />
    );
    expect(container.querySelector('.conn.off')).not.toBeNull();
    expect(container.textContent).toContain('Polling');
    expect(container.textContent).toContain('every 5 min');
  });

  it('shows Offline once the channel is down', () => {
    const s = down(filled());
    const { container } = render(
      <ConnectionLine m={model(s, NOW)} connection={s.data.connection} />
    );
    expect(container.querySelector('.conn.offline')).not.toBeNull();
    expect(screen.getByText('Offline')).toBeTruthy();
    expect(container.querySelector('.long')?.textContent).toContain(
      'down since '
    );
    expect(container.querySelector('.short')?.textContent).toMatch(/^since /);
    expect(container.textContent).not.toContain('last event');
  });

  it('names the last event when one was seen before the drop', () => {
    const s = down(filled());
    s.data.connection.lastIssue = {
      issue_id: 'u',
      identifier: 'COD-1',
      action: 'update',
      updated_at: new Date(at(1)).toISOString()
    };
    const { container } = render(
      <ConnectionLine m={model(s, NOW)} connection={s.data.connection} />
    );
    expect(container.querySelector('.long')?.textContent).toContain(
      'last event '
    );
    expect(container.textContent).not.toContain('down since');
  });

  it('shows Polling, not Offline, within the grace', () => {
    const grace = down(filled(), {
      retries: 0,
      downSince: NOW.getTime() - 2000
    });
    const { container } = render(
      <ConnectionLine
        m={model(grace, NOW)}
        connection={grace.data.connection}
      />
    );
    expect(container.textContent).toContain('Polling');
    expect(container.textContent).not.toContain('Offline');
  });

  it('shows Live and the time of the last event once the channel is up', () => {
    const on = live(filled());
    const { container } = render(
      <ConnectionLine m={model(on, NOW)} connection={on.data.connection} />
    );
    expect(screen.getByText('Live')).toBeTruthy();
    expect(container.textContent).toMatch(/^Live · \d/);
  });
});
