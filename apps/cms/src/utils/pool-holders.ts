/**
 * What each checked-out pool client is doing, for the health check's Sentry
 * event: a full pool on an idle app says nothing about who holds it.
 *
 * Recorded in-process from pg-pool's `acquire` and `release` events and a
 * wrapper around each client's `query`, so it needs no connection of its own,
 * which a full pool could not give. No stack is captured: that would cost on
 * every checkout.
 */

/** The query text kept per client, enough to name the statement */
export const QUERY_CHARS = 120;

/**
 * At most this many holders go into one report: a whole pool at the default
 * `DATABASE_POOL_MAX` of 4, with room for a larger one
 */
export const MAX_HOLDERS = 10;

type Query = (...args: Array<unknown>) => unknown;

type PoolClient = { query: Query };

/** The part of pg-pool this reads */
export type HolderPool = {
  on(event: 'acquire', listener: (client: PoolClient) => void): unknown;
  on(
    event: 'release',
    listener: (error: unknown, client: PoolClient) => void
  ): unknown;
};

type Holder = {
  since: number;
  query?: string;
  queryAt?: number;
  /** How many queries it has been given in this checkout */
  queries: number;
  running: boolean;
  inTransaction: boolean;
};

/** One checked-out client, as the report shows it */
export type PoolHolder = {
  /** How long the client has been checked out */
  heldMs: number;
  /** The first characters of the last query it ran */
  query: string | null;
  /** How long ago that query started */
  queryMs: number | null;
  /** Whether that query has not answered yet */
  running: boolean;
  /** Whether a `BEGIN` it ran has seen no `COMMIT` or `ROLLBACK` */
  inTransaction: boolean;
};

const holders = new Map<PoolClient, Holder>();
const wrapped = new WeakSet<PoolClient>();
const installed = new WeakSet<object>();

const BEGIN = /^\s*(begin|start\s+transaction)\b/i;
// `rollback to savepoint` stays inside the transaction
const END = /^\s*(commit|end|abort|rollback(?!\s+to\b))\b/i;

const textOf = (config: unknown): string | undefined => {
  if (typeof config === 'string') {
    return config;
  }
  if (config && typeof config === 'object' && 'text' in config) {
    const { text } = config;
    return typeof text === 'string' ? text : undefined;
  }
  return undefined;
};

const wrap = (client: PoolClient) => {
  if (wrapped.has(client)) {
    return;
  }
  wrapped.add(client);

  const original = client.query;
  client.query = function (this: unknown, ...args: Array<unknown>) {
    const holder = holders.get(client);
    const text = textOf(args[0]);
    if (!holder || text === undefined) {
      return original.apply(this, args);
    }

    holder.query = text.slice(0, QUERY_CHARS);
    holder.queryAt = Date.now();
    holder.running = true;
    const count = ++holder.queries;
    if (BEGIN.test(text)) {
      holder.inTransaction = true;
    } else if (END.test(text)) {
      holder.inTransaction = false;
    }

    // Only the newest query clears the flag: pg queues the queries a client
    // is given, so an earlier one may answer while a later one still waits
    const done = () => {
      if (holder.queries === count) {
        holder.running = false;
      }
    };

    const last = args.length - 1;
    const callback = args[last];
    if (typeof callback === 'function') {
      args[last] = (...result: Array<unknown>) => {
        done();
        return callback(...result);
      };
      return original.apply(this, args);
    }

    const result = original.apply(this, args);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      // A branch of its own: the caller still sees the rejection
      (result as Promise<unknown>).then(done, done);
    }
    return result;
  };
};

/** Start recording on the pool; a second call on the same pool does nothing */
export function installPoolHolders(pool: HolderPool): void {
  if (installed.has(pool)) {
    return;
  }
  installed.add(pool);

  pool.on('acquire', (client) => {
    wrap(client);
    holders.set(client, {
      since: Date.now(),
      queries: 0,
      running: false,
      inTransaction: false
    });
  });
  pool.on('release', (_error, client) => {
    holders.delete(client);
  });
}

/** The checked-out clients, longest held first */
export function poolHolders(now = Date.now()): Array<PoolHolder> {
  return [...holders.values()]
    .sort((a, b) => a.since - b.since)
    .slice(0, MAX_HOLDERS)
    .map((holder) => ({
      heldMs: now - holder.since,
      query: holder.query ?? null,
      queryMs: holder.queryAt === undefined ? null : now - holder.queryAt,
      running: holder.running,
      inTransaction: holder.inTransaction
    }));
}

/** Lets a spec start from an empty record */
export const resetPoolHolders = () => {
  holders.clear();
};
