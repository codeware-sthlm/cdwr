/** @jest-environment node */
import { EventEmitter } from 'node:events';

import { type ErrorPool, installPoolErrorGuard } from './pool-errors';
import {
  type HolderPool,
  installPoolHolders,
  resetPoolHolders
} from './pool-holders';

class FakeClient extends EventEmitter {
  host = 'pg.internal';
  port = 5432;
  user = 'cms';
  password = 'secret';
  query = jest.fn(async (_text: string) => ({ rows: [] }));
}

const timeout = () =>
  Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT' });

const setup = () => {
  const pool = new EventEmitter();
  const report = jest.fn();
  installPoolHolders(pool as unknown as HolderPool);
  installPoolErrorGuard(pool as unknown as ErrorPool, report);

  const checkOut = () => {
    const client = new FakeClient();
    pool.emit('acquire', client);
    return client;
  };
  const release = (client: FakeClient) =>
    pool.emit('release', undefined, client);

  return { pool, report, checkOut, release };
};

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  resetPoolHolders();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('installPoolErrorGuard', () => {
  it('reports an idle client error re-emitted on the pool instead of throwing', () => {
    const { pool, report } = setup();
    const error = timeout();

    expect(() => pool.emit('error', error, new FakeClient())).not.toThrow();
    expect(report).toHaveBeenCalledWith({
      error,
      state: 'idle',
      code: 'ETIMEDOUT',
      host: 'pg.internal',
      port: 5432,
      holder: null
    });
  });

  it('reports a checked-out client error with its holder entry', async () => {
    const { report, checkOut } = setup();
    const client = checkOut();
    await client.query('select 1');
    jest.advanceTimersByTime(2_000);
    const error = timeout();

    expect(() => client.emit('error', error)).not.toThrow();
    expect(report).toHaveBeenCalledWith({
      error,
      state: 'held',
      code: 'ETIMEDOUT',
      host: 'pg.internal',
      port: 5432,
      holder: expect.objectContaining({ heldMs: 2_000, query: 'select 1' })
    });
  });

  it('never reports the user or password', () => {
    const { pool, report } = setup();
    const client = new FakeClient();
    // As pg-pool's idle listener does
    const error = Object.assign(timeout(), { client });
    pool.emit('error', error, client);

    const reported = report.mock.calls[0][0];
    expect(reported.error).not.toBe(error);
    expect(reported.error).not.toHaveProperty('client');
    expect(reported.error.stack).toBe(error.stack);
    const text = JSON.stringify({ ...reported, error: { ...reported.error } });
    expect(text).not.toContain('cms');
    expect(text).not.toContain('secret');
  });

  it('reports a client once when its socket failure emits more errors', () => {
    const { report, checkOut } = setup();
    const client = checkOut();

    client.emit('error', timeout());
    client.emit('error', new Error('Connection terminated unexpectedly'));
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('swallows a report that throws', () => {
    const { pool, report, checkOut } = setup();
    report.mockImplementation(() => {
      throw new Error('sentry is down');
    });

    expect(() => pool.emit('error', timeout(), new FakeClient())).not.toThrow();
    expect(() => checkOut().emit('error', timeout())).not.toThrow();
  });

  it('removes the client listener on release', () => {
    const { checkOut, release } = setup();
    const client = checkOut();
    expect(client.listenerCount('error')).toBe(1);

    release(client);
    expect(client.listenerCount('error')).toBe(0);
  });

  it('does nothing on a second install', () => {
    const { pool, report, checkOut } = setup();
    installPoolErrorGuard(pool as unknown as ErrorPool, report);

    const client = checkOut();
    expect(client.listenerCount('error')).toBe(1);
    expect(pool.listenerCount('error')).toBe(1);
  });

  it('leaves out a code, host or port that is not there', () => {
    const { pool, report } = setup();
    const error = new Error('boom');
    pool.emit('error', error, {});

    expect(report).toHaveBeenCalledWith({
      error,
      state: 'idle',
      code: null,
      host: null,
      port: null,
      holder: null
    });
  });
});
