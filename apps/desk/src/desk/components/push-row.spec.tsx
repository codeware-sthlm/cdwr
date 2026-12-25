// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Settings } from '../../settings';

import { type PushApi, PushRow } from './push-row';

const CURRENT: Settings = {
  linearKey: 'lin_api_abc123',
  supabaseUrl: 'https://abcdefghij0123456789.supabase.co',
  supabaseAnonKey: 'eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl',
  controlToken: 'tok'
};

const api = (o: Partial<PushApi> = {}): PushApi => ({
  support: () => 'ok',
  isSubscribed: () => Promise.resolve(false),
  subscribe: () => Promise.resolve(),
  unsubscribe: () => Promise.resolve(),
  ...o
});

const toggle = () => screen.getByRole('switch', { name: 'Push to this phone' });

describe('PushRow', () => {
  it('has no row in the Tauri app', () => {
    render(<PushRow current={CURRENT} api={api({ support: () => 'tauri' })} />);
    expect(screen.queryByTestId('push-row')).toBeNull();
  });

  it('says what it pushes', () => {
    render(<PushRow current={CURRENT} api={api()} />);
    expect(screen.getByText(/Failed deploys, new Sentry issues/)).toBeTruthy();
  });

  it('asks for the Home Screen on an iPhone tab, with the switch off', () => {
    render(
      <PushRow
        current={CURRENT}
        api={api({ support: () => 'ios-home-screen' })}
      />
    );
    expect(screen.getByText(/Add the desk to your Home Screen/)).toBeTruthy();
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
  });

  it('says an unsupported browser cannot', () => {
    render(
      <PushRow current={CURRENT} api={api({ support: () => 'unsupported' })} />
    );
    expect(screen.getByText(/can't receive pushes/)).toBeTruthy();
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
  });

  it('needs the control token', () => {
    render(<PushRow current={{ ...CURRENT, controlToken: '' }} api={api()} />);
    expect(screen.getByText(/Needs the desk control token/)).toBeTruthy();
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
  });

  it('starts on when the browser is subscribed', async () => {
    render(
      <PushRow
        current={CURRENT}
        api={api({ isSubscribed: () => Promise.resolve(true) })}
      />
    );
    await waitFor(() =>
      expect(toggle().getAttribute('aria-checked')).toBe('true')
    );
  });

  it('subscribes on the tap with the saved connection, then unsubscribes', async () => {
    const subscribe = vi.fn(() => Promise.resolve());
    const unsubscribe = vi.fn(() => Promise.resolve());
    render(<PushRow current={CURRENT} api={api({ subscribe, unsubscribe })} />);
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(toggle().getAttribute('aria-checked')).toBe('true')
    );
    expect(subscribe).toHaveBeenCalledWith({
      supabaseUrl: CURRENT.supabaseUrl,
      controlToken: 'tok'
    });
    fireEvent.click(toggle());
    await waitFor(() =>
      expect(toggle().getAttribute('aria-checked')).toBe('false')
    );
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('shows a refusal inline and stays off', async () => {
    render(
      <PushRow
        current={CURRENT}
        api={api({
          subscribe: () =>
            Promise.reject(new Error('Notifications are blocked'))
        })}
      />
    );
    fireEvent.click(toggle());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Notifications are blocked'
    );
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });
});
