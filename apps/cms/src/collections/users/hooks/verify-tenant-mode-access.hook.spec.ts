// @vitest-environment node
import type { User } from '@codeware/shared/util/payload-types';
import type { CollectionAfterLoginHook } from 'payload';
import { vi } from 'vitest';

import { resolveScopedTenant } from '../../../security/resolve-scoped-tenant';

import { verifyTenantModeAccessHook } from './verify-tenant-mode-access.hook';

// The misc barrel reaches an ESM-only module that the specs cannot load
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({}));
vi.mock('@codeware/app-cms/util/i18n', () => ({
  customT: () => (key: string) => key
}));
vi.mock('../../../security/resolve-scoped-tenant', () => ({
  resolveScopedTenant: vi.fn()
}));

type HookArgs = Parameters<CollectionAfterLoginHook<User>>[0];

const user = {
  id: 9,
  role: 'user',
  tenants: [{ tenant: 7 }]
} as unknown as User;

const req = {
  payload: { logger: { info: vi.fn(), warn: vi.fn() } },
  t: vi.fn()
};

const run = () =>
  verifyTenantModeAccessHook({ req, user } as unknown as HookArgs);

describe('verifyTenantModeAccessHook', () => {
  it('resolves the scoped tenant on the login request', async () => {
    vi.mocked(resolveScopedTenant).mockResolvedValue({ id: 7 } as never);

    await expect(run()).resolves.toBe(user);

    expect(resolveScopedTenant).toHaveBeenCalledWith(req.payload, req);
  });

  it('denies a user from another tenant', async () => {
    vi.mocked(resolveScopedTenant).mockResolvedValue({ id: 8 } as never);

    await expect(run()).rejects.toMatchObject({ status: 403 });
  });
});
