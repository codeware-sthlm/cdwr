/** @jest-environment node */
import { EventEmitter } from 'node:events';

import { MAX_HOLDERS } from './pool-holders';
import {
  CheckoutDeadlineError,
  DEADLINE_SLACK_MS,
  type GuardedPool,
  STALE_SLACK_MS,
  StaleClientError,
  installStaleClientGuard,
  pendingCheckouts
} from './stale-clients';

type Client = { id: number; release: jest.Mock };

/**
 * A pool that hands out its idle clients newest first, as pg-pool does, and
 * opens a new one when none is idle. A client released with an error is gone.
 */
const setup = (
  options: GuardedPool['options'] = { idleTimeoutMillis: 10_000 }
) => {
  const emitter = new EventEmitter();
  const idle: Array<Client> = [];
  const destroyed: Array<Client> = [];
  let opened = 0;

  const make = (): Client => {
    const client: Client = {
      id: ++opened,
      release: jest.fn((error?: Error) => {
        emitter.emit('release', error, client);
        if (error) {
          destroyed.push(client);
        } else {
          idle.push(client);
        }
      })
    };
    return client;
  };

  const pool = Object.assign(emitter, {
    options,
    connect: jest.fn(async () => idle.pop() ?? make())
  }) as unknown as GuardedPool & EventEmitter;

  installStaleClientGuard(pool);
  const connect = () => pool.connect() as unknown as Promise<Client>;
  return { pool, connect, destroyed, opened: () => opened };
};

const IDLE_LIMIT = 10_000 + STALE_SLACK_MS;

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000, doNotFake: ['nextTick'] });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('installStaleClientGuard', () => {
  it('hands out a new client as it is', async () => {
    const { connect, destroyed } = setup();

    expect((await connect()).id).toBe(1);
    expect(destroyed).toEqual([]);
  });

  it('reuses a client released within the idle limit', async () => {
    const { connect, destroyed } = setup();
    (await connect()).release();
    jest.setSystemTime(Date.now() + IDLE_LIMIT);

    expect((await connect()).id).toBe(1);
    expect(destroyed).toEqual([]);
  });

  it('destroys a client that slept through a suspend and opens another', async () => {
    const { connect, destroyed } = setup();
    const first = await connect();
    first.release();
    jest.setSystemTime(Date.now() + IDLE_LIMIT + 1);

    const client = await connect();

    expect(client.id).toBe(2);
    expect(destroyed).toEqual([first]);
    expect(first.release).toHaveBeenLastCalledWith(
      expect.any(StaleClientError)
    );
  });

  it('goes through every stale idle client', async () => {
    const { connect, destroyed } = setup({ idleTimeoutMillis: 10_000, max: 4 });
    const held = await Promise.all([connect(), connect(), connect()]);
    held.forEach((client) => client.release());
    jest.setSystemTime(Date.now() + IDLE_LIMIT + 1);

    expect((await connect()).id).toBe(4);
    expect(destroyed).toHaveLength(3);
  });

  it('stops trying after one more than the pool holds', async () => {
    // A pool whose every checkout hands out a client that slept through a
    // suspend, released as pg-pool releases one
    const opened: Array<{ release: jest.Mock }> = [];
    const pool = setupWith(
      jest.fn(async () => {
        const client = { release: jest.fn() };
        opened.push(client);
        pool.emit('release', undefined, client);
        jest.setSystemTime(Date.now() + IDLE_LIMIT + 1);
        return client;
      }),
      { idleTimeoutMillis: 10_000, max: 2 }
    );

    const client = await pool.connect();

    expect(opened).toHaveLength(3);
    expect(client).toBe(opened[2]);
    expect(opened[0].release).toHaveBeenCalledWith(
      expect.any(StaleClientError)
    );
    expect(opened[1].release).toHaveBeenCalledWith(
      expect.any(StaleClientError)
    );
    expect(opened[2].release).not.toHaveBeenCalled();
  });

  it('answers a callback checkout, as pool.query makes one', async () => {
    const { pool } = setup();

    const client = await new Promise<Client>((resolve, reject) =>
      (
        pool.connect as unknown as (cb: (e?: Error, c?: Client) => void) => void
      )((error, c) => (error ? reject(error) : resolve(c as Client)))
    );

    expect(client.id).toBe(1);
  });

  it('passes a checkout error to the callback', async () => {
    const failing = jest.fn(async () => {
      throw new Error('no connection');
    });
    const pool = setupWith(failing);

    const error = await new Promise<Error | undefined>((resolve) =>
      (pool.connect as unknown as (cb: (e?: Error) => void) => void)(resolve)
    );

    expect(error?.message).toBe('no connection');
  });

  it('leaves a pool alone whose idle clients never time out', async () => {
    const { pool } = setup({ idleTimeoutMillis: 0 });
    const original = (pool as unknown as { connect: jest.Mock }).connect;

    expect(jest.isMockFunction(original)).toBe(true);
  });

  it('guards a pool once', async () => {
    const { pool, connect } = setup();
    installStaleClientGuard(pool);

    expect((await connect()).id).toBe(1);
  });
});

describe('pendingCheckouts', () => {
  /** A guarded pool whose checkouts wait until the spec answers them */
  const waiting = (options?: GuardedPool['options']) => {
    const calls: Array<{
      resolve: (client: { release: jest.Mock }) => void;
      reject: (error: Error) => void;
    }> = [];
    const pool = setupWith(
      jest.fn(
        () =>
          new Promise((resolve, reject) => {
            calls.push({ resolve, reject });
          })
      ),
      options
    );
    return { pool, calls };
  };

  it('lists a checkout waiting on the pool with how long it waited', () => {
    const { pool } = waiting();

    void pool.connect();
    jest.setSystemTime(Date.now() + 1_500);

    expect(pendingCheckouts(pool)).toEqual([{ ms: 1_500, replaced: 0 }]);
  });

  it('drops a checkout once it is answered', async () => {
    const { pool, calls } = waiting();

    const checkout = pool.connect();
    expect(pendingCheckouts(pool)).toHaveLength(1);
    calls[0].resolve({ release: jest.fn() });
    await checkout;

    expect(pendingCheckouts(pool)).toEqual([]);
  });

  it('drops a checkout once it is rejected', async () => {
    const { pool, calls } = waiting();

    const checkout = pool.connect();
    calls[0].reject(new Error('no connection'));
    await expect(checkout).rejects.toThrow('no connection');

    expect(pendingCheckouts(pool)).toEqual([]);
  });

  it('lists the longest waiting first', () => {
    const { pool } = waiting();

    void pool.connect();
    jest.setSystemTime(Date.now() + 1_000);
    void pool.connect();
    jest.setSystemTime(Date.now() + 500);

    expect(pendingCheckouts(pool)).toEqual([
      { ms: 1_500, replaced: 0 },
      { ms: 500, replaced: 0 }
    ]);
  });

  it('lists at most MAX_HOLDERS', () => {
    const { pool } = waiting();

    for (let i = 0; i < MAX_HOLDERS + 3; i++) {
      void pool.connect();
    }

    expect(pendingCheckouts(pool)).toHaveLength(MAX_HOLDERS);
  });

  it('counts the stale clients a checkout destroyed, while it waits', async () => {
    const { pool, calls } = waiting();
    const stale = { release: jest.fn() };
    pool.emit('release', undefined, stale);
    jest.setSystemTime(Date.now() + IDLE_LIMIT + 1);

    const checkout = pool.connect();
    calls[0].resolve(stale);
    await jest.advanceTimersByTimeAsync(0);

    expect(stale.release).toHaveBeenCalledWith(expect.any(StaleClientError));
    expect(pendingCheckouts(pool)).toEqual([{ ms: 0, replaced: 1 }]);

    calls[1].resolve({ release: jest.fn() });
    await checkout;
    expect(pendingCheckouts(pool)).toEqual([]);
  });

  it('keeps a separate record per guarded pool', () => {
    const first = waiting();
    const second = waiting();

    void first.pool.connect();

    expect(pendingCheckouts(first.pool)).toHaveLength(1);
    expect(pendingCheckouts(second.pool)).toEqual([]);
  });

  it('lists none for a pool whose idle clients never time out', () => {
    const { pool } = waiting({ idleTimeoutMillis: 0 });

    void pool.connect();

    expect(pendingCheckouts(pool)).toEqual([]);
  });

  it('lists none for a pool the guard never saw', () => {
    expect(pendingCheckouts({})).toEqual([]);
  });
});

describe('checkout deadline', () => {
  const DEADLINE = 10_000 + DEADLINE_SLACK_MS;

  type Opening = {
    _connecting: boolean;
    _connected: boolean;
    connection: { stream: { destroy: jest.Mock } };
    release: jest.Mock;
  };

  const opening = (): Opening => ({
    _connecting: true,
    _connected: false,
    connection: { stream: { destroy: jest.fn() } },
    release: jest.fn()
  });

  /**
   * A guarded pool whose checkouts open a client, as pg-pool's `newClient`
   * does, and wait until the spec answers them
   */
  const stalling = (
    options: GuardedPool['options'] = {
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000
    },
    onDeadline?: jest.Mock
  ) => {
    const calls: Array<{
      client: Opening;
      resolve: (client: unknown) => void;
      reject: (error: Error) => void;
    }> = [];
    const pool = Object.assign(new EventEmitter(), {
      options,
      _clients: [] as Array<Opening>,
      _pulseQueue: jest.fn(),
      connect: jest.fn(() => {
        const client = opening();
        pool._clients.push(client);
        return new Promise((resolve, reject) => {
          calls.push({ client, resolve, reject });
        });
      })
    });
    installStaleClientGuard(pool as unknown as GuardedPool, { onDeadline });
    const connect = () => pool.connect() as unknown as Promise<unknown>;
    return { pool, connect, calls };
  };

  it('gives up an attempt at the deadline and drops its entry', async () => {
    const { pool, connect } = stalling();

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE - 1);
    expect(pendingCheckouts(pool)).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);

    await result;
    expect(pendingCheckouts(pool)).toEqual([]);
  });

  it('answers a checkout that settles before the deadline', async () => {
    const { connect, calls } = stalling();
    const client = { release: jest.fn() };

    const result = connect();
    await jest.advanceTimersByTimeAsync(DEADLINE - 1);
    calls[0].resolve(client);

    await expect(result).resolves.toBe(client);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    expect(calls[0].client.connection.stream.destroy).not.toHaveBeenCalled();
  });

  it('frees the client it was opening and hands the slot on', async () => {
    const { pool, connect, calls } = stalling();
    const other = opening();
    pool._clients.push(other);

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    await result;

    // Only the attempt's own client leaves: another checkout's is not its own
    expect(pool._clients).toEqual([other]);
    expect(calls[0].client.connection.stream.destroy).toHaveBeenCalledWith(
      expect.any(CheckoutDeadlineError)
    );
    expect(other.connection.stream.destroy).not.toHaveBeenCalled();
    expect(pool._pulseQueue).toHaveBeenCalledTimes(1);
  });

  it('leaves a client that finished connecting in the pool', async () => {
    const { pool, connect, calls } = stalling();

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    calls[0].client._connecting = false;
    calls[0].client._connected = true;
    await jest.advanceTimersByTimeAsync(DEADLINE);
    await result;

    expect(pool._clients).toEqual([calls[0].client]);
    expect(pool._pulseQueue).not.toHaveBeenCalled();
  });

  it('releases a client that comes after the deadline clean, to idle', async () => {
    const { connect, calls } = stalling();
    const late = { release: jest.fn() };

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    await result;
    calls[0].resolve(late);
    await jest.advanceTimersByTimeAsync(0);

    expect(late.release).toHaveBeenCalledWith(undefined);
  });

  it('closes a late client that already left the pool', async () => {
    const { connect, calls } = stalling();

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    await result;
    calls[0].resolve(calls[0].client);
    await jest.advanceTimersByTimeAsync(0);

    expect(calls[0].client.release).toHaveBeenCalledWith(
      expect.any(CheckoutDeadlineError)
    );
  });

  it('drops an error that comes after the deadline', async () => {
    const { connect, calls } = stalling();

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    calls[0].reject(new Error('Connection terminated'));

    await result;
  });

  it('tells of each deadline, marking the first', async () => {
    const onDeadline = jest.fn();
    const { connect } = stalling(undefined, onDeadline);

    const first = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    const second = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);
    await Promise.all([first, second]);

    expect(onDeadline.mock.calls).toEqual([
      [{ deadlineMs: DEADLINE, waitedMs: DEADLINE, freed: 1, first: true }],
      [{ deadlineMs: DEADLINE, waitedMs: DEADLINE, freed: 1, first: false }]
    ]);
  });

  it('fails the checkout even when freeing its client throws', async () => {
    const { pool, connect } = stalling();
    pool._pulseQueue.mockImplementation(() => {
      throw new Error('unexpected condition');
    });

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);

    await result;
  });

  it('fails the checkout even when the report throws', async () => {
    const onDeadline = jest.fn(() => {
      throw new Error('no logger');
    });
    const { connect } = stalling(undefined, onDeadline);

    const result = expect(connect()).rejects.toThrow(CheckoutDeadlineError);
    await jest.advanceTimersByTimeAsync(DEADLINE);

    await result;
  });

  it('sets no deadline without a connection timeout', async () => {
    const { pool, connect } = stalling({
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 0
    });

    void connect();
    await jest.advanceTimersByTimeAsync(DEADLINE * 10);

    expect(pendingCheckouts(pool)).toHaveLength(1);
    expect(pool._clients).toHaveLength(1);
  });
});

/** A guarded pool around a given connect, for the edge cases */
function setupWith(
  connect: jest.Mock,
  options: GuardedPool['options'] = { idleTimeoutMillis: 10_000 }
) {
  const pool = Object.assign(new EventEmitter(), {
    options,
    connect
  }) as unknown as GuardedPool & EventEmitter;
  installStaleClientGuard(pool);
  return pool;
}
