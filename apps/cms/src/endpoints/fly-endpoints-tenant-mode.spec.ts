// @vitest-environment node
import { getFlyApi } from '@codeware/app-cms/feature/domains';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type FakeReqOverrides,
  fakePayload,
  fakeReq
} from '@codeware/shared/util/testing/payload';
import type { PayloadRequest } from 'payload';
import { vi } from 'vitest';

import { platformDomainCertificateEndpoint } from './platform-domain-certificate';
import { platformMachineRestartEndpoint } from './platform-machine-restart';
import { tenantDomainCertificateEndpoint } from './tenant-domain-certificate';
import { tenantMachineRestartEndpoint } from './tenant-machine-restart';

vi.mock('@codeware/app-cms/feature/domains', async () => ({
  ...(await vi.importActual<typeof import('@codeware/app-cms/feature/domains')>(
    '@codeware/app-cms/feature/domains'
  )),
  getFlyApi: vi.fn()
}));
// The data-access barrel reaches the ESM-only database adapter
vi.mock('@codeware/app-cms/data-access', () => ({ readTenant: vi.fn() }));
vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));
// The ESM-only helper is pulled in through the misc barrel
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('payload', () => ({
  addDataAndFileToRequest: vi.fn(),
  headersWithCors: vi.fn()
}));

const systemUser = {
  id: 1,
  collection: 'users',
  email: 's@example.com',
  role: 'system-user',
  tenants: []
} satisfies FakeReqOverrides['user'];

const endpoints = {
  tenantDomainCertificate: tenantDomainCertificateEndpoint,
  tenantMachineRestart: tenantMachineRestartEndpoint,
  platformDomainCertificate: platformDomainCertificateEndpoint,
  platformMachineRestart: platformMachineRestartEndpoint
};

const call = (handler: (req: PayloadRequest) => Promise<Response>) =>
  handler(
    fakeReq({
      user: systemUser,
      data: {},
      headers: new Headers(),
      payload: fakePayload({ logger: { error: vi.fn() } })
    })
  );

beforeEach(() => {
  vi.resetAllMocks();
});

describe.each(Object.entries(endpoints))('%s endpoint', (_name, endpoint) => {
  const handler = endpoint.handler as (
    req: PayloadRequest
  ) => Promise<Response>;

  it('answers 404 for a system user in tenant mode and never reaches Fly', async () => {
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant', tenantId: 'demo' }
    } as ReturnType<typeof getEnv>);

    expect((await call(handler)).status).toBe(404);
    expect(getFlyApi).not.toHaveBeenCalled();
  });

  it('lets a system user through the guard in host mode', async () => {
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'host' }
    } as ReturnType<typeof getEnv>);

    // An empty body is past the guard, so it fails validation instead
    expect((await call(handler)).status).toBe(400);
    expect(getFlyApi).not.toHaveBeenCalled();
  });
});
