// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotifyMatrix, NotifySettings } from '../../push';
import type { Settings } from '../../settings';
import { NOTIFY_EVENTS } from '../notify-events';
import type { MuteControl } from '../view/controls';

import { stubDom } from './dom-stubs';
import { MAC_REFUSED, NotificationsTab, type NotifyApi } from './notifications';

beforeEach(() => stubDom());
afterEach(() => vi.restoreAllMocks());

const CURRENT: Settings = {
  linearKey: 'lin_api_abc123',
  supabaseUrl: 'https://abcdefghij0123456789.supabase.co',
  supabaseAnonKey: 'eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl',
  controlToken: 'tok'
};

const MATRIX: NotifyMatrix = {
  deploy: { mac: false, phone: true, slack: true },
  sentry: { mac: false, phone: true, slack: true },
  run_failed: { mac: false, phone: false, slack: true },
  approval: { mac: false, phone: true, slack: false },
  parked: { mac: false, phone: true, slack: false },
  waiting: { mac: false, phone: false, slack: false }
};

const SETTINGS: NotifySettings = {
  devices: { mac: ['mac-studio'], phone: ['iphone'] },
  matrix: MATRIX
};

const api = (o: Partial<NotifyApi> = {}): NotifyApi => ({
  support: () => 'ok',
  isSubscribed: () => Promise.resolve(false),
  subscribe: () => Promise.resolve(),
  load: () => Promise.resolve(SETTINGS),
  save: () => Promise.resolve(),
  macPermission: () => Promise.resolve(true),
  ...o
});

const mute = (o: Partial<MuteControl> = {}): MuteControl => ({
  until: null,
  blocked: null,
  view: { state: 'idle' },
  onChange: vi.fn(),
  ...o
});

const tab = (
  o: {
    api?: NotifyApi;
    current?: Settings | null;
    mute?: MuteControl | null;
  } = {}
) =>
  render(
    <NotificationsTab
      current={o.current === undefined ? CURRENT : o.current}
      mute={o.mute === undefined ? mute() : o.mute}
      api={o.api ?? api()}
    />
  );

const cell = (label: string, column: string) =>
  screen.getByRole('switch', { name: `${label}, ${column}` });

const checked = (label: string, column: string) =>
  cell(label, column).getAttribute('aria-checked') === 'true';

const loaded = () =>
  waitFor(() =>
    expect(
      (cell('Failed production deploy', 'Slack') as HTMLButtonElement).disabled
    ).toBe(false)
  );

describe('NotificationsTab', () => {
  it('draws a row per kind in order and a column per channel', async () => {
    tab();
    await loaded();
    expect(
      screen.getAllByRole('columnheader').map((h) => h.textContent)
    ).toEqual(['Notice', 'Mac', 'Phone', 'Slack']);
    const rows = screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.getAttribute('data-event'));
    expect(rows).toEqual([...NOTIFY_EVENTS]);
    expect(screen.getByText('Failed production deploy')).toBeTruthy();
    expect(screen.getByText('Gap, idea or devlog draft')).toBeTruthy();
  });

  it('marks the first three rows urgent', async () => {
    tab();
    await loaded();
    const urgent = screen
      .getAllByRole('row')
      .filter((r) => r.querySelector('[data-urgent]'))
      .map((r) => r.getAttribute('data-event'));
    expect(urgent).toEqual(['deploy', 'sentry', 'run_failed']);
  });

  it('shows the stored switches', async () => {
    tab();
    await loaded();
    expect(checked('Failed production deploy', 'Phone')).toBe(true);
    expect(checked('Failed production deploy', 'Mac')).toBe(false);
    expect(checked('PR needs your approval', 'Slack')).toBe(false);
    expect(checked('Failed run or session', 'Slack')).toBe(true);
  });

  it('disables a column no desk has opened, with a hint', async () => {
    tab({
      api: api({
        load: () =>
          Promise.resolve({
            ...SETTINGS,
            devices: { mac: [], phone: ['iphone'] }
          })
      })
    });
    await loaded();
    expect(
      (cell('Failed production deploy', 'Mac') as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (cell('Failed production deploy', 'Phone') as HTMLButtonElement).disabled
    ).toBe(false);
    expect(screen.getByText(/Open the Mac desk once/)).toBeTruthy();
  });

  it('flips at once and saves the change', async () => {
    const save = vi.fn(() => Promise.resolve());
    tab({ api: api({ save }) });
    await loaded();
    fireEvent.click(cell('PR needs your approval', 'Slack'));
    expect(checked('PR needs your approval', 'Slack')).toBe(true);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        { supabaseUrl: CURRENT.supabaseUrl, controlToken: 'tok' },
        { event: 'approval', channel: 'slack', enabled: true }
      )
    );
    expect(checked('PR needs your approval', 'Slack')).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reverts a flip that failed and says why', async () => {
    tab({
      api: api({ save: () => Promise.reject(new Error('Bad token')) })
    });
    await loaded();
    fireEvent.click(cell('PR needs your approval', 'Slack'));
    expect((await screen.findByRole('alert')).textContent).toBe('Bad token');
    expect(checked('PR needs your approval', 'Slack')).toBe(false);
  });

  it('subscribes this phone before its own Phone switch turns on', async () => {
    const order: string[] = [];
    const subscribe = vi.fn(() => {
      order.push('subscribe');
      return Promise.resolve();
    });
    const save = vi.fn(() => {
      order.push('save');
      return Promise.resolve();
    });
    stubDom(true);
    tab({ api: api({ subscribe, save }) });
    await loaded();
    fireEvent.click(cell('Gap, idea or devlog draft', 'Phone'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['subscribe', 'save']);
    expect(subscribe).toHaveBeenCalledWith({
      supabaseUrl: CURRENT.supabaseUrl,
      controlToken: 'tok'
    });
    // Subscribed now: the next kind goes straight to the function
    fireEvent.click(cell('Failed run or session', 'Phone'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('offers to subscribe an unsubscribed phone whose Phone column is already on', async () => {
    const subscribe = vi.fn(() => Promise.resolve());
    stubDom(true);
    tab({ api: api({ subscribe }) });
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Get pushes here' }));
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Get pushes here' })).toBe(
        null
      )
    );
  });

  it('does not subscribe when the phone already is', async () => {
    const subscribe = vi.fn(() => Promise.resolve());
    stubDom(true);
    tab({
      api: api({ subscribe, isSubscribed: () => Promise.resolve(true) })
    });
    await loaded();
    // The subscription check settles
    await act(async () => undefined);
    fireEvent.click(cell('Gap, idea or devlog draft', 'Phone'));
    await waitFor(() =>
      expect(checked('Gap, idea or devlog draft', 'Phone')).toBe(true)
    );
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('reverts and saves nothing when the subscription is refused', async () => {
    const save = vi.fn(() => Promise.resolve());
    stubDom(true);
    tab({
      api: api({
        save,
        subscribe: () => Promise.reject(new Error('Notifications are blocked'))
      })
    });
    await loaded();
    fireEvent.click(cell('Gap, idea or devlog draft', 'Phone'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Notifications are blocked'
    );
    expect(checked('Gap, idea or devlog draft', 'Phone')).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('never subscribes for another column', async () => {
    const subscribe = vi.fn(() => Promise.resolve());
    const save = vi.fn(() => Promise.resolve());
    tab({ api: api({ subscribe, save }) });
    await loaded();
    fireEvent.click(cell('Gap, idea or devlog draft', 'Slack'));
    fireEvent.click(cell('Gap, idea or devlog draft', 'Mac'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('is the Mac in the Tauri app: it loads as mac and sets the phone column without subscribing', async () => {
    const load = vi.fn(() => Promise.resolve(SETTINGS));
    const subscribe = vi.fn(() => Promise.resolve());
    const save = vi.fn(() => Promise.resolve());
    tab({ api: api({ support: () => 'tauri', load, subscribe, save }) });
    await loaded();
    expect(load).toHaveBeenCalledWith(
      { supabaseUrl: CURRENT.supabaseUrl, controlToken: 'tok' },
      'mac'
    );
    fireEvent.click(cell('Gap, idea or devlog draft', 'Phone'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('asks macOS before a Mac cell turns on in the Tauri app, then saves', async () => {
    const order: string[] = [];
    const macPermission = vi.fn(() => {
      order.push('permission');
      return Promise.resolve(true);
    });
    const save = vi.fn(() => {
      order.push('save');
      return Promise.resolve();
    });
    tab({ api: api({ support: () => 'tauri', macPermission, save }) });
    await loaded();
    fireEvent.click(cell('Failed production deploy', 'Mac'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['permission', 'save']);
    expect(save).toHaveBeenCalledWith(
      { supabaseUrl: CURRENT.supabaseUrl, controlToken: 'tok' },
      { event: 'deploy', channel: 'mac', enabled: true }
    );
    expect(checked('Failed production deploy', 'Mac')).toBe(true);
  });

  it('reverts a Mac cell and saves nothing when macOS refuses', async () => {
    const save = vi.fn(() => Promise.resolve());
    tab({
      api: api({
        support: () => 'tauri',
        macPermission: () => Promise.resolve(false),
        save
      })
    });
    await loaded();
    fireEvent.click(cell('Failed production deploy', 'Mac'));
    expect((await screen.findByRole('alert')).textContent).toBe(MAC_REFUSED);
    expect(checked('Failed production deploy', 'Mac')).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not ask macOS when a Mac cell turns off', async () => {
    const macPermission = vi.fn(() => Promise.resolve(true));
    const save = vi.fn(() => Promise.resolve());
    tab({
      api: api({
        support: () => 'tauri',
        macPermission,
        save,
        load: () =>
          Promise.resolve({
            ...SETTINGS,
            matrix: {
              ...MATRIX,
              deploy: { ...MATRIX.deploy, mac: true }
            }
          })
      })
    });
    await loaded();
    expect(checked('Failed production deploy', 'Mac')).toBe(true);
    fireEvent.click(cell('Failed production deploy', 'Mac'));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(expect.anything(), {
        event: 'deploy',
        channel: 'mac',
        enabled: false
      })
    );
    expect(macPermission).not.toHaveBeenCalled();
  });

  it('does not ask macOS outside the Tauri app', async () => {
    const macPermission = vi.fn(() => Promise.resolve(true));
    const save = vi.fn(() => Promise.resolve());
    tab({ api: api({ macPermission, save }) });
    await loaded();
    fireEvent.click(cell('Failed production deploy', 'Mac'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(macPermission).not.toHaveBeenCalled();
  });

  it('loads as the phone on a touch screen', async () => {
    const load = vi.fn(() => Promise.resolve(SETTINGS));
    stubDom(true);
    tab({ api: api({ load }) });
    await loaded();
    expect(load.mock.calls[0]?.[1]).toBe('phone');
  });

  it('registers nothing in a desktop browser and never subscribes for its Phone switch', async () => {
    const load = vi.fn(() => Promise.resolve(SETTINGS));
    const subscribe = vi.fn(() => Promise.resolve());
    const save = vi.fn(() => Promise.resolve());
    tab({ api: api({ load, subscribe, save }) });
    await loaded();
    expect(load.mock.calls[0]?.[1]).toBeUndefined();
    fireEvent.click(cell('Gap, idea or devlog draft', 'Phone'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('asks for the Home Screen on an iPhone tab and still sets the phone column', async () => {
    tab({ api: api({ support: () => 'ios-home-screen' }) });
    await loaded();
    expect(screen.getByText(/Add the desk to your Home Screen/)).toBeTruthy();
    expect(
      (cell('Failed production deploy', 'Phone') as HTMLButtonElement).disabled
    ).toBe(false);
    expect(
      (cell('Failed production deploy', 'Slack') as HTMLButtonElement).disabled
    ).toBe(false);
  });

  it('needs the control token and loads nothing without it', () => {
    const load = vi.fn(() => Promise.resolve(SETTINGS));
    tab({ current: { ...CURRENT, controlToken: '' }, api: api({ load }) });
    expect(screen.getByText(/Needs the desk control token/)).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    for (const s of screen.getAllByRole('switch', {
      name: /^(?!Mute Slack)/
    }))
      expect((s as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows why the settings did not load', async () => {
    tab({ api: api({ load: () => Promise.reject(new Error('HTTP 500')) }) });
    expect((await screen.findByRole('alert')).textContent).toBe('HTTP 500');
  });

  describe('Mute Slack', () => {
    it('turns the mute on and off through the control', async () => {
      const onChange = vi.fn();
      const view = tab({ mute: mute({ onChange }) });
      await loaded();
      fireEvent.click(screen.getByRole('switch', { name: 'Mute Slack' }));
      expect(onChange).toHaveBeenCalledWith(true);
      view.unmount();
      const off = vi.fn();
      tab({ mute: mute({ until: '08:00', onChange: off }) });
      await loaded();
      const on = screen.getByRole('switch', { name: 'Mute Slack' });
      expect(on.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(on);
      expect(off).toHaveBeenCalledWith(false);
    });

    const muteSwitch = () => screen.getByRole('switch', { name: 'Mute Slack' });

    it('shows the mute just sent until the host reports it', async () => {
      const onChange = vi.fn();
      const view = tab({ mute: mute({ onChange }) });
      await loaded();
      fireEvent.click(muteSwitch());
      expect(muteSwitch().getAttribute('aria-checked')).toBe('true');
      // The command is on its way, the host has not reported yet
      view.rerender(
        <NotificationsTab
          current={CURRENT}
          mute={mute({ onChange, view: { state: 'pending', kind: 'notify' } })}
          api={api()}
        />
      );
      expect(muteSwitch().getAttribute('aria-checked')).toBe('true');
      view.rerender(
        <NotificationsTab
          current={CURRENT}
          mute={mute({ onChange, until: '08:00' })}
          api={api()}
        />
      );
      expect(muteSwitch().getAttribute('aria-checked')).toBe('true');
      // The draft is gone: a later report that lifts the mute shows off
      view.rerender(
        <NotificationsTab
          current={CURRENT}
          mute={mute({ onChange })}
          api={api()}
        />
      );
      expect(muteSwitch().getAttribute('aria-checked')).toBe('false');
    });

    it('drops the mute just sent and shows the refusal when the command is refused', async () => {
      const onChange = vi.fn();
      const view = tab({ mute: mute({ onChange }) });
      await loaded();
      fireEvent.click(muteSwitch());
      expect(muteSwitch().getAttribute('aria-checked')).toBe('true');
      view.rerender(
        <NotificationsTab
          current={CURRENT}
          mute={mute({
            onChange,
            view: { state: 'refused', kind: 'notify', note: 'host said no' }
          })}
          api={api()}
        />
      );
      expect(muteSwitch().getAttribute('aria-checked')).toBe('false');
      expect(screen.getByText('host said no')).toBeTruthy();
    });

    it('says until when, and that urgent notices still post', async () => {
      tab({ mute: mute({ until: '08:00' }) });
      await loaded();
      expect(screen.getByText('Muted until 08:00.')).toBeTruthy();
      expect(screen.getByText(/Urgent notices still post/)).toBeTruthy();
    });

    it('is held while the host reports no level, or a command is in flight', async () => {
      tab({ mute: mute({ blocked: 'The host reports no Slack level yet.' }) });
      await loaded();
      expect(
        screen.getByText('The host reports no Slack level yet.')
      ).toBeTruthy();
      expect(
        (
          screen.getByRole('switch', {
            name: 'Mute Slack'
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
    });

    it('is held and explained while a notify is pending', async () => {
      tab({
        mute: mute({ view: { state: 'pending', kind: 'notify' } })
      });
      await loaded();
      expect(
        (
          screen.getByRole('switch', {
            name: 'Mute Slack'
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
      expect(screen.getByText('pending…')).toBeTruthy();
    });

    it('needs the control token', async () => {
      tab({ mute: null });
      await loaded();
      expect(
        (
          screen.getByRole('switch', {
            name: 'Mute Slack'
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
      expect(screen.getByText('Needs the desk control token.')).toBeTruthy();
    });
  });
});
