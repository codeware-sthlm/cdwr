import type { ServerMessage } from '@codeware/app-cms/util/collab';

/** The Postgres channel every cms machine listens on */
export const COLLAB_CHANNEL = 'cdwr_collab';

/** The longest wait between two reconnect attempts */
const MAX_BACKOFF_MS = 30_000;

/** What the relay needs of a `pg` client, so a spec can hand it a fake */
export type RelayClient = {
  connect(): Promise<unknown>;
  query(text: string, values?: unknown[]): Promise<unknown>;
  on(event: 'notification', listener: (n: { payload?: string }) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'end', listener: () => void): void;
  end(): Promise<void>;
};

export type RelayListener = (message: ServerMessage) => void;

export type Relay = {
  /** Listens to a room until the returned function is called */
  subscribe(room: string, listener: RelayListener): () => void;
  /** Sends to every subscriber of the room on every machine, this one included */
  publish(room: string, message: ServerMessage): Promise<void>;
};

type Envelope = { room: string; message: ServerMessage };

/**
 * A relay between the cms machines, over Postgres `LISTEN`/`NOTIFY`.
 *
 * One client per process listens, started by the first subscriber or send.
 * Every message goes through `pg_notify`, also to a room on the same machine,
 * so every machine sees the same order. A lost connection is opened again with
 * backoff while anyone listens; what was sent meanwhile is lost, which the
 * protocol allows for, since each tab resends its whole state.
 *
 * @param createClient - Makes a new, unconnected client
 */
export const createRelay = (
  createClient: () => RelayClient,
  { log = console }: { log?: Pick<Console, 'warn'> } = {}
): Relay => {
  const rooms = new Map<string, Set<RelayListener>>();
  let connection: Promise<RelayClient> | null = null;
  let current: RelayClient | null = null;
  let backoff = 1000;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const deliver = (payload: string | undefined) => {
    if (!payload) return;
    let envelope: Envelope;
    try {
      envelope = JSON.parse(payload);
    } catch {
      return;
    }
    // Anyone with the database can notify; a `null` or a bare value must not
    // throw in the client's event handler
    if (typeof envelope !== 'object' || envelope === null) return;
    if (typeof envelope.room !== 'string') return;
    for (const listener of rooms.get(envelope.room) ?? []) {
      try {
        listener(envelope.message);
      } catch (error) {
        log.warn('[collab] listener failed:', error);
      }
    }
  };

  const lost = (client: RelayClient) => {
    // An old client's late error or end must not drop the new one
    if (client !== current) return;
    current = null;
    connection = null;
    client.end().catch(() => undefined);
    if (rooms.size > 0 && !retry) {
      retry = setTimeout(() => {
        retry = null;
        if (rooms.size > 0) connect().catch(() => undefined);
      }, backoff);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    }
  };

  const connect = (): Promise<RelayClient> => {
    if (connection) return connection;
    const client = createClient();
    current = client;
    const opening = (async () => {
      client.on('notification', (n) => deliver(n.payload));
      client.on('error', (error) => {
        log.warn('[collab] relay connection lost:', error.message);
        lost(client);
      });
      client.on('end', () => lost(client));
      await client.connect();
      await client.query(`LISTEN ${COLLAB_CHANNEL}`);
      backoff = 1000;
      return client;
    })();
    connection = opening;
    opening.catch((error) => {
      log.warn('[collab] relay could not connect:', error?.message ?? error);
      lost(client);
    });
    return opening;
  };

  return {
    subscribe(room, listener) {
      let listeners = rooms.get(room);
      if (!listeners) {
        listeners = new Set();
        rooms.set(room, listeners);
      }
      listeners.add(listener);
      connect().catch(() => undefined);

      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && rooms.get(room) === listeners) {
          rooms.delete(room);
        }
      };
    },

    async publish(room, message) {
      const client = await connect();
      await client.query('SELECT pg_notify($1, $2)', [
        COLLAB_CHANNEL,
        JSON.stringify({ room, message } satisfies Envelope)
      ]);
    }
  };
};
