/** @jest-environment node */
import { EventEmitter } from 'node:events';

import {
  type GuardedPool,
  STALE_SLACK_MS,
  StaleClientError,
  installStaleClientGuard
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
