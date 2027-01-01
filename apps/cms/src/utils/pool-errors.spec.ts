// @vitest-environment node
import { EventEmitter } from 'node:events';

import { vi } from 'vitest';

import {
  type ErrorPool,
  type PoolError,
  installPoolErrorGuard,
  reportPoolError
} from './pool-errors';
import {
  type HolderPool,
  type PoolHolder,
  installPoolHolders,
  resetPoolHolders
} from './pool-holders';

class FakeClient extends EventEmitter {
  host = 'pg.internal';
  port = 5432;
  user = 'cms';
  password = 'secret';
  query = vi.fn(async (_text: string) => ({ rows: [] }));
}

const timeout = () =>
  Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT' });

const setup = () => {
  const pool = new EventEmitter();
  const report = vi.fn();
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
  vi.useFakeTimers({ now: 1_000_000 });
  resetPoolHolders();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reportPoolError', () => {
  const poolError = (overrides: Partial<PoolError>): PoolError => ({
    error: timeout(),
    state: 'idle',
    code: 'ETIMEDOUT',
    host: 'pg.internal',
    port: 5432,
    holder: null,
    ...overrides
  });
  const sinks = () => ({ warn: vi.fn(), capture: vi.fn() });

  it('logs an idle error without sending it to Sentry', () => {
    const s = sinks();
    reportPoolError(poolError({}), s);

    expect(s.warn).toHaveBeenCalledWith(
      'Pool client socket error (idle) on pg.internal:5432: ETIMEDOUT read ETIMEDOUT'
    );
    expect(s.capture).not.toHaveBeenCalled();
  });

  it('logs a held error and sends it with its own fingerprint', () => {
    const s = sinks();
    const error = timeout();
    const holder = {
      heldMs: 2_000,
      query: 'select 1',
      queryMs: 1_500,
      running: true,
      inTransaction: false
    } satisfies PoolHolder;
    reportPoolError(poolError({ error, state: 'held', holder }), s);

    expect(s.warn).toHaveBeenCalledWith(
      'Pool client socket error (held) on pg.internal:5432: ETIMEDOUT read ETIMEDOUT'
    );
    expect(s.capture).toHaveBeenCalledWith(error, {
      level: 'warning',
      tags: { 'pool.error': 'held' },
      extra: { code: 'ETIMEDOUT', host: 'pg.internal', port: 5432, holder },
      fingerprint: ['pool-error', 'held', 'ETIMEDOUT']
    });
  });

  it('names an unknown socket and leaves out a missing code', () => {
    const s = sinks();
    reportPoolError(
      poolError({
        error: new Error('boom'),
        code: null,
        host: null,
        port: null
      }),
      s
    );

    expect(s.warn).toHaveBeenCalledWith(
      'Pool client socket error (idle) on an unknown socket: boom'
    );
  });
});

describe('installPoolErrorGuard', () => {
  it('reports an idle client error re-emitted on the pool instead of throwing', () => {
    const { pool, report } = setup();
    const error = timeout();

    expect(() => pool.emit('error', error, new FakeClient())).not.toThrow();
    expect(report).toHaveBeenCalledWith({
      error: expect.any(Error),
      state: 'idle',
      code: 'ETIMEDOUT',
      host: 'pg.internal',
      port: 5432,
      holder: null
    });
    expect(report.mock.calls[0][0].error).toMatchObject({
      message: error.message,
      code: 'ETIMEDOUT'
    });
  });

  it('reports a checked-out client error with its holder entry', async () => {
    const { report, checkOut } = setup();
    const client = checkOut();
    await client.query('select 1');
    vi.advanceTimersByTime(2_000);
    const error = timeout();

    expect(() => client.emit('error', error)).not.toThrow();
    expect(report).toHaveBeenCalledWith({
      error: expect.any(Error),
      state: 'held',
      code: 'ETIMEDOUT',
      host: 'pg.internal',
      port: 5432,
      holder: expect.objectContaining({ heldMs: 2_000, query: 'select 1' })
    });
    expect(report.mock.calls[0][0].error).toMatchObject({
      message: error.message,
      code: 'ETIMEDOUT'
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
      error: expect.any(Error),
      state: 'idle',
      code: null,
      host: null,
      port: null,
      holder: null
    });
    expect(report.mock.calls[0][0].error).toMatchObject({
      message: error.message
    });
  });
});
