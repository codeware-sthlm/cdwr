// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Settings } from '../../settings';

import { stubDom } from './dom-stubs';
import { SettingsForm, type SettingsTab } from './settings';

// The push switch sits in the form and Radix measures it
beforeEach(() => stubDom());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const GOOD: Settings = {
  linearKey: 'lin_api_abc123',
  supabaseUrl: 'https://abcdefghij0123456789.supabase.co',
  supabaseAnonKey: 'eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl',
  controlToken: ''
};

const form = (
  o: {
    current?: Settings | null;
    autoFocus?: boolean;
    verify?: () => Promise<{ field: keyof Settings; message: string }[]>;
    onSaved?: () => Promise<void>;
    onDone?: () => void;
    tab?: SettingsTab;
  } = {}
) =>
  render(
    <SettingsForm
      current={o.current ?? null}
      autoFocus={o.autoFocus ?? true}
      verify={o.verify ?? (async () => [])}
      onSaved={o.onSaved ?? (async () => undefined)}
      onDone={o.onDone ?? (() => undefined)}
      tab={o.tab}
      mute={null}
    />
  );

const save = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('SettingsForm', () => {
  it('has a Connection and a Notifications tab, on Connection first', () => {
    form();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['Connection', 'Notifications']);
    expect(
      screen
        .getByRole('tab', { name: 'Connection' })
        .getAttribute('aria-selected')
    ).toBe('true');
  });

  it('shows the matrix on the Notifications tab, and keeps what is typed on the other', () => {
    form();
    fireEvent.change(screen.getByLabelText('Linear API key'), {
      target: { value: 'lin_api_typed' }
    });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Notifications' }));
    expect(
      screen
        .getByRole('tab', { name: 'Notifications' })
        .getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByTestId('notifications').closest('[hidden]')).toBeNull();
    // Kept mounted, the other panel is hidden
    expect(
      screen.getByLabelText('Linear API key').closest('[hidden]')
    ).not.toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Connection' }), {});
    expect(
      screen.getByTestId('notifications').closest('[hidden]')
    ).not.toBeNull();
    expect(
      (screen.getByLabelText('Linear API key') as HTMLInputElement).value
    ).toBe('lin_api_typed');
  });

  it('opens on the tab it is asked to', () => {
    form({ tab: 'notifications' });
    expect(
      screen
        .getByRole('tab', { name: 'Notifications' })
        .getAttribute('aria-selected')
    ).toBe('true');
    expect(document.activeElement).toBe(document.body);
  });

  it('has no Slack notices button and no push row any more', () => {
    form();
    expect(screen.queryByRole('button', { name: 'Slack notices' })).toBeNull();
    expect(screen.queryByTestId('push-row')).toBeNull();
  });

  it('starts on the first field without scrolling to it', () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    form();
    expect(document.activeElement?.id).toBe('settings-linearKey');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('starts on no field without autoFocus, so a soft keyboard stays down', () => {
    form({ autoFocus: false });
    expect(document.activeElement).toBe(document.body);
  });

  it('focuses the invalid field after a failed save and scrolls it into view', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    form({
      autoFocus: false,
      current: { ...GOOD, supabaseUrl: 'not a url' }
    });
    save();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(document.activeElement?.id).toBe('settings-supabaseUrl');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  // iOS zooms in on a focused field under 16px, and a failed save focuses one
  it('keeps its fields at 16px below md', () => {
    const { container } = form();
    const fields = [...container.querySelectorAll('input[id^="settings-"]')];
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      const cls = field.className.split(/\s+/);
      expect(cls).toContain('text-base');
      expect(cls).not.toContain('text-sm');
      expect(cls).not.toContain('text-xs');
    }
  });

  it('shows an invalid field its error and focuses it', async () => {
    form({ current: { ...GOOD, supabaseUrl: 'not a url' } });
    save();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(document.activeElement?.id).toBe('settings-supabaseUrl');
  });

  it('shows what the connection check found, per field', async () => {
    const onSaved = vi.fn(async () => undefined);
    form({
      current: GOOD,
      verify: async () => [{ field: 'linearKey', message: 'Linear refused' }],
      onSaved
    });
    save();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Linear refused'
    );
    expect(document.activeElement?.id).toBe('settings-linearKey');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('saves good settings, then closes', async () => {
    const onSaved = vi.fn(async () => undefined);
    const onDone = vi.fn();
    form({ current: GOOD, onSaved, onDone });
    save();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith(GOOD);
  });

  it('shows and hides the keys', () => {
    form();
    const key = screen.getByLabelText('Linear API key');
    expect(key.getAttribute('type')).toBe('password');
    const toggle = screen.getByRole('button', { name: 'Show keys' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(key.getAttribute('type')).toBe('text');
    expect(
      screen.getByLabelText('Supabase project URL').getAttribute('type')
    ).toBe('text');
  });
});
