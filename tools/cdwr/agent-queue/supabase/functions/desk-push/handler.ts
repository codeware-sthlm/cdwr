// Web APIs only, so the same file runs in Deno on Supabase and under vitest
import { deviceFor, parseTokens } from '../_shared/device.ts';
import { sameText } from '../_shared/hmac.ts';
import { keyHeaders } from '../_shared/keys.ts';
import {
  type DeviceChannel,
  NOTIFY_DEFAULTS,
  type NotifyChannel,
  type NotifyEvent,
  type NotifySetting,
  enabledFor,
  isNotifyChannel,
  isNotifyEvent
} from '../_shared/notify.ts';
import { base64urlDecode, sendPush } from '../_shared/webpush.ts';

/** The most notices one send pushes */
export const SEND_MAX = 50;

/** A notice older than this is never pushed: it would only be stale news */
export const PUSH_WINDOW_MS = 60 * 60 * 1000;

/** The longest body a push carries */
export const BODY_MAX = 240;

/** The longest endpoint a subscription may have */
export const ENDPOINT_MAX = 1024;

export type PushKind = NotifyEvent;

const TITLES: Record<PushKind, string> = {
  deploy: 'Deploy failed',
  sentry: 'New Sentry issue',
  run_failed: 'Run failed',
  approval: 'Approve now',
  parked: 'Waiting on you',
  waiting: 'New on the desk'
};

export type DueNotice = {
  id: string;
  at: string;
  push: PushKind;
  ticket: string | null;
  text: string;
};

export type Payload = { title: string; body: string; url: string; tag: string };

/** What the desk's service worker shows for the notice */
export const buildPayload = (notice: DueNotice): Payload => {
  const body = notice.text
    .replace(/^\*[^*]+\*(?: `[^`]*`)?: /, '')
    .slice(0, BODY_MAX);
  const ticket =
    notice.ticket && /^COD-\d+$/.test(notice.ticket) ? notice.ticket : null;
  const item = notice.push === 'approval' || notice.push === 'parked';
  return {
    title: TITLES[notice.push],
    body,
    url: item && ticket ? `#/home?item=${ticket}` : '#/home',
    tag: `${notice.push}:${notice.ticket || notice.id}`
  };
};

export type HandlerOptions = {
  /** `{device: hex sha256 of its token}`, as JSON */
  tokens: string | undefined;
  supabaseUrl: string | undefined;
  serviceKey: string | undefined;
  /** The secret keys `/send` accepts (`hostKeys`): the host sends with its own named key, not `default` */
  acceptedKeys: readonly string[];
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  vapidSubject: string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type'
};

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' }
  });

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Whether the text is base64url of exactly `length` bytes, the first of which is `first` when given */
const keyOf = (value: unknown, length: number, first?: number): boolean => {
  if (typeof value !== 'string' || !BASE64URL.test(value)) return false;
  try {
    const bytes = base64urlDecode(value);
    return (
      bytes.length === length && (first === undefined || bytes[0] === first)
    );
  } catch {
    return false;
  }
};

/** The push services a subscription may name: an exact host, or a suffix starting with a dot */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com'
];

type Subscription = { endpoint: string; p256dh: string; auth: string };

/** The desk devices of each channel, as `notify_devices` records them */
export type Devices = Record<DeviceChannel, string[]>;

/** Each row's switch per channel: on when every device of the channel has it on, else the default */
export type Matrix = Record<NotifyEvent, Record<NotifyChannel, boolean>>;

export const matrixOf = (
  settings: readonly NotifySetting[],
  devices: Devices
): Matrix => {
  const column = (event: NotifyEvent, channel: NotifyChannel): boolean => {
    const on = channel === 'slack' ? [''] : devices[channel];
    return on.length === 0
      ? NOTIFY_DEFAULTS[event][channel]
      : on.every((device) => enabledFor(settings, event, channel, device));
  };
  const row = (event: NotifyEvent) => ({
    mac: column(event, 'mac'),
    phone: column(event, 'phone'),
    slack: column(event, 'slack')
  });
  return {
    deploy: row('deploy'),
    sentry: row('sentry'),
    run_failed: row('run_failed'),
    approval: row('approval'),
    parked: row('parked'),
    waiting: row('waiting')
  };
};

/** The subscription a browser sends, or why it is malformed */
export const parseSubscription = (payload: unknown): Subscription | string => {
  const message =
    'subscribe takes an https endpoint of at most 1024 characters and keys {p256dh, auth}';
  if (!isRecord(payload)) return message;
  const { endpoint, keys } = payload;
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > ENDPOINT_MAX ||
    !isRecord(keys)
  )
    return message;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return message;
  }
  if (url.protocol !== 'https:' || !endpoint.startsWith('https://'))
    return message;
  if (
    !PUSH_HOSTS.some((h) =>
      h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h
    )
  )
    return message;
  // An uncompressed P-256 point and a 16 byte auth secret, as a browser makes them
  if (!keyOf(keys['p256dh'], 65, 4) || !keyOf(keys['auth'], 16)) return message;
  return {
    endpoint,
    p256dh: keys['p256dh'] as string,
    auth: keys['auth'] as string
  };
};

export const createHandler = ({
  tokens,
  supabaseUrl,
  serviceKey,
  acceptedKeys,
  vapidPublicKey,
  vapidPrivateKey,
  vapidSubject,
  fetch,
  now = () => Date.now(),
  log = (line) => console.log(JSON.stringify(line))
}: HandlerOptions) => {
  const base = `${(supabaseUrl ?? '').replace(/\/$/, '')}/rest/v1`;
  const rest = (
    path: string,
    init: { method: string; body?: unknown; prefer?: string }
  ): Promise<Response> =>
    fetch(`${base}/${path}`, {
      method: init.method,
      headers: {
        ...keyHeaders(serviceKey ?? ''),
        'Content-Type': 'application/json',
        ...(init.prefer ? { Prefer: init.prefer } : {})
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });

  const read = async <T>(path: string): Promise<T[]> => {
    const res = await rest(path, { method: 'GET' });
    if (!res.ok) throw new Error(`read ${res.status}`);
    const rows: unknown = await res.json();
    return Array.isArray(rows) ? (rows as T[]) : [];
  };

  const write = async (
    path: string,
    init: { method: string; body?: unknown; prefer?: string }
  ): Promise<void> => {
    const res = await rest(path, init);
    if (!res.ok)
      throw new Error(`${init.method} ${path.split('?')[0]} ${res.status}`);
  };

  const byEndpoint = (endpoint: string) =>
    `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`;

  const subscribe = async (
    request: Request,
    device: string
  ): Promise<Response> => {
    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'Not JSON' });
    }
    const parsed = parseSubscription(payload);
    if (typeof parsed === 'string') {
      log({ event: 'refused', reason: 'malformed', device });
      return reply(400, { error: parsed });
    }
    await write('push_subscriptions?on_conflict=endpoint', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { ...parsed, device }
    });
    // A browser that subscribes is a phone
    await write('notify_devices?on_conflict=device', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { device, kind: 'phone', seen_at: new Date(now()).toISOString() }
    });
    log({ event: 'subscribed', device });
    return reply(200, { ok: true });
  };

  const unsubscribe = async (
    request: Request,
    device: string
  ): Promise<Response> => {
    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'Not JSON' });
    }
    if (
      !isRecord(payload) ||
      typeof payload['endpoint'] !== 'string' ||
      payload['endpoint'] === '' ||
      payload['endpoint'].length > ENDPOINT_MAX
    )
      return reply(400, { error: 'unsubscribe takes an endpoint' });
    // Only this device's own row: another token holder can't drop a phone by its endpoint
    await write(
      `${byEndpoint(payload['endpoint'])}&device=eq.${encodeURIComponent(device)}`,
      { method: 'DELETE', prefer: 'return=minimal' }
    );
    log({ event: 'unsubscribed', device });
    return reply(200, { ok: true });
  };

  const readDevices = async (): Promise<Devices> => {
    const [rows, subscribed] = await Promise.all([
      read<{ device: string; kind: string }>(
        'notify_devices?select=device,kind&order=device.asc'
      ),
      read<{ device: string }>('push_subscriptions?select=device')
    ]);
    const mac = rows.filter((r) => r.kind === 'mac').map((r) => r.device);
    const phone = rows.filter((r) => r.kind === 'phone').map((r) => r.device);
    // A phone subscribed before it was registered on subscribe still counts
    const listed = new Set([...mac, ...phone]);
    for (const { device } of subscribed) {
      if (typeof device === 'string' && !listed.has(device)) {
        listed.add(device);
        phone.push(device);
      }
    }
    return { mac: [...new Set(mac)].sort(), phone: [...new Set(phone)].sort() };
  };

  /** GET: the matrix and the devices behind it, recording this desk under `as` when given. POST: one switch for every device of its channel */
  const settings = async (
    request: Request,
    device: string
  ): Promise<Response> => {
    if (request.method === 'GET') {
      const as = new URL(request.url).searchParams.get('as');
      if (as !== null && as !== 'mac' && as !== 'phone')
        return reply(400, { error: 'settings takes as=mac or as=phone' });
      if (as !== null)
        await write('notify_devices?on_conflict=device', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: { device, kind: as, seen_at: new Date(now()).toISOString() }
        });
      const [stored, devices] = await Promise.all([
        read<NotifySetting>(
          'notify_settings?select=event,channel,device,enabled'
        ),
        readDevices()
      ]);
      return reply(200, { device, devices, matrix: matrixOf(stored, devices) });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'Not JSON' });
    }
    const event = isRecord(payload) ? payload['event'] : undefined;
    const channel = isRecord(payload) ? payload['channel'] : undefined;
    const enabled = isRecord(payload) ? payload['enabled'] : undefined;
    if (
      !isNotifyEvent(event) ||
      !isNotifyChannel(channel) ||
      typeof enabled !== 'boolean'
    )
      return reply(400, {
        error: 'settings takes {event, channel, enabled} from the closed lists'
      });
    // Any desk may switch any device's column: the Mac sets the phone's and the other way round
    const targets = channel === 'slack' ? [''] : (await readDevices())[channel];
    if (targets.length === 0)
      return reply(409, {
        error: `No ${channel} desk has opened the settings yet`
      });
    const at = new Date(now()).toISOString();
    await write('notify_settings?on_conflict=event,channel,device', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: targets.map((target) => ({
        event,
        channel,
        device: target,
        enabled,
        updated_at: at
      }))
    });
    log({ event: 'setting', by: device, kind: event, channel, enabled });
    return reply(200, { ok: true });
  };

  const send = async (request: Request): Promise<Response> => {
    const match = /^Bearer (.+)$/.exec(
      request.headers.get('authorization')?.trim() ?? ''
    );
    // Every key is compared, with no early exit, so the timing never says which one matched (only whether a length did)
    const token = match?.[1] ?? '';
    const known = acceptedKeys.reduce(
      (hit, key) => sameText(token, key) || hit,
      false
    );
    if (!token || !known) {
      log({ event: 'refused', reason: 'key' });
      return reply(401, { error: 'Bad key' });
    }
    if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
      log({ event: 'not configured', reason: 'vapid' });
      return reply(503, { error: 'VAPID keys are not set' });
    }

    // An older host image still sends `{mutedUntil}`: the body is read and ignored, since the
    // phone's own column now decides each kind and the mute is Slack's alone
    const text = await request.text();
    if (text.trim() !== '') {
      try {
        JSON.parse(text);
      } catch {
        return reply(400, { error: 'Not JSON' });
      }
    }

    const at = now();
    const since = new Date(at - PUSH_WINDOW_MS).toISOString();
    const due = await read<DueNotice>(
      `notices?select=id,at,push,ticket,text&push=not.is.null&pushed_at=is.null&at=gte.${since}&order=at.asc&limit=${SEND_MAX}`
    );

    // Read before claiming: a failed read throws with no row claimed, so the next send retries them
    const [subscriptions, phone] =
      due.length > 0
        ? await Promise.all([
            read<Subscription & { device: string }>(
              'push_subscriptions?select=endpoint,p256dh,auth,device'
            ),
            read<NotifySetting>(
              'notify_settings?select=event,channel,device,enabled&channel=eq.phone'
            )
          ])
        : [[], []];

    // Claim before sending, so overlapping or timed-out sends never push a row twice
    let rows: DueNotice[] = [];
    if (due.length > 0) {
      const ids = due.map((n) => `"${n.id.replace(/"/g, '')}"`).join(',');
      const res = await rest(
        `notices?id=in.(${encodeURIComponent(ids)})&pushed_at=is.null&select=id`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: { pushed_at: new Date(at).toISOString() }
        }
      );
      if (!res.ok) throw new Error(`PATCH notices ${res.status}`);
      const claimed: unknown = await res.json();
      const won = new Set(
        Array.isArray(claimed)
          ? claimed.map((r) => (isRecord(r) ? String(r['id']) : ''))
          : []
      );
      rows = due.filter((n) => won.has(n.id));
    }

    const vapid = {
      subject: vapidSubject,
      publicKey: vapidPublicKey,
      privateKey: vapidPrivateKey
    };

    let sent = 0;
    const gone = new Set<string>();
    const accepted = new Set<string>();
    for (const notice of rows) {
      const payload = JSON.stringify(buildPayload(notice));
      for (const subscription of subscriptions) {
        if (gone.has(subscription.endpoint)) continue;
        if (!enabledFor(phone, notice.push, 'phone', subscription.device))
          continue;
        try {
          const res = await sendPush({
            subscription,
            payload,
            vapid,
            fetch: (url, init) =>
              fetch(url, { ...init, signal: AbortSignal.timeout(5000) })
          });
          if (res.status === 404 || res.status === 410)
            gone.add(subscription.endpoint);
          else if (res.ok) {
            sent++;
            accepted.add(subscription.endpoint);
          }
        } catch {
          // One unreachable push service must not hold back the others
        }
      }
    }

    for (const endpoint of gone)
      await write(byEndpoint(endpoint), {
        method: 'DELETE',
        prefer: 'return=minimal'
      });
    for (const endpoint of accepted)
      if (!gone.has(endpoint))
        await write(byEndpoint(endpoint), {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { last_ok_at: new Date(at).toISOString() }
        });

    log({
      event: 'sent',
      pushed: rows.length,
      held: due.length - rows.length,
      sent,
      pruned: gone.size
    });
    return reply(200, { pushed: rows.length, sent, pruned: gone.size });
  };

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: CORS });

    const route = new URL(request.url).pathname
      .split('/')
      .filter(Boolean)
      .pop();

    try {
      if (route === 'key') {
        if (request.method !== 'GET') return reply(405, { error: 'GET only' });
        if (!vapidPublicKey)
          return reply(503, { error: 'VAPID key is not set' });
        return reply(200, { key: vapidPublicKey });
      }

      if (
        route !== 'subscribe' &&
        route !== 'unsubscribe' &&
        route !== 'send' &&
        route !== 'settings'
      )
        return reply(404, { error: 'No such route' });
      if (
        request.method !== 'POST' &&
        !(route === 'settings' && request.method === 'GET')
      )
        return reply(405, { error: 'POST only' });

      if (!supabaseUrl || !serviceKey) {
        log({ event: 'not configured' });
        return reply(500, { error: 'Not configured' });
      }
      if (route === 'send') return await send(request);

      const table = parseTokens(tokens);
      if (!table) {
        log({ event: 'not configured' });
        return reply(500, { error: 'Not configured' });
      }
      const device = await deviceFor(
        table,
        request.headers.get('authorization')
      );
      if (!device) {
        log({ event: 'refused', reason: 'token' });
        return reply(401, { error: 'Bad token' });
      }
      if (route === 'settings') return await settings(request, device);
      return route === 'subscribe'
        ? await subscribe(request, device)
        : await unsubscribe(request, device);
    } catch (error) {
      log({
        event: `${route} failed`,
        reason: error instanceof Error ? error.message : String(error)
      });
      return reply(500, { error: 'Failed' });
    }
  };
};
