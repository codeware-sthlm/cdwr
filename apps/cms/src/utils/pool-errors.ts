/**
 * Catches a pool client's socket error, which would otherwise reach Node as
 * an uncaught exception (CMS-30).
 *
 * pg-pool listens on an idle client, drops it on an error and re-emits the
 * error on the pool, which throws when nothing listens there. A checked-out
 * client has no listener at all until it is released. Both cases are caught:
 * pg-pool already removes the broken client, on the error or on its release.
 * See `reportPoolError` for which of them is sent on.
 */

import { type PoolHolder, poolHolderOf } from './pool-holders';

type Client = {
  on(event: 'error', listener: (error: Error) => void): unknown;
  removeListener(event: 'error', listener: (error: Error) => void): unknown;
  host?: unknown;
  port?: unknown;
};

/** The part of pg-pool this listens on */
export type ErrorPool = {
  on(event: 'error', listener: (error: Error, client: Client) => void): unknown;
  on(event: 'acquire', listener: (client: Client) => void): unknown;
  on(
    event: 'release',
    listener: (error: unknown, client: Client) => void
  ): unknown;
};

/** One socket error, with what names the socket; never the user or password */
export type PoolError = {
  error: Error;
  /** Whether the client sat idle in the pool or was checked out */
  state: 'idle' | 'held';
  code: string | null;
  host: string | null;
  port: number | null;
  /** The checked-out client's entry */
  holder: PoolHolder | null;
};

const installed = new WeakSet<object>();

/**
 * A copy without pg-pool's `client` property, which holds the connection
 * settings, so nothing that walks the error's fields can send them on
 */
const copyOf = (error: Error, code: string | null): Error => {
  const copy = new Error(error.message);
  copy.name = error.name;
  copy.stack = error.stack;
  if (code) {
    Object.assign(copy, { code });
  }
  return copy;
};

const toPoolError = (
  error: Error,
  client: Client | undefined,
  state: PoolError['state']
): PoolError => {
  const raw = (error as { code?: unknown }).code;
  const code = typeof raw === 'string' ? raw : null;
  return {
    error: copyOf(error, code),
    state,
    code,
    host: typeof client?.host === 'string' ? client.host : null,
    port: typeof client?.port === 'number' ? client.port : null,
    holder: (state === 'held' && client && poolHolderOf(client)) || null
  };
};

/** Where `reportPoolError` sends a pool error */
export type PoolErrorSinks = {
  warn: (message: string) => void;
  capture: (
    error: Error,
    context: {
      level: 'warning';
      tags: Record<string, string>;
      extra: Record<string, unknown>;
      fingerprint: string[];
    }
  ) => unknown;
};

/**
 * Log every pool error; send only a held one on. An idle client's error is
 * log-only: pg-pool already dropped the client and no request saw it. A held
 * one hit a request, so it gets its own fingerprint and Sentry issue.
 */
export function reportPoolError(
  poolError: PoolError,
  sinks: PoolErrorSinks
): void {
  const { error, state, code, host, port, holder } = poolError;
  const socket = host ? `${host}:${port ?? '?'}` : 'an unknown socket';
  sinks.warn(
    `Pool client socket error (${state}) on ${socket}: ${code ? `${code} ` : ''}${error.message}`
  );
  if (state === 'held') {
    sinks.capture(error, {
      level: 'warning',
      tags: { 'pool.error': state },
      extra: { code, host, port, holder },
      // One issue per code, so a new cause is not hidden in an old one
      fingerprint: ['pool-error', 'held', code ?? 'none']
    });
  }
}

/** Report the pool's socket errors; a second call on the same pool does nothing */
export function installPoolErrorGuard(
  pool: ErrorPool,
  report: (error: PoolError) => void
): void {
  if (installed.has(pool)) {
    return;
  }
  installed.add(pool);

  // A socket failure emits more than one error, such as the timeout and then
  // the unexpected end; the client is broken after the first
  const reported = new WeakSet<Client>();

  const handle = (
    error: Error,
    client: Client | undefined,
    state: PoolError['state']
  ) => {
    if (client) {
      if (reported.has(client)) {
        return;
      }
      reported.add(client);
    }
    // A throw here would leave the socket's error event uncaught, the very
    // thing this guard is for
    try {
      report(toPoolError(error, client, state));
    } catch {
      // Nothing left to report it to
    }
  };

  pool.on('error', (error, client) => handle(error, client, 'idle'));

  const listeners = new WeakMap<Client, (error: Error) => void>();

  pool.on('acquire', (client) => {
    const listener = (error: Error) => handle(error, client, 'held');
    listeners.set(client, listener);
    client.on('error', listener);
  });

  pool.on('release', (_error, client) => {
    const listener = listeners.get(client);
    if (listener) {
      client.removeListener('error', listener);
      listeners.delete(client);
    }
  });
}
