import type { Payload } from 'payload';

/**
 * The advisory locks the cms takes. Each is a stable number hashed from a
 * namespaced name, not a bare constant
 */
const LOCKS = {
  seed: 'cdwr:seed'
} as const;

type LockName = keyof typeof LOCKS;

/** A literal from the table above, never input, so it can sit in the SQL */
const lockKey = (name: LockName) => `hashtext('${LOCKS[name]}')`;

/** How long a booting machine waits for another seed before giving up */
const WAIT_MS = 5 * 60_000;
const POLL_MS = 2_000;

type LockClient = {
  query: (text: string) => Promise<{ rows: ReadonlyArray<unknown> }>;
  on: (event: 'error', listener: (error: Error) => void) => unknown;
  off: (event: 'error', listener: (error: Error) => void) => unknown;
  /** `true` destroys the connection, which also drops its locks */
  release: (destroy?: boolean) => void;
};

type LockPool = { connect: () => Promise<LockClient> };

const isPool = (value: unknown): value is LockPool =>
  typeof value === 'object' &&
  value !== null &&
  'connect' in value &&
  typeof value.connect === 'function';

const poolOf = (payload: Payload): LockPool => {
  const db: unknown = payload.db;
  if (typeof db === 'object' && db !== null && 'pool' in db) {
    const { pool } = db;
    if (isPool(pool)) return pool;
  }
  throw new Error('[LOCK] An advisory lock needs the Postgres adapter');
};

const gotLock = (rows: ReadonlyArray<unknown>): boolean => {
  const [row] = rows;
  return (
    typeof row === 'object' &&
    row !== null &&
    'locked' in row &&
    row.locked === true
  );
};

type Wait = { timeoutMs: number; pollMs: number };

/**
 * Runs `fn` while holding a named advisory lock.
 *
 * A session lock on a connection of its own: the work runs several
 * transactions, which a transaction lock would not span. A crashed process
 * takes the lock down with its connection, so nothing stays stuck.
 *
 * @param wait - How long to poll for a lock another machine holds, or `false`
 *   to give up at once
 * @returns `fn`'s value, or `busy` when the lock was held and `wait` is false
 * @throws When the lock is still held after `wait.timeoutMs`
 */
const withAdvisoryLock = async <T>(
  payload: Payload,
  name: LockName,
  fn: () => Promise<T>,
  wait: Wait | false
): Promise<{ busy: true } | { busy: false; value: T }> => {
  const lock = lockKey(name);
  const client = await poolOf(payload).connect();
  let destroy = false;

  // The connection idles for the whole seed; a dropped socket must not
  // become an uncaught 'error' that takes the process down
  const onError = (error: Error) => {
    destroy = true;
    payload.logger.warn(
      `[LOCK] The ${LOCKS[name]} lock connection failed: ${error.message}`
    );
  };
  client.on('error', onError);

  const tryLock = async () =>
    gotLock(
      (await client.query(`select pg_try_advisory_lock(${lock}) as locked`))
        .rows
    );

  try {
    if (!(await tryLock())) {
      if (!wait) {
        return { busy: true };
      }
      payload.logger.info(
        '[SEED] Another seed is running, waiting for it to finish'
      );
      // Polled rather than blocking, so a stalled seed elsewhere cannot hold
      // this machine's boot forever
      const deadline = Date.now() + wait.timeoutMs;
      while (!(await tryLock())) {
        if (Date.now() >= deadline) {
          throw new Error(
            `[SEED] Another seed held the lock for over ${Math.round(wait.timeoutMs / 1000)}s, not seeding`
          );
        }
        await new Promise((resolve) => setTimeout(resolve, wait.pollMs));
      }
    }

    try {
      return { busy: false, value: await fn() };
    } finally {
      try {
        await client.query(`select pg_advisory_unlock(${lock})`);
      } catch (error) {
        // Closing the connection releases the lock all the same
        destroy = true;
        payload.logger.warn(
          `[LOCK] Could not release the ${LOCKS[name]} lock, closing its connection: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  } finally {
    client.off('error', onError);
    client.release(destroy);
  }
};

/**
 * Runs `fn` while holding the seed's advisory lock, so machines booting
 * together seed one after another instead of racing on check-then-insert.
 * Waits for another machine's seed, up to five minutes.
 */
export const withSeedLock = async <T>(
  payload: Payload,
  fn: () => Promise<T>,
  wait: Wait = { timeoutMs: WAIT_MS, pollMs: POLL_MS }
): Promise<T> => {
  const result = await withAdvisoryLock(payload, 'seed', fn, wait);
  // Never busy while waiting: a lock that never freed has thrown instead
  if (result.busy) {
    throw new Error('[SEED] The seed lock was busy');
  }
  return result.value;
};

/**
 * Runs `fn` while holding the seed's advisory lock, or not at all.
 *
 * Every host machine runs the nightly queue; the first to take the lock
 * resets the showcases, and any other finds it busy and skips rather than
 * resetting them a second time. A seed holds the same lock, so a reset never
 * interleaves with a host preview seeding on boot: it skips instead.
 */
export const withShowcaseResetLock = <T>(
  payload: Payload,
  fn: () => Promise<T>
): Promise<{ busy: true } | { busy: false; value: T }> =>
  withAdvisoryLock(payload, 'seed', fn, false);
