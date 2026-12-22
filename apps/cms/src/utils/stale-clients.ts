/**
 * Keeps a pool from handing out a connection that outlived a machine suspend.
 *
 * Fly suspends an idle machine with its process, so the pool's idle clients
 * survive it: the timer that would close one after `idleTimeoutMillis` stops
 * with the machine. Meanwhile the pooler and Fly's NAT drop the sockets, and
 * the first query after a resume gets a reset or no answer at all (CMS-2Y).
 *
 * The wall clock runs on through a suspend, so a client released longer ago
 * than its idle timer allows can only have slept through one. Such a client is
 * destroyed at checkout and another taken in its place.
 *
 * A checkout can also hang: CMS-2Y caught one pending for 9 minutes across a
 * suspend, past pg-pool's `connectionTimeoutMillis`. Why is not known yet: a
 * stalled TLS handshake is not it, pg-pool ends that one (see
 * `pool-tls-stall.spec.ts`). So each attempt gets a deadline a little past
 * pg-pool's own. When it runs out, the checkout fails, the client it was
 * opening leaves the pool so its slot is free again, and `onDeadline` is told.
 */

import { MAX_HOLDERS } from './pool-holders';

/** Slack over the idle timeout before a released client counts as stale */
export const STALE_SLACK_MS = 20_000;

/** Slack over pg-pool's connection timeout before a checkout attempt is given up */
export const DEADLINE_SLACK_MS = 5_000;

/** pg-pool's default when `idleTimeoutMillis` is not set */
const DEFAULT_IDLE_MS = 10_000;

type Client = { release(error?: Error | boolean): void };

type Connect = {
  (): Promise<Client>;
  (
    callback: (error?: Error, client?: Client, done?: Client['release']) => void
  ): void;
};

/**
 * A pg client pg-pool counts in `_clients`; private pg fields, pinned against
 * the real pg in `pool-tls-stall.spec.ts`
 */
type OpeningClient = {
  _connecting?: boolean;
  _connected?: boolean;
  connection?: { stream?: { destroy(error?: Error): void } };
};

/** The part of pg-pool this reads and wraps */
export type GuardedPool = {
  connect: Connect;
  options?: {
    idleTimeoutMillis?: number | null;
    max?: number;
    connectionTimeoutMillis?: number;
  };
  on(
    event: 'release',
    listener: (error: unknown, client: Client) => void
  ): unknown;
  /** pg-pool's private list of its clients, connecting ones included */
  _clients?: Array<OpeningClient>;
  /** pg-pool's private hand-out of a free slot to a queued checkout */
  _pulseQueue?: () => void;
};

/** Thrown into a stale client as it is destroyed, so pg-pool removes it */
export class StaleClientError extends Error {
  override name = 'StaleClientError';
  constructor() {
    super('Pool client idle across a machine suspend');
  }
}

/** A checkout attempt that outlived pg-pool's connection timeout and the slack */
export class CheckoutDeadlineError extends Error {
  override name = 'CheckoutDeadlineError';
  constructor(ms: number) {
    super(`Pool checkout not answered within ${ms} ms`);
  }
}

/** What `onDeadline` is told about a checkout attempt given up */
export type DeadlineReport = {
  /** The attempt's deadline */
  deadlineMs: number;
  /** How long the attempt waited by the wall clock, a suspend included */
  waitedMs: number;
  /** How many clients it was opening left the pool */
  freed: number;
  /** Whether it is the pool's first attempt given up */
  first: boolean;
};

export type GuardOptions = {
  /** Called at each attempt given up */
  onDeadline?: (report: DeadlineReport) => void;
};

/**
 * Take the given clients that are still opening out of the pool, so their
 * slots are free, and hand a slot to a queued checkout. Returns those that left
 */
export function freeOpeningClients(
  pool: GuardedPool,
  clients: Array<OpeningClient>,
  error: Error
): Array<OpeningClient> {
  const all = pool._clients;
  if (!all) {
    return [];
  }
  const stuck = clients.filter(
    (client) => all.includes(client) && client._connecting && !client._connected
  );
  if (!stuck.length) {
    return stuck;
  }
  // pg-pool reassigns the list itself, so replacing it is safe
  pool._clients = all.filter((client) => !stuck.includes(client));
  for (const client of stuck) {
    // Should the socket still answer, pg fails the connect, and pg-pool drops
    // a client that is no longer in its list
    client.connection?.stream?.destroy(error);
  }
  pool._pulseQueue?.();
  return stuck;
}

const guarded = new WeakSet<object>();

type Checkout = { since: number; replaced: number };

/** Per guarded pool, the checkouts not yet answered: waiting for a slot, or a client opening */
const pending = new WeakMap<object, Set<Checkout>>();

/** One checkout not yet answered, as the health check reports it */
export type PendingCheckout = {
  /** How long the checkout has waited */
  ms: number;
  /** How many stale clients it destroyed so far */
  replaced: number;
};

/** The pool's checkouts not yet answered, longest waiting first; none for a pool the guard skips */
export function pendingCheckouts(
  pool: object,
  now = Date.now()
): Array<PendingCheckout> {
  return [...(pending.get(pool) ?? [])]
    .sort((a, b) => a.since - b.since)
    .slice(0, MAX_HOLDERS)
    .map(({ since, replaced }) => ({ ms: now - since, replaced }));
}

/** Guard the pool's checkouts; a second call on the same pool does nothing */
export function installStaleClientGuard(
  pool: GuardedPool,
  { onDeadline }: GuardOptions = {}
): void {
  if (guarded.has(pool)) {
    return;
  }
  guarded.add(pool);

  // 0 or null keeps idle clients open for good (pg-pool tests it for
  // truth), so their idle time says nothing
  const configured = pool.options?.idleTimeoutMillis;
  const idleMs = configured === undefined ? DEFAULT_IDLE_MS : configured;
  if (!idleMs) {
    return;
  }
  const staleAfter = idleMs + STALE_SLACK_MS;
  // Every client could be stale after one suspend; one more try gets a new one
  const tries = (pool.options?.max ?? 10) + 1;
  const releasedAt = new WeakMap<Client, number>();
  const checkouts = new Set<Checkout>();
  pending.set(pool, checkouts);

  // A release with an error destroys the client, so only a clean one idles
  pool.on('release', (error, client) => {
    if (!error) {
      releasedAt.set(client, Date.now());
    }
  });

  const original = pool.connect.bind(pool) as () => Promise<Client>;

  // 0 or unset: pg-pool waits for good too, so there is no timeout to pass
  const timeoutMs = pool.options?.connectionTimeoutMillis;
  const deadlineMs = timeoutMs ? timeoutMs + DEADLINE_SLACK_MS : 0;
  let reported = false;

  /** One `original()` call, given up at the deadline */
  const attempt = (): Promise<Client> => {
    if (!deadlineMs) {
      return original();
    }
    const started = Date.now();
    // A client pg-pool opens for this checkout is pushed onto its list at
    // once, unless the checkout queues, and pg-pool's queue timer ends a
    // queued one
    const before = pool._clients?.length ?? 0;
    const pendingClient = original();
    const opened = pool._clients?.slice(before) ?? [];

    return new Promise<Client>((resolve, reject) => {
      let late: Error | undefined;
      let freed: Array<OpeningClient> = [];
      const timer = setTimeout(() => {
        late = new CheckoutDeadlineError(deadlineMs);
        // First, so nothing below can leave the checkout hanging
        reject(late);
        // Best effort, and a failing report must not throw uncaught
        try {
          freed = freeOpeningClients(pool, opened, late);
        } catch {
          // The checkout failed anyway; only the slot stays taken
        }
        try {
          onDeadline?.({
            deadlineMs,
            waitedMs: Date.now() - started,
            freed: freed.length,
            first: !reported
          });
        } catch {
          // Nothing to do
        }
        reported = true;
      }, deadlineMs);
      // As pg-pool's own timers, it keeps no process alive
      timer.unref?.();

      pendingClient.then(
        (client) => {
          if (late) {
            // Nobody waits for it any more: back to the pool to idle, unless
            // it already left the pool, then pg-pool closes it
            const left = (freed as Array<unknown>).includes(client);
            client.release(left ? late : undefined);
            return;
          }
          clearTimeout(timer);
          resolve(client);
        },
        (error: Error) => {
          if (!late) {
            clearTimeout(timer);
            reject(error);
          }
        }
      );
    });
  };

  const checkout = async (): Promise<Client> => {
    const entry: Checkout = { since: Date.now(), replaced: 0 };
    checkouts.add(entry);
    try {
      for (let tried = 1; ; tried++) {
        const client = await attempt();
        const at = releasedAt.get(client);
        if (
          at === undefined ||
          Date.now() - at <= staleAfter ||
          tried >= tries
        ) {
          return client;
        }
        client.release(new StaleClientError());
        entry.replaced++;
      }
    } finally {
      checkouts.delete(entry);
    }
  };

  // pg-pool's own `query` checks out through `this.connect`, so it is covered
  pool.connect = ((callback?: Parameters<Connect>[0]) => {
    const result = checkout();
    if (!callback) {
      return result;
    }
    // Out of the promise, so a throwing callback is not a swallowed rejection
    result.then(
      (client) =>
        process.nextTick(() =>
          callback(undefined, client, client.release.bind(client))
        ),
      // A `done` that does nothing, as pg-pool gives a failed checkout
      (error: Error) =>
        process.nextTick(() => callback(error, undefined, () => undefined))
    );
    return undefined;
  }) as Connect;
}
