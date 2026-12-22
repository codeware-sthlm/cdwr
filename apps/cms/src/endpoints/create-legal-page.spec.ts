/** @jest-environment node */
import { tenantHasMembersContent } from '@codeware/app-cms/data-access';
import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import type { PayloadRequest } from 'payload';

import { getSingleTenantIdFromHeaders } from '../components/admin/utils/tenant-where';
import { mayEditActiveTenant } from '../security/may-edit-active-tenant';

import { createLegalPageEndpoint } from './create-legal-page';

jest.mock('payload', () => ({
  addDataAndFileToRequest: jest.fn(),
  headersWithCors: () => ({})
}));
jest.mock('@codeware/app-cms/data-access', () => ({
  tenantHasMembersContent: jest.fn(),
  // Not a jest.fn, so resetAllMocks leaves it; reads through the request's payload
  readTenant: (
    req: PayloadRequest,
    id: number,
    options: { overrideAccess: boolean; select?: object }
  ) => req.payload.findByID({ collection: 'tenants', id, ...options, req })
}));
jest.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical: jest.fn().mockResolvedValue({}),
  renderLegalTemplate: jest.fn()
}));
jest.mock('../components/admin/utils/tenant-where', () => ({
  getSingleTenantIdFromHeaders: jest.fn()
}));
jest.mock('../security/may-edit-active-tenant', () => ({
  mayEditActiveTenant: jest.fn()
}));
jest.mock('../utils/deployment-privacy-facts', () => ({
  deploymentPrivacyFacts: () => ({ errorMonitoring: true })
}));

const count = jest.fn();
const find = jest.fn();
const findByID = jest.fn();
const create = jest.fn();
const logger = { error: jest.fn() };

const call = () =>
  createLegalPageEndpoint.handler(
    fakeReq({
      user: { id: 1 },
      data: { kind: 'privacy' },
      headers: new Headers(),
      locale: 'en',
      payload: fakePayload({ count, find, findByID, create, logger })
    })
  );

const memberSignIn = () =>
  jest.mocked(renderLegalTemplate).mock.calls[0]?.[2].memberSignIn;

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(mayEditActiveTenant).mockResolvedValue(true);
  jest.mocked(getSingleTenantIdFromHeaders).mockReturnValue(5);
  jest
    .mocked(renderLegalTemplate)
    .mockReturnValue({ markdown: '', title: 'Privacy' });
  count.mockResolvedValue({ totalDocs: 0 });
  jest.mocked(tenantHasMembersContent).mockResolvedValue(false);
  find.mockResolvedValue({ docs: [] });
  findByID.mockResolvedValue({ statsWebsiteId: null });
  create.mockResolvedValue({ id: 1, slug: 'privacy' });
});

describe('createLegalPageEndpoint', () => {
  it('names the sign-in cookies with members-only content', async () => {
    jest.mocked(tenantHasMembersContent).mockResolvedValue(true);

    await call();

    expect(memberSignIn()).toBe(true);
  });

  it('leaves them out without members-only content', async () => {
    await call();

    expect(memberSignIn()).toBe(false);
  });

  it('looks for members-only content in the active workspace only', async () => {
    await call();

    expect(tenantHasMembersContent).toHaveBeenCalledWith(
      expect.objectContaining({ count }),
      5,
      { strict: true }
    );
  });

  it('creates no draft when the members-only count fails', async () => {
    jest.mocked(tenantHasMembersContent).mockRejectedValue(new Error('db'));

    const response = await call();

    expect(response.status).toBe(500);
    expect(create).not.toHaveBeenCalled();
  });
});
