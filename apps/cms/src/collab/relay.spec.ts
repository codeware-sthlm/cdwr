/** @jest-environment node */
import type { ServerMessage } from '@codeware/app-cms/util/collab';

import { COLLAB_CHANNEL, type RelayClient, createRelay } from './relay';

type Handlers = {
  notification?: (n: { payload?: string }) => void;
  error?: (error: Error) => void;
  end?: () => void;
};

/** A client that loops every `pg_notify` back to its own listener, like Postgres */
const fakeClient = ({ fail = false } = {}) => {
  const handlers: Handlers = {};
  const client = {
    handlers,
    queries: [] as Array<{ text: string; values?: unknown[] }>,
    connect: jest.fn(async () => {
      if (fail) throw new Error('refused');
    }),
    query: jest.fn(async (text: string, values?: unknown[]) => {
      client.queries.push({ text, values });
      if (text.startsWith('SELECT pg_notify')) {
        // The chunked form notifies each array element in order
        for (const payload of [values?.[1]].flat() as string[]) {
          handlers.notification?.({ payload });
        }
      }
    }),
    on: jest.fn((event: keyof Handlers, listener: never) => {
      handlers[event] = listener;
    }),
    end: jest.fn(async () => undefined)
  };
  return client;
};

const message = (tab = 'a'): ServerMessage => ({
  type: 'state',
  tab,
  state: { focus: 'title', idle: false },
  from: { id: '1', name: 'Ada', color: '#000' },
  at: 1
});

/** A message whose json is about `size` bytes */
const bigMessage = (size: number): ServerMessage => ({
  type: 'state',
  tab: 'a',
  state: { focus: 'x'.repeat(size), idle: false },
  from: { id: '1', name: 'Ada', color: '#000' },
  at: 1
});

/** A message as two chunk payloads, the first of which may be sent alone */
const twoChunks = (id: string, room = '1:pages:1') => {
  const encoded = Buffer.from(JSON.stringify(message())).toString('base64');
  const half = Math.ceil(encoded.length / 2);
  const chunk = (i: number, data: string, n = 2) =>
    JSON.stringify({ room, part: { id, i, n }, data });
  return {
    first: chunk(0, encoded.slice(0, half)),
    second: chunk(1, encoded.slice(half)),
    chunk
  };
};

const log = { warn: jest.fn() };

const tick = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  log.warn.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('createRelay', () => {
  it('opens no connection before anyone listens or sends', () => {
    const create = jest.fn(() => fakeClient() as RelayClient);

    createRelay(create, { log });

    expect(create).not.toHaveBeenCalled();
  });

  it('listens on the channel once, for every room', async () => {
    const client = fakeClient();
    const create = jest.fn(() => client as RelayClient);
    const relay = createRelay(create, { log });

    relay.subscribe('1:pages:1', jest.fn());
    relay.subscribe('1:pages:2', jest.fn());
    await tick();

    expect(create).toHaveBeenCalledTimes(1);
    expect(client.queries).toEqual([{ text: `LISTEN ${COLLAB_CHANNEL}` }]);
  });

  it('delivers a message only to the subscribers of its room', async () => {
    const relay = createRelay(() => fakeClient() as RelayClient, { log });
    const inRoom = jest.fn();
    const elsewhere = jest.fn();
    relay.subscribe('1:pages:1', inRoom);
    relay.subscribe('1:pages:2', elsewhere);

    await relay.publish('1:pages:1', message());

    expect(inRoom).toHaveBeenCalledWith(message());
    expect(elsewhere).not.toHaveBeenCalled();
  });

  it('sends through pg_notify, also to a room on the same machine', async () => {
    const client = fakeClient();
    const relay = createRelay(() => client as RelayClient, { log });

    await relay.publish('1:pages:1', message());

    expect(client.queries).toContainEqual({
      text: 'SELECT pg_notify($1, $2)',
      values: [
        COLLAB_CHANNEL,
        JSON.stringify({ room: '1:pages:1', message: message() })
      ]
    });
  });

  it('stops delivering once unsubscribed', async () => {
    const relay = createRelay(() => fakeClient() as RelayClient, { log });
    const listener = jest.fn();
    const unsubscribe = relay.subscribe('1:pages:1', listener);

    unsubscribe();
    await relay.publish('1:pages:1', message());

    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores a notification that is not its own json', async () => {
    const client = fakeClient();
    const relay = createRelay(() => client as RelayClient, { log });
    const listener = jest.fn();
    relay.subscribe('1:pages:1', listener);
    await tick();

    client.handlers.notification?.({ payload: 'not json' });
    client.handlers.notification?.({});
    for (const payload of ['null', '42', '{"room":7}']) {
      expect(() => client.handlers.notification?.({ payload })).not.toThrow();
    }

    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps delivering to the others when one listener throws', async () => {
    const relay = createRelay(() => fakeClient() as RelayClient, { log });
    const listener = jest.fn();
    relay.subscribe('1:pages:1', () => {
      throw new Error('boom');
    });
    relay.subscribe('1:pages:1', listener);

    await relay.publish('1:pages:1', message());

    expect(listener).toHaveBeenCalled();
  });

  it('fails a send while the database refuses, and connects again on the next', async () => {
    const clients = [fakeClient({ fail: true }), fakeClient()];
    const relay = createRelay(() => clients.shift() as RelayClient, { log });

    await expect(relay.publish('1:pages:1', message())).rejects.toThrow(
      'refused'
    );
    await expect(relay.publish('1:pages:1', message())).resolves.toBe(
      undefined
    );
  });

  it('reconnects with backoff after a lost connection while anyone listens', async () => {
    jest.useFakeTimers();
    const first = fakeClient();
    const second = fakeClient();
    const clients = [first, second];
    const create = jest.fn(() => clients.shift() as RelayClient);
    const relay = createRelay(create, { log });
    const listener = jest.fn();
    relay.subscribe('1:pages:1', listener);
    await jest.advanceTimersByTimeAsync(0);

    first.handlers.error?.(new Error('terminated'));
    expect(first.end).toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(second.queries).toEqual([{ text: `LISTEN ${COLLAB_CHANNEL}` }]);

    // A late end from the old client leaves the new one alone
    first.handlers.end?.();
    await relay.publish('1:pages:1', message());
    expect(create).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  describe('chunked messages', () => {
    const subscribed = async () => {
      const client = fakeClient();
      const relay = createRelay(() => client as RelayClient, { log });
      const listener = jest.fn();
      relay.subscribe('1:pages:1', listener);
      await tick();
      const notify = (payload: string) =>
        client.handlers.notification?.({ payload });
      return { client, relay, listener, notify };
    };

    it('sends a message past the inline limit as chunks in one statement', async () => {
      const { client, relay, listener } = await subscribed();
      const large = bigMessage(20_000);

      await relay.publish('1:pages:1', large);

      const sent = client.queries.filter((q) => q.text.includes('unnest'));
      expect(sent).toHaveLength(1);
      const chunks = sent[0].values?.[1] as string[];
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(Buffer.byteLength(chunk)).toBeLessThan(8000);
      }
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(large);
    });

    it('keeps a message at the inline limit whole', async () => {
      const { client, relay } = await subscribed();

      await relay.publish('1:pages:1', bigMessage(100));

      expect(client.queries.some((q) => q.text.includes('unnest'))).toBe(false);
    });

    it('refuses a message needing more than 256 parts', async () => {
      const { client, relay } = await subscribed();

      await expect(
        relay.publish('1:pages:1', bigMessage(1_200_000))
      ).rejects.toThrow('parts');
      expect(client.queries.some((q) => q.text.includes('pg_notify'))).toBe(
        false
      );
    });

    it('delivers the joined message to its own room only', async () => {
      const { notify, listener } = await subscribed();
      const { first, second } = twoChunks('a');

      notify(first);
      expect(listener).not.toHaveBeenCalled();
      notify(second);

      expect(listener).toHaveBeenCalledWith(message());
    });

    it('drops a message that does not start at part 0', async () => {
      const { notify, listener } = await subscribed();
      const { second } = twoChunks('a');

      notify(second);

      expect(listener).not.toHaveBeenCalled();
    });

    it('drops a message with a skipped or repeated part', async () => {
      const { notify, listener } = await subscribed();
      const { first, second, chunk } = twoChunks('a');

      notify(first);
      notify(first.replace('"i":0', '"i":2').replace('"n":2', '"n":3'));
      notify(second);
      expect(listener).not.toHaveBeenCalled();

      notify(first);
      notify(chunk(1, 'AAAA', 3));
      notify(second);
      expect(listener).not.toHaveBeenCalled();
    });

    it('drops a message whose next part names another room', async () => {
      const { notify, listener } = await subscribed();
      const { first } = twoChunks('a');
      const other = twoChunks('a', '1:pages:2');

      notify(first);
      notify(other.second);

      expect(listener).not.toHaveBeenCalled();
    });

    it('drops a joined message that is not base64 json', async () => {
      const { notify, listener } = await subscribed();
      const { chunk } = twoChunks('a');

      notify(chunk(0, 'bm90IGpzb24'));
      notify(chunk(1, '='));

      expect(listener).not.toHaveBeenCalled();
    });

    it('ignores chunks with a bad shape', async () => {
      const { notify, listener } = await subscribed();

      for (const envelope of [
        { room: '1:pages:1', part: null, data: 'x' },
        { room: '1:pages:1', part: 'x', data: 'x' },
        { room: '1:pages:1', part: { id: 'a', i: 0, n: 2 } },
        { room: '1:pages:1', part: { id: 'a', i: '0', n: 2 }, data: 'x' },
        { room: '1:pages:1', part: { id: 'a', i: 0, n: 257 }, data: 'x' },
        { room: '1:pages:1', part: { id: 'a', i: 2, n: 2 }, data: 'x' },
        { room: '1:pages:1', part: { id: 1, i: 0, n: 2 }, data: 'x' },
        {
          room: '1:pages:1',
          part: { id: 'a', i: 0, n: 2 },
          data: 'x'.repeat(6001)
        }
      ]) {
        expect(() => notify(JSON.stringify(envelope))).not.toThrow();
      }

      expect(listener).not.toHaveBeenCalled();
    });

    it('drops an unfinished message after 10 s', async () => {
      const { notify, listener } = await subscribed();
      jest.useFakeTimers();
      const { first, second } = twoChunks('a');

      notify(first);
      await jest.advanceTimersByTimeAsync(10_001);
      notify(twoChunks('b').first);
      notify(second);

      expect(listener).not.toHaveBeenCalled();
    });

    it('keeps 16 unfinished messages and drops the oldest', async () => {
      const { notify, listener } = await subscribed();

      for (let i = 0; i < 17; i++) notify(twoChunks(`id-${i}`).first);

      notify(twoChunks('id-0').second);
      expect(listener).not.toHaveBeenCalled();
      notify(twoChunks('id-16').second);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  it('does not reconnect when nobody listens', async () => {
    jest.useFakeTimers();
    const client = fakeClient();
    const create = jest.fn(() => client as RelayClient);
    const relay = createRelay(create, { log });
    await relay.publish('1:pages:1', message());

    client.handlers.end?.();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(create).toHaveBeenCalledTimes(1);
  });
});
