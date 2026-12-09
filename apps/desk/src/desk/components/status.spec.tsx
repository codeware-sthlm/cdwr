// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { NOW, at, connection, down, filled, live } from '../view/fixtures';

import { ConnectionLine } from './status';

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
