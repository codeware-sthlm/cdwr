/** @jest-environment node */
import { EventEmitter } from 'node:events';

import {
  type HolderPool,
  MAX_HOLDERS,
  QUERY_CHARS,
  installPoolHolders,
  poolHolders,
  resetPoolHolders
} from './pool-holders';

type Client = { query: jest.Mock };

const setup = () => {
  const pool = new EventEmitter();
  installPoolHolders(pool as unknown as HolderPool);

  const checkOut = (query: jest.Mock = jest.fn(async () => ({ rows: [] }))) => {
    const client: Client = { query };
    pool.emit('acquire', client);
    return client;
  };
  const release = (client: Client) => pool.emit('release', undefined, client);

  return { pool, checkOut, release };
};

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  resetPoolHolders();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('poolHolders', () => {
  it('is empty while nothing is checked out', () => {
    setup();
    expect(poolHolders()).toEqual([]);
  });

  it('names a checked-out client, its last query and how long each took', async () => {
    const { checkOut } = setup();
    const client = checkOut();

    jest.advanceTimersByTime(1_000);
    await client.query({ text: 'select "id" from "tenants"', values: [] });
    jest.advanceTimersByTime(2_000);

    expect(poolHolders()).toEqual([
      {
        heldMs: 3_000,
        query: 'select "id" from "tenants"',
        queryMs: 2_000,
        running: false,
        inTransaction: false
      }
    ]);
  });

  it('forgets a client once it is released', () => {
    const { checkOut, release } = setup();
    const client = checkOut();

    release(client);

    expect(poolHolders()).toEqual([]);
  });

  it('shows a query that has not answered as running', () => {
    const { checkOut } = setup();
    const client = checkOut(jest.fn(() => new Promise(() => undefined)));

    void client.query('select pg_sleep(60)');

    expect(poolHolders()[0]).toMatchObject({
      query: 'select pg_sleep(60)',
      running: true
    });
  });

  it('keeps a queued query running when an earlier one answers', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { checkOut } = setup();
    const client = checkOut(
      jest
        .fn()
        .mockImplementationOnce(
          () => new Promise((resolve) => (answer = resolve))
        )
        .mockImplementationOnce(() => new Promise(() => undefined))
    );

    const first = client.query('select 1');
    void client.query('select 2');
    answer({ rows: [] });
    await first;

    expect(poolHolders()[0]).toMatchObject({
      query: 'select 2',
      running: true
    });
  });

  it('names the oldest query not answered, not one queued behind it', () => {
    const { checkOut } = setup();
    const client = checkOut(jest.fn(() => new Promise(() => undefined)));

    void client.query('select pg_sleep(60)');
    jest.advanceTimersByTime(5_000);
    void client.query('select 2');

    expect(poolHolders()[0]).toMatchObject({
      query: 'select pg_sleep(60)',
      queryMs: 5_000,
      running: true
    });
  });

  it('counts a transaction boundary only once it succeeded', async () => {
    const { checkOut } = setup();
    const client = checkOut(
      jest
        .fn()
        .mockRejectedValueOnce(new Error('no'))
        .mockResolvedValueOnce({ rows: [] })
        .mockImplementationOnce(() => new Promise(() => undefined))
    );

    await expect(client.query('begin')).rejects.toThrow('no');
    expect(poolHolders()[0]?.inTransaction).toBe(false);

    await client.query('begin');
    void client.query('commit');
    expect(poolHolders()[0]).toMatchObject({
      query: 'commit',
      running: true,
      inTransaction: true
    });
  });

  it('redacts string literals', async () => {
    const { checkOut } = setup();
    const client = checkOut();

    await client.query(
      "select * from users where email = 'a@b.se' and note = 'it''s' and key = 'cut"
    );

    expect(poolHolders()[0]?.query).toBe(
      "select * from users where email = '?' and note = '?' and key = '?'"
    );
  });

  it('settles a failed query, and the caller still sees the failure', async () => {
    const { checkOut } = setup();
    const client = checkOut(
      jest.fn(async () => Promise.reject(new Error('x')))
    );

    await expect(client.query('select 1')).rejects.toThrow('x');

    expect(poolHolders()[0]).toMatchObject({ running: false });
  });

  it('settles a query that answers through a callback', () => {
    const { checkOut } = setup();
    const client = checkOut(
      jest.fn((_text: string, callback: (error: null) => void) =>
        callback(null)
      )
    );
    const callback = jest.fn();

    client.query('select 1', callback);

    expect(callback).toHaveBeenCalledWith(null);
    expect(poolHolders()[0]).toMatchObject({ running: false });
  });

  it('keeps a transaction open from BEGIN to COMMIT or ROLLBACK, past a savepoint rollback', async () => {
    const { checkOut } = setup();
    const client = checkOut();
    const open = () => poolHolders()[0]?.inTransaction;

    await client.query('begin');
    expect(open()).toBe(true);
    await client.query('savepoint sp1');
    await client.query('rollback to savepoint sp1');
    expect(open()).toBe(true);
    await client.query('COMMIT');
    expect(open()).toBe(false);
    await client.query('BEGIN');
    await client.query('rollback');
    expect(open()).toBe(false);
  });

  it('starts every checkout fresh, though pg reuses the client', async () => {
    const { checkOut, release, pool } = setup();
    const client = checkOut();
    await client.query('begin');
    release(client);

    pool.emit('acquire', client);

    expect(poolHolders()).toEqual([
      {
        heldMs: 0,
        query: null,
        queryMs: null,
        running: false,
        inTransaction: false
      }
    ]);
  });

  it('wraps a reused client once', async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    const { checkOut, release, pool } = setup();
    const client = checkOut(query);
    const wrapped = client.query;
    release(client);

    pool.emit('acquire', client);
    await client.query('select 1');

    expect(client.query).toBe(wrapped);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('cuts the query text', async () => {
    const { checkOut } = setup();
    const client = checkOut();

    await client.query('x'.repeat(QUERY_CHARS + 50));

    expect(poolHolders()[0]?.query).toBe('x'.repeat(QUERY_CHARS));
  });

  it('lists the longest held first, at most a pool of them', () => {
    const { checkOut } = setup();
    const clients = Array.from({ length: MAX_HOLDERS + 2 }, (_, index) => {
      jest.advanceTimersByTime(1_000);
      const client = checkOut();
      void client.query(`select ${index}`);
      return client;
    });

    const holders = poolHolders();

    expect(clients).toHaveLength(MAX_HOLDERS + 2);
    expect(holders.map((holder) => holder.query)).toEqual(
      Array.from({ length: MAX_HOLDERS }, (_, index) => `select ${index}`)
    );
  });

  it('records nothing from a client checked out before it was installed', async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    const client: Client = { query };
    setup();

    await client.query('select 1');

    expect(poolHolders()).toEqual([]);
    expect(query).toHaveBeenCalledWith('select 1');
  });

  it('installs once per pool', () => {
    const pool = new EventEmitter();
    installPoolHolders(pool as unknown as HolderPool);
    installPoolHolders(pool as unknown as HolderPool);

    expect(pool.listenerCount('acquire')).toBe(1);
  });
});
