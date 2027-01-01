// @vitest-environment node
import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import type { PayloadRequest, TypedUser } from 'payload';
import { vi } from 'vitest';

import { getSingleTenantId } from '../utils/tenant-where';

import { isSitePending } from './is-site-pending';

// The ESM-only helper is pulled in through the tenant utilities
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('@codeware/app-cms/data-access', () => ({
  // Not a vi.fn, so resetAllMocks leaves it; reads through the request's payload
  readTenant: (
    req: PayloadRequest,
    id: number,
    options: { overrideAccess: boolean; select?: object }
  ) => req.payload.findByID({ collection: 'tenants', id, ...options, req })
}));
vi.mock('../utils/tenant-where', () => ({
  getSingleTenantId: vi.fn()
}));

const findByID = vi.fn();
const req = fakeReq({ payload: fakePayload({ findByID }) });

const memberOf = (tenant: number) =>
  ({
    id: 2,
    collection: 'users',
    role: 'user',
    tenants: [{ tenant, role: 'admin' }]
  }) as unknown as TypedUser;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSingleTenantId).mockResolvedValue(5);
  findByID.mockResolvedValue({ status: 'pending' });
});

describe('isSitePending', () => {
  it('is true for a member of a pending workspace', async () => {
    expect(await isSitePending(req, memberOf(5))).toBe(true);
  });

  it('is false once the workspace is active', async () => {
    findByID.mockResolvedValue({ status: 'active' });

    expect(await isSitePending(req, memberOf(5))).toBe(false);
  });

  it('never shows for a system user', async () => {
    const systemUser = {
      id: 1,
      role: 'system-user',
      tenants: []
    } as unknown as TypedUser;

    expect(await isSitePending(req, systemUser)).toBe(false);
    expect(findByID).not.toHaveBeenCalled();
  });

  it('ignores a selected workspace the viewer is not in', async () => {
    expect(await isSitePending(req, memberOf(6))).toBe(false);
    expect(findByID).not.toHaveBeenCalled();
  });

  it('is false, not an error, when the workspace is gone', async () => {
    findByID.mockResolvedValue(null);

    expect(await isSitePending(req, memberOf(5))).toBe(false);
  });
});
