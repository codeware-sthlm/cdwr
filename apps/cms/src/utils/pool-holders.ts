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

type Entry = { query: string; at: number };

type Holder = {
  since: number;
  /** Queries given and not answered, oldest first: pg runs one at a time */
  pending: Array<Entry>;
  last?: Entry;
  inTransaction: boolean;
};

/** One checked-out client, as the report shows it */
export type PoolHolder = {
  /** How long the client has been checked out */
  heldMs: number;
  /**
   * The first characters of the oldest query not answered, else of the last
   * one, with string literals redacted
   */
  query: string | null;
  /** How long ago that query was given */
  queryMs: number | null;
  /** Whether that query has not answered yet */
  running: boolean;
  /** Whether a `BEGIN` it ran has seen no `COMMIT` or `ROLLBACK` succeed */
  inTransaction: boolean;
};

const holders = new Map<PoolClient, Holder>();
const wrapped = new WeakSet<PoolClient>();
const installed = new WeakSet<object>();

const BEGIN = /^\s*(begin|start\s+transaction)\b/i;
// `rollback to savepoint` stays inside the transaction
const END = /^\s*(commit|end|abort|rollback(?!\s+to\b))\b/i;

/**
 * Payload's queries send their values as parameters, but a raw statement may
 * inline them: the report goes to Sentry, so no literal leaves the process
 */
const redact = (text: string) => text.replace(/'(?:[^']|'')*'?/g, "'?'");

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

    const entry: Entry = {
      query: redact(text).slice(0, QUERY_CHARS),
      at: Date.now()
    };
    holder.pending.push(entry);
    holder.last = entry;

    // A boundary counts once it succeeded: a hung COMMIT leaves the
    // transaction open, a failed BEGIN never opened one
    const settle = (ok: boolean) => {
      holder.pending = holder.pending.filter((pending) => pending !== entry);
      if (ok && BEGIN.test(text)) {
        holder.inTransaction = true;
      } else if (ok && END.test(text)) {
        holder.inTransaction = false;
      }
    };

    const last = args.length - 1;
    const callback = args[last];
    if (typeof callback === 'function') {
      args[last] = (error: unknown, ...result: Array<unknown>) => {
        settle(!error);
        return callback(error, ...result);
      };
      return original.apply(this, args);
    }

    const result = original.apply(this, args);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      // The caller gets this chain, so a failure it never handles still
      // reaches Node's unhandled rejection report
      return (result as Promise<unknown>).then(
        (value) => {
          settle(true);
          return value;
        },
        (error: unknown) => {
          settle(false);
          throw error;
        }
      );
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
      pending: [],
      inTransaction: false
    });
  });
  pool.on('release', (_error, client) => {
    holders.delete(client);
  });
}

const toPoolHolder = (holder: Holder, now: number): PoolHolder => {
  // What the client waits on, else what it did last
  const shown = holder.pending[0] ?? holder.last;
  return {
    heldMs: now - holder.since,
    query: shown?.query ?? null,
    queryMs: shown ? now - shown.at : null,
    running: holder.pending.length > 0,
    inTransaction: holder.inTransaction
  };
};

/** The checked-out clients, longest held first */
export function poolHolders(now = Date.now()): Array<PoolHolder> {
  return [...holders.values()]
    .sort((a, b) => a.since - b.since)
    .slice(0, MAX_HOLDERS)
    .map((holder) => toPoolHolder(holder, now));
}

/** One client's entry, while it is checked out */
export function poolHolderOf(
  client: object,
  now = Date.now()
): PoolHolder | undefined {
  const holder = holders.get(client as PoolClient);
  return holder && toPoolHolder(holder, now);
}

/** Lets a spec start from an empty record */
export const resetPoolHolders = () => {
  holders.clear();
};
