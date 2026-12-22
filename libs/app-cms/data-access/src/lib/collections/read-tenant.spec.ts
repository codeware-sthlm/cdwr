import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import type { PayloadRequest } from 'payload';
import { describe, expect, it, vi } from 'vitest';

import { forgetTenantReads, readTenant } from './read-tenant';

const tenant = { id: 7, slug: 'moon', name: 'Moon', supportedLocales: ['en'] };

const setup = (findByID = vi.fn().mockResolvedValue(tenant)) => {
  const req = fakeReq({
    context: {},
    payload: fakePayload({ findByID }),
    user: { id: 3, collection: 'users' }
  });
  return { req, findByID };
};

describe('readTenant', () => {
  it('reads at depth 0 without access control when asked', async () => {
    const { req, findByID } = setup();

    expect(await readTenant(req, 7, { overrideAccess: true })).toEqual(tenant);
    expect(findByID).toHaveBeenCalledWith({
      collection: 'tenants',
      id: 7,
      depth: 0,
      disableErrors: true,
      overrideAccess: true,
      req
    });
  });

  it('reads as the request user under access control', async () => {
    const { req, findByID } = setup();

    await readTenant(req, 7, { overrideAccess: false });

    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ overrideAccess: false, user: req.user })
    );
  });

  it('reads once per request, tenant and access mode', async () => {
    const { req, findByID } = setup();

    await Promise.all([
      readTenant(req, 7, { overrideAccess: false }),
      readTenant(req, 7, {
        overrideAccess: false,
        select: { slug: true }
      }),
      readTenant(req, 7, { overrideAccess: true }),
      readTenant(req, 8, { overrideAccess: true })
    ]);

    expect(findByID).toHaveBeenCalledTimes(3);
  });

  it('reads again in another request', async () => {
    const { req, findByID } = setup();
    const other = { ...req, context: {} } as PayloadRequest;

    await readTenant(req, 7, { overrideAccess: true });
    await readTenant(other, 7, { overrideAccess: true });

    expect(findByID).toHaveBeenCalledTimes(2);
  });

  it('reads without a cache when the request has no context', async () => {
    const { req, findByID } = setup();
    const bare = fakeReq({
      payload: req.payload,
      user: req.user,
      context: undefined
    });

    await readTenant(bare, 7, { overrideAccess: true });
    await readTenant(bare, 7, { overrideAccess: true });

    expect(findByID).toHaveBeenCalledTimes(2);
  });

  it('drops a rejected read, so the next caller tries again', async () => {
    const findByID = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce(tenant);
    const { req } = setup(findByID);

    await expect(readTenant(req, 7, { overrideAccess: true })).rejects.toThrow(
      'db down'
    );
    expect(await readTenant(req, 7, { overrideAccess: true })).toEqual(tenant);
    expect(findByID).toHaveBeenCalledTimes(2);
  });

  it('keeps a newer read when an older one rejects after a write', async () => {
    let rejectOld: (error: Error) => void = () => undefined;
    const findByID = vi
      .fn()
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectOld = reject;
        })
      )
      .mockResolvedValue(tenant);
    const { req } = setup(findByID);

    const old = readTenant(req, 7, { overrideAccess: true });
    forgetTenantReads(req, 7);
    await readTenant(req, 7, { overrideAccess: true });
    rejectOld(new Error('db down'));
    await expect(old).rejects.toThrow('db down');
    await readTenant(req, 7, { overrideAccess: true });

    expect(findByID).toHaveBeenCalledTimes(2);
  });

  it('reads again after the tenant was written', async () => {
    const { req, findByID } = setup();

    await readTenant(req, 7, { overrideAccess: true });
    await readTenant(req, 7, { overrideAccess: false });
    await readTenant(req, 70, { overrideAccess: true });
    forgetTenantReads(req, 7);
    await readTenant(req, 7, { overrideAccess: true });
    await readTenant(req, 7, { overrideAccess: false });
    await readTenant(req, 70, { overrideAccess: true });

    expect(findByID).toHaveBeenCalledTimes(5);
  });

  it('returns null when the tenant is not found', async () => {
    const { req } = setup(vi.fn().mockResolvedValue(null));

    expect(
      await readTenant(req, 7, { overrideAccess: true, select: { slug: true } })
    ).toBeNull();
  });

  it('returns only the selected fields and the id', async () => {
    const { req } = setup();

    expect(
      await readTenant(req, 7, {
        overrideAccess: true,
        select: { supportedLocales: true }
      })
    ).toEqual({ id: 7, supportedLocales: ['en'] });
  });
});
