// @vitest-environment node
import { colorFor } from '@codeware/app-cms/util/collab';
import { fakePayload } from '@codeware/shared/util/testing/payload';
import { vi } from 'vitest';

import { ACCESS_CACHE_MS, resetRoomAccess, resolveRoom } from './room-access';

// ESM-only package the access and misc barrels pull in
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));

const payload = { auth: vi.fn(), findByID: vi.fn() };

const user = {
  id: 3,
  name: 'Ada',
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
};

const resolve = (collection = 'pages', id = '12', now?: number) =>
  resolveRoom(fakePayload(payload), new Headers(), collection, id, now);

beforeEach(() => {
  vi.resetAllMocks();
  resetRoomAccess();
  payload.auth.mockResolvedValue({ user });
  payload.findByID.mockResolvedValue({ tenant: 7 });
});

describe('resolveRoom', () => {
  it('refuses a collection that has not opted in, without authenticating', async () => {
    expect(await resolve('users')).toBeNull();
    expect(payload.auth).not.toHaveBeenCalled();
  });

  it.each(['../x', 'a'.repeat(65), ''])(
    'refuses the document id %j',
    async (id) => {
      expect(await resolve('pages', id)).toBeNull();
      expect(payload.auth).not.toHaveBeenCalled();
    }
  );

  it('refuses a request with no user', async () => {
    payload.auth.mockResolvedValue({ user: null });

    expect(await resolve()).toBeNull();
    expect(payload.findByID).not.toHaveBeenCalled();
  });

  it('refuses a tenant api key', async () => {
    payload.auth.mockResolvedValue({
      user: { id: 1, name: 'Tenant', slug: 'tenant', collection: 'tenants' }
    });

    expect(await resolve()).toBeNull();
    expect(payload.findByID).not.toHaveBeenCalled();
  });

  it('refuses a user with only a reader role', async () => {
    payload.auth.mockResolvedValue({
      user: { ...user, tenants: [{ tenant: 7, role: 'reader' }] }
    });

    expect(await resolve()).toBeNull();
    expect(payload.findByID).not.toHaveBeenCalled();
  });

  it('refuses a user whose second factor is pending', async () => {
    payload.auth.mockResolvedValue({
      user: { ...user, _strategy: 'local-jwt', hasTotp: true }
    });

    expect(await resolve()).toBeNull();
    expect(payload.findByID).not.toHaveBeenCalled();
  });

  it('refuses a document that is not found for the user', async () => {
    payload.findByID.mockResolvedValue(null);

    expect(await resolve()).toBeNull();
  });

  it('refuses when reading the document throws', async () => {
    payload.findByID.mockRejectedValue(new Error('Forbidden'));

    expect(await resolve()).toBeNull();
  });

  it('grants the room of the document tenant, with the viewer', async () => {
    expect(await resolve()).toEqual({
      room: '7:pages:12',
      viewer: { id: '3', name: 'Ada', color: colorFor('3') },
      user
    });
  });

  it('reads the tenant of a populated relation too', async () => {
    payload.findByID.mockResolvedValue({ tenant: { id: 7 } });

    expect((await resolve())?.room).toBe('7:pages:12');
  });

  it('reads the document as the user with access enforced', async () => {
    await resolve();

    expect(payload.findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'pages',
        id: '12',
        user,
        overrideAccess: false,
        select: { tenant: true }
      })
    );
  });

  it('trusts a grant for 30 s, then reads the document again', async () => {
    const start = 1_000_000;

    await resolve('pages', '12', start);
    await resolve('pages', '12', start + ACCESS_CACHE_MS - 1);
    expect(payload.findByID).toHaveBeenCalledTimes(1);

    await resolve('pages', '12', start + ACCESS_CACHE_MS + 1);
    expect(payload.findByID).toHaveBeenCalledTimes(2);
  });

  it('skips the auth lookup for a session it granted', async () => {
    await resolve('pages', '12', 1);
    await resolve('pages', '12', 2);

    expect(payload.auth).toHaveBeenCalledTimes(1);
  });

  it('keeps grants apart per session', async () => {
    const as = (cookie: string) =>
      resolveRoom(
        fakePayload(payload),
        new Headers({ cookie }),
        'pages',
        '12',
        1
      );

    await as('payload-token=a');
    payload.auth.mockResolvedValue({ user: null });

    expect(await as('payload-token=b')).toBeNull();
    expect(payload.auth).toHaveBeenCalledTimes(2);
  });
});
