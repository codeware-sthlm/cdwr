// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  isTauri,
  tauriFetch,
  tauriOpenUrl,
  tauriLoad,
  tauriStore,
  isPermissionGranted,
  requestPermission,
  sendNotification
} = vi.hoisted(() => {
  const tauriStore = {
    get: vi.fn(() => Promise.resolve('from-tauri')),
    set: vi.fn(() => Promise.resolve()),
    save: vi.fn(() => Promise.resolve())
  };
  return {
    isTauri: vi.fn(() => false),
    tauriFetch: vi.fn(() => Promise.resolve(new Response('tauri'))),
    tauriOpenUrl: vi.fn(() => Promise.resolve()),
    tauriLoad: vi.fn(() => Promise.resolve(tauriStore)),
    tauriStore,
    isPermissionGranted: vi.fn((): Promise<boolean> => Promise.resolve(true)),
    requestPermission: vi.fn((): Promise<string> => Promise.resolve('granted')),
    sendNotification: vi.fn((_notice: { title: string; body: string }) => {
      // Fire and forget, as the plugin
    })
  };
});

vi.mock('@tauri-apps/api/core', () => ({ isTauri }));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted,
  requestPermission,
  sendNotification
}));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: tauriFetch }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: tauriOpenUrl }));
vi.mock('@tauri-apps/plugin-store', () => ({ load: tauriLoad }));

const { platform } = await import('./platform');

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  isTauri.mockReturnValue(false);
});

describe('platform in a browser', () => {
  it('fetches with the global fetch', async () => {
    const globalFetch = vi.fn(() => Promise.resolve(new Response('web')));
    vi.stubGlobal('fetch', globalFetch);
    const response = await platform.fetch('https://api.linear.app/graphql');
    expect(await response.text()).toBe('web');
    expect(globalFetch).toHaveBeenCalledOnce();
    expect(tauriFetch).not.toHaveBeenCalled();
  });

  it('opens links in a new tab without an opener', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await platform.openUrl('https://example.com');
    expect(open).toHaveBeenCalledWith(
      'https://example.com',
      '_blank',
      'noopener'
    );
    expect(tauriOpenUrl).not.toHaveBeenCalled();
  });

  it('keeps settings in localStorage across a reload', async () => {
    const first = await platform.settingsStore();
    await first.set('linearKey', 'lin_api_abc');
    await first.save();
    const second = await platform.settingsStore();
    expect(await second.get('linearKey')).toBe('lin_api_abc');
    expect(localStorage.getItem('desk:linearKey')).toBe('"lin_api_abc"');
    expect(await second.get('missing')).toBeUndefined();
    expect(tauriLoad).not.toHaveBeenCalled();
  });

  it('answers false to every notifier call and never loads the plugin', async () => {
    expect(await platform.notifier.permission()).toBe(false);
    expect(await platform.notifier.request()).toBe(false);
    expect(
      await platform.notifier.send({ title: 'CDWR Desk', body: 'x' })
    ).toBe(false);
    expect(isPermissionGranted).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('falls back to memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const store = await platform.settingsStore();
    expect(await store.get('linearKey')).toBeUndefined();
    await store.set('linearKey', 'lin_api_abc');
    await store.save();
    expect(await store.get('linearKey')).toBe('lin_api_abc');
  });
});

describe('platform in Tauri', () => {
  beforeEach(() => {
    isTauri.mockReturnValue(true);
  });

  it('fetches through the http plugin', async () => {
    const response = await platform.fetch('https://api.linear.app/graphql');
    expect(await response.text()).toBe('tauri');
    expect(tauriFetch).toHaveBeenCalledOnce();
  });

  it('opens links through the opener plugin', async () => {
    const open = vi.spyOn(window, 'open');
    await platform.openUrl('https://example.com');
    expect(tauriOpenUrl).toHaveBeenCalledWith('https://example.com');
    expect(open).not.toHaveBeenCalled();
  });

  it('reads the notification permission from the plugin', async () => {
    expect(await platform.notifier.permission()).toBe(true);
    isPermissionGranted.mockResolvedValueOnce(false);
    expect(await platform.notifier.permission()).toBe(false);
  });

  it('is granted only when the request answers granted', async () => {
    expect(await platform.notifier.request()).toBe(true);
    requestPermission.mockResolvedValueOnce('denied');
    expect(await platform.notifier.request()).toBe(false);
  });

  it('sends a notification through the plugin', async () => {
    const notice = { title: 'CDWR Desk', body: 'Deploy failed' };
    expect(await platform.notifier.send(notice)).toBe(true);
    expect(sendNotification).toHaveBeenCalledWith(notice);
  });

  it('stores settings through the store plugin', async () => {
    const store = await platform.settingsStore();
    expect(tauriLoad).toHaveBeenCalledWith('settings.json', {
      autoSave: false
    });
    expect(await store.get('linearKey')).toBe('from-tauri');
    await store.set('linearKey', 'x');
    await store.save();
    expect(tauriStore.set).toHaveBeenCalledWith('linearKey', 'x');
    expect(tauriStore.save).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(0);
  });
});
