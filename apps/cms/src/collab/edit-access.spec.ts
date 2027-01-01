// @vitest-environment node
import { createLocalReq, docAccessOperation } from 'payload';
import type { Payload } from 'payload';
import { vi } from 'vitest';

import { resetEditAccess, resolveEditAccess } from './edit-access';
import { ACCESS_CACHE_MS, type RoomUser } from './room-access';

// ESM-only package the access and misc barrels pull in
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('payload', () => ({
  createLocalReq: vi.fn(),
  docAccessOperation: vi.fn()
}));

const allowed = { update: true } as const;

/** A collection where `locked` may not be updated */
const fields = {
  title: allowed,
  locked: {},
  tenant: allowed
} as const;

const payload = {
  auth: vi.fn(),
  collections: { pages: { config: { slug: 'pages' } } }
};

const user = { id: 3, name: 'Ada' } as unknown as RoomUser;

const resolve = (collection = 'pages', id = '12', now?: number) =>
  resolveEditAccess(
    payload as unknown as Payload,
    new Headers(),
    collection,
    id,
    user,
    now
  );

beforeEach(() => {
  vi.resetAllMocks();
  resetEditAccess();
  vi.mocked(createLocalReq).mockResolvedValue({ user } as never);
  vi.mocked(docAccessOperation).mockResolvedValue({
    update: true,
    fields
  } as never);
});

describe('resolveEditAccess', () => {
  it('is null for a collection payload does not have', async () => {
    expect(await resolve('posts')).toBeNull();
    expect(docAccessOperation).not.toHaveBeenCalled();
  });

  it('takes the authenticated user instead of authenticating again', async () => {
    await resolve();

    expect(payload.auth).not.toHaveBeenCalled();
  });

  it('is null when the user may not update the document', async () => {
    vi.mocked(docAccessOperation).mockResolvedValue({ fields } as never);

    expect(await resolve()).toBeNull();
  });

  it('grants an update given by a query the document matches', async () => {
    const where = { tenant: { equals: 1 } };
    vi.mocked(docAccessOperation).mockResolvedValue({
      update: { permission: true, where },
      fields
    } as never);

    expect(await resolve()).not.toBeNull();
  });

  it('is null for an update query the document does not match', async () => {
    const where = { tenant: { equals: 1 } };
    vi.mocked(docAccessOperation).mockResolvedValue({
      update: { permission: false, where },
      fields
    } as never);

    expect(await resolve()).toBeNull();
  });

  it('is null when the access check throws', async () => {
    vi.mocked(docAccessOperation).mockRejectedValue(new Error('Forbidden'));

    expect(await resolve()).toBeNull();
  });

  it('asks as the user, about the document', async () => {
    await resolve();

    expect(createLocalReq).toHaveBeenCalledWith({ user }, payload);
    expect(docAccessOperation).toHaveBeenCalledWith({
      collection: payload.collections.pages,
      id: '12',
      req: { user }
    });
  });

  it('allows what the field permissions allow', async () => {
    const access = await resolve();

    expect(access?.allows('title')).toBe(true);
    expect(access?.allows('locked')).toBe(false);
    expect(access?.allows('tenant')).toBe(false);
  });

  it('trusts a grant for 30 s, then asks again', async () => {
    const start = 1_000_000;

    await resolve('pages', '12', start);
    await resolve('pages', '12', start + ACCESS_CACHE_MS - 1);
    expect(docAccessOperation).toHaveBeenCalledTimes(1);

    await resolve('pages', '12', start + ACCESS_CACHE_MS + 1);
    expect(docAccessOperation).toHaveBeenCalledTimes(2);
  });

  it('keeps grants apart per session', async () => {
    const as = (cookie: string) =>
      resolveEditAccess(
        payload as unknown as Payload,
        new Headers({ cookie }),
        'pages',
        '12',
        user,
        1
      );

    await as('payload-token=a');
    await as('payload-token=b');

    expect(docAccessOperation).toHaveBeenCalledTimes(2);
  });
});
