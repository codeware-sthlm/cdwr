// @vitest-environment node
import { RATE_LIMIT_PER_SECOND } from '@codeware/app-cms/util/collab';
import { resetRateLimits } from '@codeware/shared/util/human-check';
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';
import { vi } from 'vitest';

import { collabRelay } from '../../../../../collab/collab-relay';
import { type RoomUser, resolveRoom } from '../../../../../collab/room-access';

import { POST } from './route';

vi.mock('payload', () => ({ getPayload: vi.fn() }));
vi.mock('../../../../../payload.config', () => ({ default: {} }));
vi.mock('../../../../../collab/collab-relay', () => ({
  collabRelay: vi.fn()
}));
vi.mock('../../../../../collab/room-access', () => ({
  resolveRoom: vi.fn()
}));

const relay = { subscribe: vi.fn(), publish: vi.fn() };
const viewer = { id: '3', name: 'Ada', color: '#123456' };
const user = { id: 3, name: 'Ada' } as unknown as RoomUser;

const state = {
  type: 'state',
  tab: 'tab-1',
  state: { focus: 'title', idle: false }
};

const send = (body: unknown) =>
  POST(
    new NextRequest('https://cms.example/api/collab/pages/12', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body)
    }),
    { params: Promise.resolve({ collection: 'pages', id: '12' }) }
  );

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.mocked(getPayload).mockResolvedValue({} as never);
  vi.mocked(collabRelay).mockReturnValue(relay as never);
  vi.mocked(resolveRoom).mockResolvedValue({
    room: '7:pages:12',
    viewer,
    user
  });
  relay.publish.mockResolvedValue(undefined);
});

describe('POST /api/collab/[collection]/[id]', () => {
  it('is not found without access, and publishes nothing', async () => {
    vi.mocked(resolveRoom).mockResolvedValue(null);

    const response = await send(state);

    expect(response.status).toBe(404);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('refuses a body over 1 KB before authenticating', async () => {
    const response = await send(JSON.stringify({ pad: 'x'.repeat(2000) }));

    expect(response.status).toBe(413);
    expect(getPayload).not.toHaveBeenCalled();
    expect(resolveRoom).not.toHaveBeenCalled();
  });

  it('refuses invalid json', async () => {
    expect((await send('{nope')).status).toBe(400);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('refuses a message type the protocol does not know', async () => {
    const response = await send({ type: 'shout', tab: 'tab-1' });

    expect(response.status).toBe(400);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('refuses an edit message, which has its own route', async () => {
    const response = await send({
      type: 'row-remove',
      tab: 'tab-1',
      seq: 1,
      locale: null,
      path: 'layout',
      rowId: 'r1'
    });

    expect(response.status).toBe(400);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('publishes to the room as the viewer, whatever the body claims', async () => {
    const response = await send({
      ...state,
      from: { id: '999', name: 'Mallory', color: '#f00' }
    });

    expect(response.status).toBe(204);
    expect(relay.publish).toHaveBeenCalledTimes(1);
    const [room, message] = relay.publish.mock.calls[0];
    expect(room).toBe('7:pages:12');
    expect(message).toEqual({
      ...state,
      from: viewer,
      at: expect.any(Number)
    });
  });

  it('answers 429 past two tabs’ worth of messages a second from one user', async () => {
    const limit = RATE_LIMIT_PER_SECOND * 2;
    for (let i = 0; i < limit; i++) {
      expect((await send(state)).status).toBe(204);
    }

    const response = await send(state);

    expect(response.status).toBe(429);
    expect(relay.publish).toHaveBeenCalledTimes(limit);
  });

  it('gives a new tab id no fresh allowance', async () => {
    for (let i = 0; i < RATE_LIMIT_PER_SECOND * 2; i++) {
      await send({ ...state, tab: `tab-${i}` });
    }

    const response = await send({ ...state, tab: 'tab-new' });

    expect(response.status).toBe(429);
  });

  it('answers 503 when the relay cannot publish', async () => {
    relay.publish.mockRejectedValue(new Error('down'));

    expect((await send(state)).status).toBe(503);
  });

  it('answers 204 with no-store on success', async () => {
    const response = await send(state);

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
