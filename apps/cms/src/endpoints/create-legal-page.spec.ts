/** @jest-environment node */
import { tenantHasMembersContent } from '@codeware/app-cms/data-access';
import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import {
  type PayloadRequest,
  commitTransaction,
  initTransaction,
  killTransaction
} from 'payload';

import { getSingleTenantIdFromHeaders } from '../components/admin/utils/tenant-where';
import { mayEditActiveTenant } from '../security/may-edit-active-tenant';

import { createLegalPageEndpoint, draftLocales } from './create-legal-page';

jest.mock('payload', () => ({
  addDataAndFileToRequest: jest.fn(),
  headersWithCors: () => ({}),
  commitTransaction: jest.fn(),
  initTransaction: jest.fn(),
  killTransaction: jest.fn()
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
const update = jest.fn();
const logger = { error: jest.fn() };

const call = (data: Record<string, unknown> = { kind: 'privacy' }) =>
  createLegalPageEndpoint.handler(
    fakeReq({
      user: { id: 1 },
      data,
      headers: new Headers(),
      locale: 'en',
      payload: fakePayload({ count, find, findByID, create, update, logger })
    })
  );

const memberSignIn = () =>
  jest.mocked(renderLegalTemplate).mock.calls[0]?.[2].memberSignIn;

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(mayEditActiveTenant).mockResolvedValue(true);
  jest.mocked(getSingleTenantIdFromHeaders).mockReturnValue(5);
  jest.mocked(renderLegalTemplate).mockImplementation((_kind, locale) => ({
    markdown: '',
    title: locale === 'sv' ? 'Integritet' : 'Privacy'
  }));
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

  it('names the draft in the only locale a Swedish workspace shows', async () => {
    findByID.mockResolvedValue({
      statsWebsiteId: null,
      supportedLocales: ['sv']
    });

    await call({ kind: 'terms', locale: 'en' });

    expect(renderLegalTemplate).toHaveBeenCalledTimes(1);
    expect(renderLegalTemplate).toHaveBeenCalledWith(
      'terms',
      'sv',
      expect.anything()
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: 'sv',
        data: expect.objectContaining({ name: 'Integritet', slug: 'terms' })
      })
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('writes every supported locale into the created block rows', async () => {
    findByID.mockResolvedValue({
      statsWebsiteId: null,
      supportedLocales: ['sv', 'en']
    });
    create.mockResolvedValue({
      id: 1,
      slug: 'privacy',
      layout: [{ id: 'b1', blockType: 'content', columns: [{ id: 'c1' }] }]
    });

    await call({ kind: 'privacy', locale: 'en' });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: 'en',
        data: expect.objectContaining({ name: 'Privacy' })
      })
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        locale: 'sv',
        data: expect.objectContaining({
          name: 'Integritet',
          slug: 'privacy',
          _status: 'draft',
          layout: [
            expect.objectContaining({
              id: 'b1',
              columns: [expect.objectContaining({ id: 'c1' })]
            })
          ]
        })
      })
    );
    // A draft save would skip the page's own row
    expect(update.mock.calls[0]?.[0].draft).toBeUndefined();
  });

  it('keeps no half-written draft when a locale fails', async () => {
    jest.mocked(initTransaction).mockResolvedValue(true);
    findByID.mockResolvedValue({
      statsWebsiteId: null,
      supportedLocales: ['sv', 'en']
    });
    create.mockResolvedValue({
      id: 1,
      layout: [{ id: 'b1', blockType: 'content', columns: [{ id: 'c1' }] }]
    });
    update.mockRejectedValue(new Error('db'));

    const response = await call({ kind: 'privacy', locale: 'sv' });

    expect(response.status).toBe(500);
    expect(killTransaction).toHaveBeenCalledTimes(1);
    expect(commitTransaction).not.toHaveBeenCalled();
  });

  it('writes no other locale without the created block rows', async () => {
    findByID.mockResolvedValue({
      statsWebsiteId: null,
      supportedLocales: ['sv', 'en']
    });
    create.mockResolvedValue({ id: 1, layout: [] });

    const response = await call({ kind: 'privacy', locale: 'sv' });

    expect(response.status).toBe(500);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('draftLocales', () => {
  it.each([
    ['en', ['sv'], ['sv']],
    ['sv', ['sv', 'en'], ['sv', 'en']],
    ['en', ['sv', 'en'], ['en', 'sv']],
    ['all', ['sv', 'en'], ['sv', 'en']],
    [undefined, ['en'], ['en']],
    ['sv', [], ['sv']],
    ['all', null, ['en']]
  ])('requested %s with %j writes %j', (requested, supported, expected) => {
    expect(draftLocales(requested, supported)).toEqual(expected);
  });
});
