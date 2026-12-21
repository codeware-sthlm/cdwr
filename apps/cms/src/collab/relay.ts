import { randomUUID } from 'node:crypto';

import {
  NOTIFY_INLINE_BYTES,
  type ServerMessage
} from '@codeware/app-cms/util/collab';

/** The Postgres channel every cms machine listens on */
export const COLLAB_CHANNEL = 'cdwr_collab';

/** The longest wait between two reconnect attempts */
const MAX_BACKOFF_MS = 30_000;

/** Characters of base64 in one chunk, well under the 8000 byte notify limit */
const CHUNK_CHARS = 6000;

/** A message needing more chunks than this is refused */
const MAX_PARTS = 256;

/** Unfinished messages kept at once, the oldest dropped first */
const MAX_PARTIALS = 16;

/** An unfinished message is dropped after this long */
const PARTIAL_TTL_MS = 10_000;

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

/** One piece of a message too large for a single notification */
type Chunk = {
  room: string;
  part: { id: string; i: number; n: number };
  data: string;
};

type Unfinished = {
  room: string;
  n: number;
  parts: string[];
  started: number;
};

/**
 * The notification payloads that carry a message to a room, in send order: one
 * when it fits, else base64 chunks.
 *
 * Everything that notifies the channel builds its payloads here, so a sender
 * outside the relay stays in step with what the relay receives.
 */
export const notifyPayloads = (
  room: string,
  message: ServerMessage
): string[] => {
  const text = JSON.stringify({ room, message } satisfies Envelope);
  if (Buffer.byteLength(text) <= NOTIFY_INLINE_BYTES) {
    return [text];
  }

  const encoded = Buffer.from(JSON.stringify(message)).toString('base64');
  const n = Math.ceil(encoded.length / CHUNK_CHARS);
  if (n > MAX_PARTS) {
    throw new Error(`Collab message needs ${n} parts, over ${MAX_PARTS}`);
  }
  const id = randomUUID();
  return Array.from({ length: n }, (_, i) =>
    JSON.stringify({
      room,
      part: { id, i, n },
      data: encoded.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS)
    } satisfies Chunk)
  );
};

/**
 * A relay between the cms machines, over Postgres `LISTEN`/`NOTIFY`.
 *
 * One client per process listens, started by the first subscriber or send.
 * Every message goes through `pg_notify`, also to a room on the same machine,
 * so every machine sees the same order. A lost connection is opened again with
 * backoff while anyone listens; what was sent meanwhile is lost, which the
 * protocol allows for, since each tab resends its whole state.
 *
 * A message too large for one notification is sent as base64 chunks in one
 * statement. That is one transaction, so the chunks reach every listener
 * contiguous and in order, and a receiver can join them without reordering.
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

  const partials = new Map<string, Unfinished>();

  /** The whole message once its last chunk arrives, else `undefined` */
  const collect = (envelope: Chunk): ServerMessage | undefined => {
    const { room, part, data } = envelope;
    if (typeof part !== 'object' || part === null) return;
    const { id, i, n } = part;
    if (typeof data !== 'string' || data.length > CHUNK_CHARS) return;
    if (typeof id !== 'string' || id.length > 64) return;
    if (typeof i !== 'number' || !Number.isInteger(i)) return;
    if (typeof n !== 'number' || !Number.isInteger(n)) return;
    if (n < 1 || n > MAX_PARTS || i < 0 || i >= n) return;

    // Oldest first, so the first fresh one ends the sweep
    const now = Date.now();
    for (const [key, old] of partials) {
      if (now - old.started <= PARTIAL_TTL_MS) break;
      partials.delete(key);
    }

    let partial = partials.get(id);
    if (i === 0) {
      partials.delete(id);
      partial = { room, n, parts: [], started: now };
      partials.set(id, partial);
      while (partials.size > MAX_PARTIALS) {
        const oldest = partials.keys().next();
        if (oldest.done) break;
        partials.delete(oldest.value);
      }
    } else if (
      !partial ||
      partial.room !== room ||
      partial.n !== n ||
      partial.parts.length !== i
    ) {
      partials.delete(id);
      return;
    }

    partial.parts.push(data);
    if (i < n - 1) return;

    partials.delete(id);
    try {
      return JSON.parse(
        Buffer.from(partial.parts.join(''), 'base64').toString('utf8')
      );
    } catch {
      return;
    }
  };

  const deliver = (payload: string | undefined) => {
    if (!payload) return;
    let envelope: Envelope | Chunk;
    try {
      envelope = JSON.parse(payload);
    } catch {
      return;
    }
    // Anyone with the database can notify; a `null` or a bare value must not
    // throw in the client's event handler
    if (typeof envelope !== 'object' || envelope === null) return;
    if (typeof envelope.room !== 'string') return;

    let message: ServerMessage | undefined;
    if ('part' in envelope) {
      message = collect(envelope);
      if (message === undefined) return;
    } else {
      message = envelope.message;
    }
    for (const listener of rooms.get(envelope.room) ?? []) {
      try {
        listener(message);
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
    partials.clear();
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
      const chunks = notifyPayloads(room, message);
      if (chunks.length === 1) {
        const client = await connect();
        await client.query('SELECT pg_notify($1, $2)', [
          COLLAB_CHANNEL,
          chunks[0]
        ]);
        return;
      }

      const client = await connect();
      // One statement, not BEGIN/COMMIT: the client is shared by concurrent
      // publishes, and a single statement is one transaction
      await client.query(
        'SELECT pg_notify($1, x) FROM unnest($2::text[]) WITH ORDINALITY AS t(x, ord) ORDER BY ord',
        [COLLAB_CHANNEL, chunks]
      );
    }
  };
};
