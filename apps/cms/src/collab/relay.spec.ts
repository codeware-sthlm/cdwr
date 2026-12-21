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
        handlers.notification?.({ payload: values?.[1] as string });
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
