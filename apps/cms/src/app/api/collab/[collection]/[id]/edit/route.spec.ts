// @vitest-environment node
import {
  EDIT_RATE_LIMIT_PER_SECOND,
  MAX_EDIT_BYTES,
  MAX_SYNC_BYTES
} from '@codeware/app-cms/util/collab';
import { resetRateLimits } from '@codeware/shared/util/human-check';
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';
import { vi } from 'vitest';

import { collabRelay } from '../../../../../../collab/collab-relay';
import { resolveEditAccess } from '../../../../../../collab/edit-access';
import {
  type RoomUser,
  resolveRoom
} from '../../../../../../collab/room-access';

import { POST } from './route';

vi.mock('payload', () => ({ getPayload: vi.fn() }));
vi.mock('../../../../../../payload.config', () => ({ default: {} }));
vi.mock('../../../../../../collab/collab-relay', () => ({
  collabRelay: vi.fn()
}));
vi.mock('../../../../../../collab/room-access', () => ({
  resolveRoom: vi.fn()
}));
vi.mock('../../../../../../collab/edit-access', () => ({
  resolveEditAccess: vi.fn()
}));

const relay = { subscribe: vi.fn(), publish: vi.fn() };
const viewer = { id: '3', name: 'Ada', color: '#123456' };
const user = { id: 3, name: 'Ada' } as unknown as RoomUser;
const allows = vi.fn();

const edit = {
  type: 'edit',
  tab: 'tab-1',
  seq: 1,
  locale: null,
  changes: [{ path: 'title', value: 'Hello' }]
};

const send = (body: unknown) =>
  POST(
    new NextRequest('https://cms.example/api/collab/pages/12/edit', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body)
    }),
    { params: Promise.resolve({ collection: 'pages', id: '12' }) }
  );

/** The wire paths the access check was asked about */
const asked = () => allows.mock.calls.map(([path]) => path);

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
  allows.mockReturnValue(true);
  vi.mocked(resolveEditAccess).mockResolvedValue({ allows });
  relay.publish.mockResolvedValue(undefined);
});

describe('POST /api/collab/[collection]/[id]/edit', () => {
  it('is not found without access to the room, and publishes nothing', async () => {
    vi.mocked(resolveRoom).mockResolvedValue(null);

    const response = await send(edit);

    expect(response.status).toBe(404);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('refuses a body over 1 MB before authenticating', async () => {
    const response = await send(
      JSON.stringify({ pad: 'x'.repeat(MAX_SYNC_BYTES + 1) })
    );

    expect(response.status).toBe(413);
    expect(getPayload).not.toHaveBeenCalled();
    expect(resolveRoom).not.toHaveBeenCalled();
  });

  it('refuses invalid json', async () => {
    expect((await send('{nope')).status).toBe(400);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown type', { type: 'shout', tab: 'tab-1' }],
    ['a presence message', { type: 'leave', tab: 'tab-1' }],
    ['an edit with no changes', { ...edit, changes: [] }]
  ])('refuses %s', async (_, body) => {
    expect((await send(body)).status).toBe(400);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('refuses an edit over the edit cap', async () => {
    const response = await send({
      ...edit,
      changes: [{ path: 'title', value: 'x'.repeat(MAX_EDIT_BYTES) }]
    });

    expect(response.status).toBe(413);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('measures the cap in bytes, not characters', async () => {
    // Two bytes each: fewer characters than the cap, more bytes
    const response = await send({
      ...edit,
      changes: [{ path: 'title', value: 'é'.repeat(MAX_EDIT_BYTES / 2) }]
    });

    expect(response.status).toBe(413);
  });

  it('accepts an edit just under the edit cap', async () => {
    const response = await send({
      ...edit,
      changes: [{ path: 'title', value: 'x'.repeat(MAX_EDIT_BYTES - 1024) }]
    });

    expect(response.status).toBe(204);
  });

  it('accepts a sync reply over the edit cap', async () => {
    const response = await send({
      type: 'sync-reply',
      tab: 'tab-1',
      locale: null,
      request: 'tab-2',
      to: 'tab-2',
      fields: [{ path: 'title', value: 'x'.repeat(MAX_EDIT_BYTES) }],
      rows: [],
      modified: true
    });

    expect(response.status).toBe(204);
  });

  it('is forbidden when the user may not update the document', async () => {
    vi.mocked(resolveEditAccess).mockResolvedValue(null);

    const response = await send(edit);

    expect(response.status).toBe(403);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('is forbidden when one field of the message is denied', async () => {
    allows.mockImplementation((path: string) => path !== 'locked');

    const response = await send({
      ...edit,
      changes: [...edit.changes, { path: 'locked', value: 'no' }]
    });

    expect(response.status).toBe(403);
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it.each([
    ['an edit', edit, ['title']],
    [
      'a row add, with its values',
      {
        type: 'row-add',
        tab: 'tab-1',
        seq: 1,
        locale: null,
        path: 'layout',
        rowId: 'r1',
        after: null,
        blockType: 'hero',
        values: { heading: 'Hi', 'columns.#c1.text': 'Text' }
      },
      ['layout', 'layout.#r1.heading', 'layout.#r1.columns.#c1.text']
    ],
    [
      'a row add, with its nested rows',
      {
        type: 'row-add',
        tab: 'tab-1',
        seq: 1,
        locale: null,
        path: 'layout',
        rowId: 'r1',
        after: null,
        blockType: 'hero',
        values: { 'columns.#c1.text': 'Text' },
        rows: [{ path: 'columns', ids: [{ id: 'c1', blockType: null }] }]
      },
      ['layout', 'layout.#r1.columns.#c1.text', 'layout.#r1.columns']
    ],
    [
      'a row move',
      {
        type: 'row-move',
        tab: 'tab-1',
        seq: 1,
        locale: null,
        path: 'layout',
        rowId: 'r1',
        after: null
      },
      ['layout']
    ],
    [
      'a row remove',
      {
        type: 'row-remove',
        tab: 'tab-1',
        seq: 1,
        locale: null,
        path: 'layout',
        rowId: 'r1'
      },
      ['layout']
    ],
    [
      'a sync reply',
      {
        type: 'sync-reply',
        tab: 'tab-1',
        locale: null,
        request: 'tab-2',
        to: 'tab-2',
        fields: [{ path: 'title', value: 'Hi' }],
        rows: [{ path: 'layout', ids: [{ id: 'r1', blockType: 'hero' }] }],
        modified: true
      },
      ['title', 'layout']
    ],
    [
      'a sync request',
      {
        type: 'sync-request',
        tab: 'tab-1',
        locale: null,
        request: 'tab-1'
      },
      []
    ],
    [
      'a saved state',
      { type: 'saved-state', tab: 'tab-1', versionId: 5, applied: {} },
      []
    ]
  ])('checks the wire paths of %s', async (_, body, paths) => {
    const response = await send(body);

    expect(response.status).toBe(204);
    expect(asked()).toEqual(paths);
  });

  it('publishes to the room as the viewer, whatever the body claims', async () => {
    const response = await send({
      ...edit,
      from: { id: '999', name: 'Mallory', color: '#f00' }
    });

    expect(response.status).toBe(204);
    expect(relay.publish).toHaveBeenCalledTimes(1);
    const [room, message] = relay.publish.mock.calls[0];
    expect(room).toBe('7:pages:12');
    expect(message).toEqual({ ...edit, from: viewer, at: expect.any(Number) });
  });

  it('answers 429 past two tabs’ worth of messages a second from one user', async () => {
    const limit = EDIT_RATE_LIMIT_PER_SECOND * 2;
    for (let i = 0; i < limit; i++) {
      expect((await send(edit)).status).toBe(204);
    }

    const response = await send(edit);

    expect(response.status).toBe(429);
    expect(relay.publish).toHaveBeenCalledTimes(limit);
  });

  it('checks the rate limit before the access of the fields', async () => {
    const limit = EDIT_RATE_LIMIT_PER_SECOND * 2;
    for (let i = 0; i < limit; i++) {
      await send(edit);
    }
    vi.mocked(resolveEditAccess).mockClear();

    expect((await send(edit)).status).toBe(429);
    expect(resolveEditAccess).not.toHaveBeenCalled();
  });

  it('hands the user the room authenticated to the access check', async () => {
    await send(edit);

    expect(resolveEditAccess).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'pages',
      '12',
      user
    );
  });

  it('answers 503 when the relay cannot publish', async () => {
    relay.publish.mockRejectedValue(new Error('down'));

    expect((await send(edit)).status).toBe(503);
  });

  it('answers 204 with no-store on success', async () => {
    const response = await send(edit);

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
