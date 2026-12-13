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
 */

/** Slack over the idle timeout before a released client counts as stale */
export const STALE_SLACK_MS = 20_000;

/** pg-pool's default when `idleTimeoutMillis` is not set */
const DEFAULT_IDLE_MS = 10_000;

type Client = { release(error?: Error | boolean): void };

type Connect = {
  (): Promise<Client>;
  (
    callback: (error?: Error, client?: Client, done?: Client['release']) => void
  ): void;
};

/** The part of pg-pool this reads and wraps */
export type GuardedPool = {
  connect: Connect;
  options?: { idleTimeoutMillis?: number | null; max?: number };
  on(
    event: 'release',
    listener: (error: unknown, client: Client) => void
  ): unknown;
};

/** Thrown into a stale client as it is destroyed, so pg-pool removes it */
export class StaleClientError extends Error {
  override name = 'StaleClientError';
  constructor() {
    super('Pool client idle across a machine suspend');
  }
}

const guarded = new WeakSet<object>();

/** Guard the pool's checkouts; a second call on the same pool does nothing */
export function installStaleClientGuard(pool: GuardedPool): void {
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

  // A release with an error destroys the client, so only a clean one idles
  pool.on('release', (error, client) => {
    if (!error) {
      releasedAt.set(client, Date.now());
    }
  });

  const original = pool.connect.bind(pool) as () => Promise<Client>;

  const checkout = async (): Promise<Client> => {
    for (let attempt = 1; ; attempt++) {
      const client = await original();
      const at = releasedAt.get(client);
      if (
        at === undefined ||
        Date.now() - at <= staleAfter ||
        attempt >= tries
      ) {
        return client;
      }
      client.release(new StaleClientError());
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
