// @vitest-environment node
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';
import { vi } from 'vitest';

import { collabRelay } from '../../../../../../collab/collab-relay';
import {
  type RoomUser,
  resolveRoom
} from '../../../../../../collab/room-access';

import { GET } from './route';

vi.mock('payload', () => ({ getPayload: vi.fn() }));
vi.mock('../../../../../../payload.config', () => ({ default: {} }));
vi.mock('../../../../../../collab/collab-relay', () => ({
  collabRelay: vi.fn()
}));
vi.mock('../../../../../../collab/room-access', () => ({
  resolveRoom: vi.fn()
}));

const unsubscribe = vi.fn();
const relay = { subscribe: vi.fn(), publish: vi.fn() };
const viewer = { id: '3', name: 'Ada', color: '#123456' };
const user = { id: 3, name: 'Ada' } as unknown as RoomUser;

const decoder = new TextDecoder();

const readText = async (response: Response) => {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  return decoder.decode(value);
};

let abort: AbortController;

beforeEach(() => {
  vi.resetAllMocks();
  abort = new AbortController();
  vi.mocked(getPayload).mockResolvedValue({} as never);
  vi.mocked(collabRelay).mockReturnValue(relay as never);
  vi.mocked(resolveRoom).mockResolvedValue({
    room: '7:pages:12',
    viewer,
    user
  });
  relay.subscribe.mockReturnValue(unsubscribe);
});

afterEach(() => {
  // Closes the stream, which clears its ping interval and lifetime timeout
  abort.abort();
});

const openWithSignal = () =>
  GET(
    new NextRequest('https://cms.example/api/collab/pages/12/events', {
      signal: abort.signal
    }),
    { params: Promise.resolve({ collection: 'pages', id: '12' }) }
  );

describe('GET /api/collab/[collection]/[id]/events', () => {
  it('is not found without access, and subscribes to nothing', async () => {
    vi.mocked(resolveRoom).mockResolvedValue(null);

    const response = await openWithSignal();

    expect(response.status).toBe(404);
    expect(relay.subscribe).not.toHaveBeenCalled();
  });

  it('opens an event stream that starts with the viewer', async () => {
    const response = await openWithSignal();

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^text\/event-stream/);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    const text = await readText(response);
    expect(text).toContain('event: ready\n');
    expect(text).toContain(`data: ${JSON.stringify({ self: viewer })}\n\n`);
    expect(relay.subscribe).toHaveBeenCalledWith(
      '7:pages:12',
      expect.any(Function)
    );
  });

  it('writes a relayed message as a data event', async () => {
    const response = await openWithSignal();
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read(); // ready
    const message = { type: 'leave', tab: 'tab-1', from: viewer, at: 5 };

    const listener = relay.subscribe.mock.calls[0][1] as (m: unknown) => void;
    listener(message);

    const { value } = await reader.read();
    expect(decoder.decode(value)).toBe(`data: ${JSON.stringify(message)}\n\n`);
    reader.releaseLock();
  });

  it('unsubscribes when the request is aborted', async () => {
    await openWithSignal();
    expect(unsubscribe).not.toHaveBeenCalled();

    abort.abort();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('lets go at once of a client that left during the access check', async () => {
    abort.abort();

    await openWithSignal();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('closes once a recheck finds the access gone', async () => {
    vi.useFakeTimers();
    try {
      await openWithSignal();
      vi.mocked(resolveRoom).mockResolvedValue(null);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('unsubscribes when the client cancels the stream', async () => {
    const response = await openWithSignal();

    await (response.body as ReadableStream<Uint8Array>).cancel();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
