// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }));

const {
  PushError,
  base64UrlToBytes,
  isSubscribed,
  loadNotifySettings,
  parseNotifySettings,
  pushSupport,
  saveNotifySetting,
  subscribe
} = await import('./push');

type Env = Parameters<typeof pushSupport>[0];

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const CHROME =
  'Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile Safari/537.36';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15';

const env = (o: Partial<NonNullable<Env>> = {}): NonNullable<Env> => ({
  tauri: false,
  userAgent: CHROME,
  touchPoints: 0,
  standalone: false,
  serviceWorker: true,
  pushManager: true,
  ...o
});

describe('pushSupport', () => {
  it.each([
    ['a browser with push', env(), 'ok'],
    ['the Tauri app', env({ tauri: true }), 'tauri'],
    [
      'a browser without a worker',
      env({ serviceWorker: false }),
      'unsupported'
    ],
    [
      'a browser without PushManager',
      env({ pushManager: false }),
      'unsupported'
    ],
    [
      'an iPhone tab',
      env({ userAgent: IPHONE, pushManager: false }),
      'ios-home-screen'
    ],
    [
      'an iPhone tab that has push',
      env({ userAgent: IPHONE }),
      'ios-home-screen'
    ],
    [
      'an iPhone Home Screen app',
      env({ userAgent: IPHONE, standalone: true }),
      'ok'
    ],
    [
      'an iPad tab that says Macintosh',
      env({ userAgent: MAC, touchPoints: 5 }),
      'ios-home-screen'
    ],
    ['Safari on a Mac', env({ userAgent: MAC }), 'ok'],
    [
      'Tauri on an iPhone user agent',
      env({ tauri: true, userAgent: IPHONE }),
      'tauri'
    ]
  ] as const)('is %s -> %s', (_name, input, expected) => {
    expect(pushSupport(input)).toBe(expected);
  });
});

describe('base64UrlToBytes', () => {
  it('decodes the url alphabet without padding', () => {
    // 0xfb 0xff 0xbf is "-_-_" in base64url, "+/+/" in base64
    expect(Array.from(base64UrlToBytes('-_-_'))).toEqual([251, 255, 191]);
    expect(Array.from(base64UrlToBytes('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(base64UrlToBytes('AQI'))).toEqual([1, 2]);
  });
});

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const fakeSub = (endpoint = 'https://push.example/abc') => ({
  endpoint,
  toJSON: () => ({ endpoint, keys: { p256dh: 'P', auth: 'A' } }),
  unsubscribe: vi.fn(() => Promise.resolve(true))
});

const fakeReg = (existing: ReturnType<typeof fakeSub> | null) => {
  const created = fakeSub();
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(existing)),
    subscribe: vi.fn(() => Promise.resolve(created))
  };
  return {
    created,
    pushManager,
    registration: () =>
      Promise.resolve({ pushManager } as unknown as ServiceWorkerRegistration)
  };
};

const target = { supabaseUrl: 'https://p.supabase.co/', controlToken: 'tok' };

describe('subscribe', () => {
  it('asks, fetches the key, subscribes the browser and posts it', async () => {
    const reg = fakeReg(null);
    const send = vi.fn((url: string) =>
      url.endsWith('/key') ? reply({ key: 'AQID' }) : reply({ ok: true })
    );
    await subscribe({
      ...target,
      fetch: send as unknown as typeof fetch,
      registration: reg.registration,
      requestPermission: () => Promise.resolve('granted')
    });
    expect(reg.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3])
    });
    const [url, init] = send.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe('https://p.supabase.co/functions/v1/desk-push/subscribe');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer tok'
    );
    expect(JSON.parse(init.body as string)).toEqual({
      endpoint: 'https://push.example/abc',
      keys: { p256dh: 'P', auth: 'A' }
    });
  });

  it('stops at a denied permission before any request', async () => {
    const send = vi.fn();
    const reg = fakeReg(null);
    await expect(
      subscribe({
        ...target,
        fetch: send as unknown as typeof fetch,
        registration: reg.registration,
        requestPermission: () => Promise.resolve('denied')
      })
    ).rejects.toMatchObject({ code: 'denied' });
    expect(send).not.toHaveBeenCalled();
    expect(reg.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('drops the new subscription when the function refuses it', async () => {
    const reg = fakeReg(null);
    const send = vi.fn((url: string) =>
      url.endsWith('/key')
        ? reply({ key: 'AQID' })
        : reply({ error: 'nope' }, 500)
    );
    await expect(
      subscribe({
        ...target,
        fetch: send as unknown as typeof fetch,
        registration: reg.registration,
        requestPermission: () => Promise.resolve('granted')
      })
    ).rejects.toThrow('nope');
    expect(reg.created.unsubscribe).toHaveBeenCalled();
  });

  it('reuses a subscription the browser already holds', async () => {
    const held = fakeSub('https://push.example/held');
    const reg = fakeReg(held);
    const send = vi.fn((url: string) =>
      url.endsWith('/key') ? reply({ key: 'AQID' }) : reply({ ok: true })
    );
    await subscribe({
      ...target,
      fetch: send as unknown as typeof fetch,
      registration: reg.registration,
      requestPermission: () => Promise.resolve('granted')
    });
    expect(reg.pushManager.subscribe).not.toHaveBeenCalled();
    const [, init] = send.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).endpoint).toBe(
      'https://push.example/held'
    );
  });

  it('reports a network failure as a request error', async () => {
    const reg = fakeReg(null);
    await expect(
      subscribe({
        ...target,
        fetch: (() => Promise.reject(new Error('offline'))) as typeof fetch,
        registration: reg.registration,
        requestPermission: () => Promise.resolve('granted')
      })
    ).rejects.toBeInstanceOf(PushError);
  });
});

describe('isSubscribed', () => {
  const regOf = (sub: unknown) =>
    Promise.resolve({
      pushManager: { getSubscription: () => Promise.resolve(sub) }
    } as unknown as ServiceWorkerRegistration);

  it('is true with a subscription and the permission', async () => {
    expect(
      await isSubscribed(
        () => regOf(fakeSub()),
        () => 'granted'
      )
    ).toBe(true);
  });

  it('is false without the permission, a worker or a subscription', async () => {
    expect(
      await isSubscribed(
        () => regOf(fakeSub()),
        () => 'denied'
      )
    ).toBe(false);
    expect(
      await isSubscribed(
        () => Promise.resolve(undefined),
        () => 'granted'
      )
    ).toBe(false);
    expect(
      await isSubscribed(
        () => regOf(null),
        () => 'granted'
      )
    ).toBe(false);
  });
});

const WIRE = {
  device: 'iphone',
  devices: { mac: ['mac-studio'], phone: ['iphone'] },
  matrix: {
    deploy: { mac: false, phone: true, slack: true },
    sentry: { mac: false, phone: true, slack: true },
    run_failed: { mac: false, phone: false, slack: true },
    approval: { mac: false, phone: true, slack: false },
    parked: { mac: false, phone: true, slack: false },
    waiting: { mac: false, phone: false, slack: false }
  }
};

describe('parseNotifySettings', () => {
  it('reads the matrix and the devices', () => {
    expect(parseNotifySettings(WIRE)).toEqual({
      devices: WIRE.devices,
      matrix: WIRE.matrix
    });
  });

  it.each([
    ['not an object', null],
    ['no matrix', { devices: WIRE.devices }],
    ['no devices', { matrix: WIRE.matrix }],
    [
      'a missing kind',
      { ...WIRE, matrix: { ...WIRE.matrix, waiting: undefined } }
    ],
    [
      'a switch that is no boolean',
      {
        ...WIRE,
        matrix: { ...WIRE.matrix, deploy: { mac: 1, phone: true, slack: true } }
      }
    ],
    ['a device that is no name', { ...WIRE, devices: { mac: [1], phone: [] } }]
  ])('refuses %s', (_name, body) => {
    expect(() => parseNotifySettings(body)).toThrow(PushError);
  });
});

describe('loadNotifySettings', () => {
  it('gets the settings as this desk with its token', async () => {
    const send = vi.fn(() => reply(WIRE));
    const got = await loadNotifySettings(
      { ...target, fetch: send as unknown as typeof fetch },
      'mac'
    );
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://p.supabase.co/functions/v1/desk-push/settings?as=mac'
    );
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({ Authorization: 'Bearer tok' });
    expect(got.matrix.deploy.slack).toBe(true);
  });

  it('asks without as when the desk is neither', async () => {
    const send = vi.fn(() => reply(WIRE));
    await loadNotifySettings({
      ...target,
      fetch: send as unknown as typeof fetch
    });
    const [url] = send.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://p.supabase.co/functions/v1/desk-push/settings');
  });

  it('says what the function refused with', async () => {
    await expect(
      loadNotifySettings(
        {
          ...target,
          fetch: (() =>
            reply({ error: 'Bad token' }, 500)) as unknown as typeof fetch
        },
        'phone'
      )
    ).rejects.toThrow('Bad token');
  });
});

describe('saveNotifySetting', () => {
  it('posts the switch', async () => {
    const send = vi.fn(() => reply({ ok: true }));
    await saveNotifySetting(
      { ...target, fetch: send as unknown as typeof fetch },
      { event: 'approval', channel: 'phone', enabled: true }
    );
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://p.supabase.co/functions/v1/desk-push/settings');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      event: 'approval',
      channel: 'phone',
      enabled: true
    });
  });

  it('says a channel without a desk has none yet', async () => {
    await expect(
      saveNotifySetting(
        {
          ...target,
          fetch: (() =>
            reply(
              { error: 'No phone desk has opened the settings yet' },
              409
            )) as unknown as typeof fetch
        },
        { event: 'approval', channel: 'phone', enabled: true }
      )
    ).rejects.toThrow('No phone desk has opened');
  });
});
