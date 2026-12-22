/** @jest-environment node */
import { type Server, type Socket, createServer } from 'node:net';

import pg from 'pg';

import {
  CheckoutDeadlineError,
  type GuardedPool,
  freeOpeningClients
} from './stale-clients';

/**
 * A server that answers pg's SSL request with `S` and then says nothing, so
 * the TLS handshake stalls, as one lost to a machine suspend does
 */
const stallingServer = async () => {
  const sockets: Array<Socket> = [];
  const server: Server = createServer((socket) => {
    sockets.push(socket);
    socket.once('data', () => socket.write('S'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('no port');
  }
  const close = () =>
    new Promise<void>((resolve) => {
      sockets.forEach((socket) => socket.destroy());
      server.close(() => resolve());
    });
  return { port: address.port, close };
};

const TIMEOUT_MS = 200;

/** Settles with what `connect` did, or `pending` once `wait` ms passed */
const settle = (connect: Promise<unknown>, wait: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    connect.then(
      () => 'connected',
      (error: Error) => error.message
    ),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve('pending'), wait);
    })
  ]).finally(() => clearTimeout(timer));
};

describe('pg-pool against a stalled TLS handshake', () => {
  // pg-pool's timer destroys the TLS socket, which closes the raw socket pg
  // listens on, so the checkout fails and frees its slot (CMS-2Y's stuck
  // checkout is not this)
  it('fails a new client at its connection timeout and frees the slot', async () => {
    const server = await stallingServer();
    const pool = new pg.Pool({
      host: '127.0.0.1',
      port: server.port,
      user: 'u',
      database: 'd',
      ssl: { rejectUnauthorized: false },
      max: 1,
      connectionTimeoutMillis: TIMEOUT_MS
    });

    try {
      expect(await settle(pool.connect(), TIMEOUT_MS * 10)).toBe(
        'Connection terminated due to connection timeout'
      );
      expect(pool.totalCount).toBe(0);
    } finally {
      await pool.end();
      await server.close();
    }
  }, 10_000);

  // The guard's deadline reads private pg and pg-pool fields: an upgrade that
  // renames them fails here instead of in production
  it('lets the guard free a client still opening', async () => {
    const server = await stallingServer();
    // No timeout, so nothing but the guard ends the connect
    const pool = new pg.Pool({
      host: '127.0.0.1',
      port: server.port,
      user: 'u',
      database: 'd',
      ssl: { rejectUnauthorized: false },
      max: 1
    });
    const guarded = pool as unknown as GuardedPool;

    try {
      const connect = settle(pool.connect(), TIMEOUT_MS * 10);
      // Past the `S`, into the TLS handshake
      await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS));
      const clients = [...(guarded._clients ?? [])];
      expect(clients).toHaveLength(1);
      expect(clients[0]).toMatchObject({
        _connecting: true,
        _connected: false
      });
      expect(typeof guarded._pulseQueue).toBe('function');

      const error = new CheckoutDeadlineError(TIMEOUT_MS);
      expect(freeOpeningClients(guarded, clients, error)).toEqual(clients);

      expect(pool.totalCount).toBe(0);
      expect(await connect).toBe(error.message);
    } finally {
      await pool.end();
      await server.close();
    }
  }, 10_000);
});
