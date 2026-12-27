import { sha256 } from '../_shared/device';
import { base64urlEncode } from '../_shared/webpush';

import {
  type DueNotice,
  buildPayload,
  createHandler,
  parseSubscription
} from './handler';

const NOW = Date.parse('2026-12-25T10:00:00Z');
const TOKEN = 'phone-token';
const SERVICE = 'service';
const BASE = 'https://x.supabase.co/rest/v1';
// The RFC 8291 user agent key and auth secret: real P-256 point and 16 bytes
const P256DH =
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/one';
const OTHER = 'https://fcm.googleapis.com/fcm/send/two';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

let vapid: { publicKey: string; privateKey: string };

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  vapid = {
    publicKey: base64urlEncode(
      new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
    ),
    privateKey: jwk.d as string
  };
});

const notice = (over: Partial<DueNotice> = {}): DueNotice => ({
  id: 'nuc:1',
  at: '2026-12-25T09:50:00Z',
  push: 'approval',
  ticket: 'COD-9',
  text: '*cdwr* `COD-9`: PR 12 waits on you',
  ...over
});

type Options = {
  tokens?: string | undefined;
  serviceKey?: string | undefined;
  /** the keys `/send` accepts; the service key alone by default */
  acceptedKeys?: string[];
  vapid?: boolean;
  due?: unknown[];
  subscriptions?: unknown[];
  /** the status each push service answers with, by endpoint; 201 by default */
  pushStatus?: Record<string, number>;
  /** a status to fail the REST writes with */
  writeStatus?: number;
  /** the ids a concurrent send has not already claimed; all by default */
  claimable?: string[];
};

const setup = async (options: Options = {}) => {
  const tokens =
    'tokens' in options
      ? options.tokens
      : JSON.stringify({ phone: await sha256(TOKEN) });
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => {
      if (!url.startsWith(BASE)) {
        const status = options.pushStatus?.[url] ?? 201;
        return new Response(null, { status });
      }
      const path = url.slice(BASE.length + 1);
      if (init.method === 'GET' && path.startsWith('notices?'))
        return json(options.due ?? []);
      if (init.method === 'GET' && path.startsWith('push_subscriptions?'))
        return json(
          options.subscriptions ?? [
            { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH }
          ]
        );
      if (init.method === 'PATCH' && path.startsWith('notices?')) {
        if (options.writeStatus)
          return new Response(null, { status: options.writeStatus });
        const ids = [...decodeURIComponent(path).matchAll(/"([^"]+)"/g)].map(
          (m) => m[1]
        );
        return json(
          ids
            .filter(
              (id) => !options.claimable || options.claimable.includes(id)
            )
            .map((id) => ({ id }))
        );
      }
      return new Response(null, { status: options.writeStatus ?? 204 });
    }
  );
  const log = vi.fn();
  const withVapid = options.vapid !== false;
  const handle = createHandler({
    tokens,
    supabaseUrl: 'https://x.supabase.co/',
    serviceKey: 'serviceKey' in options ? options.serviceKey : SERVICE,
    acceptedKeys: options.acceptedKeys ?? [SERVICE],
    vapidPublicKey: withVapid ? vapid.publicKey : undefined,
    vapidPrivateKey: withVapid ? vapid.privateKey : undefined,
    vapidSubject: withVapid ? 'mailto:ops@example.com' : undefined,
    fetch,
    now: () => NOW,
    log
  });
  const rest = (method: string) =>
    fetch.mock.calls.filter(
      ([url, init]) => url.startsWith(BASE) && init.method === method
    );
  const pushes = () =>
    fetch.mock.calls.filter(([url]) => !url.startsWith(BASE));
  return { fetch, log, handle, rest, pushes };
};

const call = (
  route: string,
  {
    method = 'POST',
    token = TOKEN,
    body
  }: { method?: string; token?: string | null; body?: unknown } = {}
) =>
  new Request(`https://x.supabase.co/functions/v1/desk-push/${route}`, {
    method,
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
    body:
      method === 'POST' || method === 'PUT'
        ? typeof body === 'string'
          ? body
          : JSON.stringify(body ?? {})
        : undefined
  });

const subscription = {
  endpoint: ENDPOINT,
  keys: { p256dh: P256DH, auth: AUTH }
};

describe('buildPayload', () => {
  it('titles by kind and links approval and parked to their ticket', () => {
    expect(buildPayload(notice())).toEqual({
      title: 'Approve now',
      body: 'PR 12 waits on you',
      url: '#/home?item=COD-9',
      tag: 'approval:COD-9'
    });
    expect(buildPayload(notice({ push: 'parked' })).title).toBe(
      'Waiting on you'
    );
    expect(buildPayload(notice({ push: 'parked' })).url).toBe(
      '#/home?item=COD-9'
    );
  });

  it('sends deploy and sentry to the home page, tagged by id without a ticket', () => {
    expect(buildPayload(notice({ push: 'deploy', ticket: null }))).toEqual({
      title: 'Deploy failed',
      body: 'PR 12 waits on you',
      url: '#/home',
      tag: 'deploy:nuc:1'
    });
    expect(buildPayload(notice({ push: 'sentry' })).title).toBe(
      'New Sentry issue'
    );
    expect(buildPayload(notice({ push: 'sentry' })).url).toBe('#/home');
  });

  it('keeps a ticket that is not a COD id out of the url', () => {
    expect(buildPayload(notice({ ticket: 'x#y' })).url).toBe('#/home');
  });

  it('strips a leading project, with or without a branch, and cuts to 240', () => {
    expect(buildPayload(notice({ text: '*cdwr*: plain' })).body).toBe('plain');
    expect(buildPayload(notice({ text: 'no prefix: kept' })).body).toBe(
      'no prefix: kept'
    );
    expect(buildPayload(notice({ text: 'x'.repeat(500) })).body).toHaveLength(
      240
    );
  });
});

describe('parseSubscription', () => {
  it('takes a browser subscription', () => {
    expect(parseSubscription(subscription)).toEqual({
      endpoint: ENDPOINT,
      p256dh: P256DH,
      auth: AUTH
    });
  });

  it.each([
    'https://updates.push.services.mozilla.com/wpush/v2/a',
    'https://web.push.apple.com/a',
    'https://wns2.notify.windows.com/a'
  ])('takes the push service %s', (endpoint) => {
    expect(parseSubscription({ ...subscription, endpoint })).toMatchObject({
      endpoint
    });
  });

  it.each([
    ['an unknown host', { ...subscription, endpoint: 'https://x.net/a' }],
    [
      'a lookalike host',
      { ...subscription, endpoint: 'https://evilfcm.googleapis.com/a' }
    ],
    [
      'a suffix without the dot',
      { ...subscription, endpoint: 'https://evilpush.apple.com/a' }
    ],
    ['http endpoint', { ...subscription, endpoint: 'http://x.net/a' }],
    ['no endpoint', { keys: subscription.keys }],
    [
      'long endpoint',
      { ...subscription, endpoint: `https://x.net/${'a'.repeat(1024)}` }
    ],
    ['no keys', { endpoint: ENDPOINT }],
    [
      'short p256dh',
      { endpoint: ENDPOINT, keys: { p256dh: 'AAAA', auth: AUTH } }
    ],
    ['bad auth', { endpoint: ENDPOINT, keys: { p256dh: P256DH, auth: 'x' } }],
    [
      'not base64url',
      { endpoint: ENDPOINT, keys: { p256dh: '+/==', auth: AUTH } }
    ]
  ])('refuses %s', (_name, payload) => {
    expect(typeof parseSubscription(payload)).toBe('string');
  });
});

describe('routes', () => {
  it('answers a preflight', async () => {
    const { handle } = await setup();
    const res = await handle(call('subscribe', { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('gives the public key without a token', async () => {
    const { handle } = await setup();
    const res = await handle(call('key', { method: 'GET', token: null }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: vapid.publicKey });
  });

  it('answers 503 for the key when it is unset', async () => {
    const { handle } = await setup({ vapid: false });
    expect((await handle(call('key', { method: 'GET' }))).status).toBe(503);
  });

  it('answers 404 for an unknown route and 405 for the wrong method', async () => {
    const { handle } = await setup();
    expect((await handle(call('other'))).status).toBe(404);
    expect((await handle(call('subscribe', { method: 'GET' }))).status).toBe(
      405
    );
    expect((await handle(call('key'))).status).toBe(405);
  });
});

describe('subscribe', () => {
  it('upserts the subscription with its device', async () => {
    const { handle, rest } = await setup();
    const res = await handle(call('subscribe', { body: subscription }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [[url, init]] = rest('POST');
    expect(url).toBe(`${BASE}/push_subscriptions?on_conflict=endpoint`);
    expect((init.headers as Record<string, string>)['Prefer']).toContain(
      'resolution=merge-duplicates'
    );
    expect(JSON.parse(init.body as string)).toEqual({
      endpoint: ENDPOINT,
      p256dh: P256DH,
      auth: AUTH,
      device: 'phone'
    });
  });

  it('refuses a bad token with 401 and writes nothing', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      call('subscribe', { token: 'wrong', body: subscription })
    );
    expect(res.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a missing token', async () => {
    const { handle } = await setup();
    expect(
      (await handle(call('subscribe', { token: null, body: subscription })))
        .status
    ).toBe(401);
  });

  it('refuses a malformed body with 400', async () => {
    const { handle, fetch } = await setup();
    expect(
      (
        await handle(
          call('subscribe', { body: { endpoint: 'http://x.net', keys: {} } })
        )
      ).status
    ).toBe(400);
    expect((await handle(call('subscribe', { body: 'nope' }))).status).toBe(
      400
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 500 when the write fails', async () => {
    const { handle } = await setup({ writeStatus: 500 });
    expect(
      (await handle(call('subscribe', { body: subscription }))).status
    ).toBe(500);
  });

  it('answers 500 when not configured', async () => {
    const { handle } = await setup({ tokens: undefined });
    expect(
      (await handle(call('subscribe', { body: subscription }))).status
    ).toBe(500);
  });
});

describe('unsubscribe', () => {
  it("deletes the endpoint's row only when this device owns it", async () => {
    const { handle, rest } = await setup();
    const res = await handle(
      call('unsubscribe', { body: { endpoint: ENDPOINT } })
    );
    expect(res.status).toBe(200);
    const [[url]] = rest('DELETE');
    expect(url).toBe(
      `${BASE}/push_subscriptions?endpoint=eq.${encodeURIComponent(ENDPOINT)}&device=eq.phone`
    );
  });

  it('needs a token and an endpoint', async () => {
    const { handle } = await setup();
    expect(
      (
        await handle(
          call('unsubscribe', { token: 'wrong', body: { endpoint: ENDPOINT } })
        )
      ).status
    ).toBe(401);
    expect((await handle(call('unsubscribe', { body: {} }))).status).toBe(400);
  });
});

describe('send', () => {
  it('refuses anything but an accepted key', async () => {
    const { handle, fetch } = await setup();
    expect((await handle(call('send', { token: 'wrong' }))).status).toBe(401);
    expect((await handle(call('send', { token: TOKEN }))).status).toBe(401);
    expect((await handle(call('send', { token: null }))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  // The NUC sends with its own named secret key, never the `default` the function calls REST with
  it('takes any accepted key, a named non-default one included', async () => {
    const { handle, fetch } = await setup({
      acceptedKeys: [SERVICE, 'sb_secret_nuc']
    });
    expect(
      (await handle(call('send', { token: 'sb_secret_other' }))).status
    ).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    const res = await handle(call('send', { token: 'sb_secret_nuc' }));
    expect(res.status).toBe(200);
    // It reads the due notices with the function's own key, not the caller's
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain(`${BASE}/notices?`);
    expect(new Headers(init.headers).get('apikey')).toBe(SERVICE);
  });

  it('refuses every key when none is accepted', async () => {
    const { handle, fetch } = await setup({ acceptedKeys: [] });
    expect((await handle(call('send', { token: SERVICE }))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 503 when the VAPID secrets are missing', async () => {
    const { handle } = await setup({ vapid: false });
    expect((await handle(call('send', { token: SERVICE }))).status).toBe(503);
  });

  it('selects the notices due in the last hour, oldest first', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(call('send', { token: SERVICE }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pushed: 0, sent: 0, pruned: 0 });
    const [url, init] = fetch.mock.calls[0];
    expect(init.method).toBe('GET');
    expect(url).toBe(
      `${BASE}/notices?select=id,at,push,ticket,text&push=not.is.null&pushed_at=is.null&at=gte.2026-12-25T09:00:00.000Z&order=at.asc&limit=50`
    );
    // Nothing due: no subscriptions read, nothing marked
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('pushes each notice to each subscription and marks the rows', async () => {
    const { handle, rest, pushes } = await setup({
      due: [notice(), notice({ id: 'nuc:2', push: 'deploy', ticket: null })],
      subscriptions: [
        { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH },
        { endpoint: OTHER, p256dh: P256DH, auth: AUTH }
      ]
    });
    const res = await handle(call('send', { token: SERVICE }));
    expect(await res.json()).toEqual({ pushed: 2, sent: 4, pruned: 0 });
    expect(pushes()).toHaveLength(4);
    const [url, init] = pushes()[0];
    expect(url).toBe(ENDPOINT);
    expect((init.headers as Record<string, string>)['Content-Encoding']).toBe(
      'aes128gcm'
    );

    const patches = rest('PATCH');
    const marks = patches.filter(([u]) => u.includes('notices?'));
    expect(marks).toHaveLength(1);
    expect(decodeURIComponent(marks[0][0])).toBe(
      `${BASE}/notices?id=in.("nuc:1","nuc:2")&pushed_at=is.null&select=id`
    );
    expect(marks[0][1].headers).toMatchObject({
      Prefer: 'return=representation'
    });
    expect(JSON.parse(marks[0][1].body as string)).toEqual({
      pushed_at: '2026-12-25T10:00:00.000Z'
    });
    const oks = patches.filter(([u]) => u.includes('push_subscriptions?'));
    expect(oks.map(([u]) => u)).toEqual([
      `${BASE}/push_subscriptions?endpoint=eq.${encodeURIComponent(ENDPOINT)}`,
      `${BASE}/push_subscriptions?endpoint=eq.${encodeURIComponent(OTHER)}`
    ]);
    expect(JSON.parse(oks[0][1].body as string)).toEqual({
      last_ok_at: '2026-12-25T10:00:00.000Z'
    });
  });

  it('prunes a subscription the push service no longer knows', async () => {
    const { handle, rest, pushes } = await setup({
      due: [notice(), notice({ id: 'nuc:2' })],
      subscriptions: [
        { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH },
        { endpoint: OTHER, p256dh: P256DH, auth: AUTH }
      ],
      pushStatus: { [ENDPOINT]: 410 }
    });
    const res = await handle(call('send', { token: SERVICE }));
    expect(await res.json()).toEqual({ pushed: 2, sent: 2, pruned: 1 });
    // The gone endpoint is tried once, not again for the second notice
    expect(pushes().filter(([u]) => u === ENDPOINT)).toHaveLength(1);
    expect(rest('DELETE').map(([u]) => u)).toEqual([
      `${BASE}/push_subscriptions?endpoint=eq.${encodeURIComponent(ENDPOINT)}`
    ]);
  });

  it('prunes on 404 too and keeps the subscription on other failures', async () => {
    const { handle, rest } = await setup({
      due: [notice()],
      subscriptions: [
        { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH },
        { endpoint: OTHER, p256dh: P256DH, auth: AUTH }
      ],
      pushStatus: { [ENDPOINT]: 404, [OTHER]: 500 }
    });
    const res = await handle(call('send', { token: SERVICE }));
    expect(await res.json()).toEqual({ pushed: 1, sent: 0, pruned: 1 });
    expect(rest('DELETE')).toHaveLength(1);
    expect(
      rest('PATCH').filter(([u]) => u.includes('push_subscriptions?'))
    ).toHaveLength(0);
  });

  it('marks the rows even with no subscription', async () => {
    const { handle, rest, pushes } = await setup({
      due: [notice()],
      subscriptions: []
    });
    const res = await handle(call('send', { token: SERVICE }));
    expect(await res.json()).toEqual({ pushed: 1, sent: 0, pruned: 0 });
    expect(pushes()).toHaveLength(0);
    expect(rest('PATCH')).toHaveLength(1);
  });

  it('claims the rows before the first push', async () => {
    const { handle, fetch } = await setup({ due: [notice()] });
    await handle(call('send', { token: SERVICE }));
    const urls = fetch.mock.calls.map(([u]) => u);
    const claim = urls.findIndex((u) => u.includes('/notices?id=in.'));
    const push = urls.findIndex((u) => u === ENDPOINT);
    expect(claim).toBeGreaterThan(-1);
    expect(claim).toBeLessThan(push);
  });

  it('pushes only the rows this send claimed', async () => {
    const { handle, pushes } = await setup({
      due: [notice({ id: 'nuc:1' }), notice({ id: 'nuc:2' })],
      claimable: ['nuc:2']
    });
    const res = await handle(call('send', { token: SERVICE }));
    expect(await res.json()).toEqual({ pushed: 1, sent: 1, pruned: 0 });
    expect(pushes()).toHaveLength(1);
  });

  it('asks only for deploy and sentry rows while muted', async () => {
    const { handle, fetch, rest, pushes } = await setup({
      due: [
        notice({ id: 'nuc:3', push: 'deploy' }),
        notice({ id: 'nuc:4', push: 'sentry' })
      ]
    });
    const res = await handle(
      call('send', {
        token: SERVICE,
        body: { mutedUntil: '2026-12-25T11:00:00Z' }
      })
    );
    expect(await res.json()).toEqual({ pushed: 2, sent: 2, pruned: 0 });
    expect(fetch.mock.calls[0][0]).toContain('&push=in.(deploy,sentry)&');
    expect(pushes()).toHaveLength(2);
    const [mark] = rest('PATCH').filter(([u]) => u.includes('notices?'));
    expect(decodeURIComponent(mark[0])).toBe(
      `${BASE}/notices?id=in.("nuc:3","nuc:4")&pushed_at=is.null&select=id`
    );
  });

  it('ignores a mute that has passed and takes null', async () => {
    for (const mutedUntil of ['2026-12-25T09:00:00Z', null]) {
      const { handle } = await setup({ due: [notice()] });
      const res = await handle(
        call('send', { token: SERVICE, body: { mutedUntil } })
      );
      expect(await res.json()).toEqual({ pushed: 1, sent: 1, pruned: 0 });
    }
  });

  it('refuses a malformed mutedUntil', async () => {
    const { handle } = await setup();
    expect(
      (
        await handle(
          call('send', { token: SERVICE, body: { mutedUntil: 'soon' } })
        )
      ).status
    ).toBe(400);
    expect(
      (await handle(call('send', { token: SERVICE, body: 'x' }))).status
    ).toBe(400);
  });

  it('logs one line without endpoints or keys', async () => {
    const { handle, log } = await setup({ due: [notice()] });
    await handle(call('send', { token: SERVICE }));
    expect(log).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(log.mock.calls[0][0]);
    expect(line).not.toContain('push.example.net');
    expect(line).not.toContain(vapid.privateKey);
    expect(log.mock.calls[0][0]).toMatchObject({
      event: 'sent',
      pushed: 1,
      sent: 1
    });
  });

  it('answers 500 when marking the rows fails', async () => {
    const { handle } = await setup({ due: [notice()], writeStatus: 500 });
    expect((await handle(call('send', { token: SERVICE }))).status).toBe(500);
  });
});
