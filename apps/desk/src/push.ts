import { isTauri } from '@tauri-apps/api/core';

import type {
  DeviceChannel,
  NotifyChannel,
  NotifyEvent
} from './desk/notify-events';

// Web push for the phone: the service worker (public/sw.js) shows what the desk-push Edge
// Function sends, and this module subscribes the device with the same device
// token the other desk functions take. Never in the Tauri app, which has no service worker.

export const SW_URL = '/sw.js';

export type PushSupport = 'ok' | 'tauri' | 'unsupported' | 'ios-home-screen';

/** What the browser says about itself, read once so the decision stays pure */
export type PushEnv = {
  tauri: boolean;
  userAgent: string;
  /** navigator.maxTouchPoints: an iPad's Safari says Macintosh, and a Mac has no touch points */
  touchPoints: number;
  /** Opened from the Home Screen, not a browser tab */
  standalone: boolean;
  serviceWorker: boolean;
  pushManager: boolean;
};

export const readPushEnv = (): PushEnv => ({
  tauri: isTauri(),
  userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
  touchPoints:
    typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0,
  standalone:
    typeof navigator !== 'undefined' &&
    ((navigator as { standalone?: boolean }).standalone === true ||
      (typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches)),
  serviceWorker:
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  pushManager: typeof window !== 'undefined' && 'PushManager' in window
});

const IOS = /iPhone|iPad|iPod/;

const isIos = (env: PushEnv): boolean =>
  IOS.test(env.userAgent) ||
  (/Macintosh/.test(env.userAgent) && env.touchPoints > 1);

/** Whether this device can get pushes: iOS only from the Home Screen, never in Tauri */
export const pushSupport = (env: PushEnv = readPushEnv()): PushSupport => {
  if (env.tauri) return 'tauri';
  if (isIos(env) && !env.standalone) return 'ios-home-screen';
  if (!env.serviceWorker || !env.pushManager) return 'unsupported';
  return 'ok';
};

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` takes */
export const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const padded = value
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
};

export type PushErrorCode = 'denied' | 'unsupported' | 'request';

export class PushError extends Error {
  readonly code: PushErrorCode;

  constructor(code: PushErrorCode, message: string) {
    super(message);
    this.name = 'PushError';
    this.code = code;
  }
}

/** The request the push calls send: a plain headers record and a JSON body */
export type PushRequest = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
};

/** The part of `fetch` the push calls use; the real `fetch` fits it */
export type PushFetch = (url: string, init: PushRequest) => Promise<Response>;

/** The parts of a browser subscription this module reads */
export type PushSubscriptionLike = Pick<
  PushSubscription,
  'toJSON' | 'unsubscribe'
>;

/** The part of a worker registration this module reads; a real one fits it */
export type PushRegistration = {
  pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>;
    subscribe(
      options: PushSubscriptionOptionsInit
    ): Promise<PushSubscriptionLike>;
  };
};

/** Where the push function is, and the device token it takes */
export type PushTarget = {
  supabaseUrl: string;
  controlToken: string;
  fetch?: PushFetch;
};

/** The browser's side of a subscription; every part can be replaced in a test */
export type PushDeps = PushTarget & {
  /** The registered, active worker; defaults to registering `/sw.js` */
  registration?: () => Promise<PushRegistration>;
  /** Asks for the notification permission; defaults to `Notification.requestPermission` */
  requestPermission?: () => Promise<NotificationPermission>;
};

const endpoint = (supabaseUrl: string, route: string): string =>
  `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/desk-push/${route}`;

const failure = async (res: Response): Promise<string> => {
  try {
    const body: unknown = await res.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
    )
      return body.error;
  } catch {
    // Not JSON; the status says enough
  }
  return `HTTP ${res.status}`;
};

const call = async (
  { supabaseUrl, controlToken, fetch: send = fetch }: PushTarget,
  route: string,
  body?: unknown
): Promise<Response> => {
  try {
    return await send(endpoint(supabaseUrl, route), {
      method: body === undefined ? 'GET' : 'POST',
      headers:
        body === undefined
          ? { Authorization: `Bearer ${controlToken}` }
          : {
              Authorization: `Bearer ${controlToken}`,
              'Content-Type': 'application/json'
            },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (error) {
    throw new PushError(
      'request',
      error instanceof Error ? error.message : String(error)
    );
  }
};

const ensureOk = async (res: Response): Promise<void> => {
  if (res.status === 401)
    throw new PushError('request', 'The control token was rejected.');
  if (!res.ok) throw new PushError('request', await failure(res));
};

/** Registers the worker and waits until it is active */
const defaultRegistration = async (): Promise<PushRegistration> => {
  await navigator.serviceWorker.register(SW_URL);
  return navigator.serviceWorker.ready;
};

/** Registers the worker at start so a push can wake it; no prompt, nothing outside a supported browser */
export const registerPushWorker = (env: PushEnv = readPushEnv()): void => {
  if (pushSupport(env) !== 'ok') return;
  navigator.serviceWorker.register(SW_URL).catch(() => undefined);
};

/** Passes the url a notification click posts to the page on, for a browser that cannot navigate it */
export const listenForPushClicks = (
  onUrl: (url: string) => void,
  env: PushEnv = readPushEnv()
): void => {
  if (pushSupport(env) !== 'ok') return;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data: unknown = event.data;
    if (
      typeof data === 'object' &&
      data !== null &&
      'url' in data &&
      typeof data.url === 'string'
    )
      onUrl(data.url);
  });
};

/** Subscribes this device: permission (from a tap), the worker, the key, the browser's subscription, then the function */
export const subscribe = async (deps: PushDeps): Promise<void> => {
  const ask =
    deps.requestPermission ?? (() => Notification.requestPermission());
  if ((await ask()) !== 'granted')
    throw new PushError(
      'denied',
      'Notifications are blocked for this site. Allow them in the browser settings.'
    );
  const reg = await (deps.registration ?? defaultRegistration)();
  const keyRes = await call(deps, 'key');
  await ensureOk(keyRes);
  const keyBody: unknown = await keyRes.json().catch(() => null);
  if (
    typeof keyBody !== 'object' ||
    keyBody === null ||
    !('key' in keyBody) ||
    typeof keyBody.key !== 'string'
  )
    throw new PushError('request', 'The push function sent no key.');
  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(keyBody.key)
    }));
  const { endpoint: url, keys } = sub.toJSON();
  try {
    if (!url || !keys?.p256dh || !keys.auth)
      throw new PushError('request', 'The browser gave no push keys.');
    await ensureOk(
      await call(deps, 'subscribe', {
        endpoint: url,
        keys: { p256dh: keys.p256dh, auth: keys.auth }
      })
    );
  } catch (error) {
    // A subscription the function never heard of is no use to keep
    if (!existing) await sub.unsubscribe().catch(() => false);
    throw error;
  }
};

/** The desk this is: the Tauri app is the Mac, a touch-screen browser the phone; a desktop browser is neither */
export type NotifyAs = Extract<NotifyChannel, 'mac' | 'phone'>;

/** Each kind's switch per channel, as the function answers */
export type NotifyMatrix = Record<NotifyEvent, Record<NotifyChannel, boolean>>;

/** The desks of each channel that have opened the settings, and every switch */
export type NotifySettings = {
  devices: Record<DeviceChannel, string[]>;
  matrix: NotifyMatrix;
};

/** One switch to set: for every device of the channel */
export type NotifyChange = {
  event: NotifyEvent;
  channel: NotifyChannel;
  enabled: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const unreadable = (): PushError =>
  new PushError('request', 'The push function sent unreadable settings.');

const cellOf = (
  matrix: Record<string, unknown>,
  event: NotifyEvent,
  channel: NotifyChannel
): boolean => {
  const row = matrix[event];
  const on = isRecord(row) ? row[channel] : undefined;
  if (typeof on !== 'boolean') throw unreadable();
  return on;
};

const namesOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) throw unreadable();
  return value.map((name) => {
    if (typeof name !== 'string') throw unreadable();
    return name;
  });
};

/** The function's settings reply, or a thrown error for one that isn't what it promises */
export const parseNotifySettings = (body: unknown): NotifySettings => {
  if (
    !isRecord(body) ||
    !isRecord(body['matrix']) ||
    !isRecord(body['devices'])
  )
    throw unreadable();
  const { matrix, devices } = body;
  const row = (event: NotifyEvent) => ({
    mac: cellOf(matrix, event, 'mac'),
    phone: cellOf(matrix, event, 'phone'),
    slack: cellOf(matrix, event, 'slack')
  });
  return {
    devices: { mac: namesOf(devices['mac']), phone: namesOf(devices['phone']) },
    matrix: {
      deploy: row('deploy'),
      sentry: row('sentry'),
      run_failed: row('run_failed'),
      approval: row('approval'),
      parked: row('parked'),
      waiting: row('waiting')
    }
  };
};

/** Reads the matrix, which also records this desk under `as`; without it the read records nothing */
export const loadNotifySettings = async (
  target: PushTarget,
  as?: NotifyAs
): Promise<NotifySettings> => {
  const res = await call(target, as ? `settings?as=${as}` : 'settings');
  await ensureOk(res);
  return parseNotifySettings(await res.json().catch(() => null));
};

/** Sets one switch for every device of its channel */
export const saveNotifySetting = async (
  target: PushTarget,
  change: NotifyChange
): Promise<void> => {
  await ensureOk(await call(target, 'settings', change));
};

/** Whether this browser holds a push subscription now, with the permission still granted */
export const isSubscribed = async (
  getRegistration: () => Promise<
    | { pushManager: Pick<PushRegistration['pushManager'], 'getSubscription'> }
    | undefined
  > = () => navigator.serviceWorker.getRegistration(),
  permission: () => NotificationPermission = () => Notification.permission
): Promise<boolean> => {
  try {
    if (permission() !== 'granted') return false;
    const reg = await getRegistration();
    return (await reg?.pushManager.getSubscription()) != null;
  } catch {
    return false;
  }
};
