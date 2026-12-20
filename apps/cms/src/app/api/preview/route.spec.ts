/** @jest-environment node */
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';

import { resolveScopedTenant } from '../../../security/resolve-scoped-tenant';

import { GET } from './route';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));
// The misc barrel reaches this ESM-only module, which Jest cannot load
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn(),
  getTenantListFilter: jest.fn()
}));
jest.mock('next/headers', () => ({ draftMode: jest.fn() }));
jest.mock('next/navigation', () => ({ redirect: jest.fn() }));
jest.mock('payload', () => ({ getPayload: jest.fn() }));
jest.mock('../../../payload.config', () => ({}));
jest.mock('../../../security/resolve-scoped-tenant', () => ({
  resolveScopedTenant: jest.fn()
}));

const moonEditor = {
  id: 2,
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
};
const sunEditor = {
  id: 3,
  role: 'user',
  tenants: [{ tenant: 8, role: 'user' }]
};

const enable = jest.fn();

const signedInAs = (user: unknown) =>
  jest.mocked(getPayload).mockResolvedValue({
    auth: jest.fn().mockResolvedValue({ user })
  } as never);

const mode = (type: 'host' | 'tenant') =>
  jest.mocked(getEnv).mockReturnValue({
    APP_MODE: { type }
  } as unknown as ReturnType<typeof getEnv>);

const preview = () =>
  GET(new NextRequest('http://localhost:3000/api/preview?redirect=/docs/a'));

describe('GET /api/preview', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(draftMode).mockResolvedValue({ enable } as never);
    jest.mocked(resolveScopedTenant).mockResolvedValue({ id: 7 } as never);
  });

  it('enables draft mode for an editor of the tenant served', async () => {
    mode('tenant');
    signedInAs(moonEditor);

    await preview();

    expect(enable).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith('/docs/a');
  });

  it('refuses an editor of another tenant in tenant mode', async () => {
    mode('tenant');
    signedInAs(sunEditor);

    const res = await preview();

    expect(res.status).toBe(401);
    expect(enable).not.toHaveBeenCalled();
  });

  it('refuses everyone when the served tenant cannot be resolved', async () => {
    mode('tenant');
    jest.mocked(resolveScopedTenant).mockResolvedValue(undefined);
    signedInAs(moonEditor);

    expect((await preview()).status).toBe(401);
    expect(enable).not.toHaveBeenCalled();
  });

  it('refuses a system user when the served tenant cannot be resolved', async () => {
    mode('tenant');
    jest.mocked(resolveScopedTenant).mockResolvedValue(undefined);
    signedInAs({ id: 1, role: 'system-user', tenants: [] });

    expect((await preview()).status).toBe(401);
    expect(enable).not.toHaveBeenCalled();
  });

  it('enables draft mode for any editor in host mode', async () => {
    mode('host');
    signedInAs(sunEditor);

    await preview();

    expect(enable).toHaveBeenCalled();
  });

  it('refuses a visitor', async () => {
    mode('tenant');
    signedInAs(null);

    expect((await preview()).status).toBe(401);
    expect(enable).not.toHaveBeenCalled();
    expect(resolveScopedTenant).not.toHaveBeenCalled();
  });
});
