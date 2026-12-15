/** @jest-environment node */
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { verifyPreviewToken } from '@codeware/shared/util/signature';
import type { PayloadRequest } from 'payload';

import { headlessPreviewUrl } from './headless-preview-url';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));
// The ESM-only helper is pulled in through the misc utilities
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn()
}));

const secret = 'active-secret';
const domain = (hostname: string, app: string, isPrimary = false) => ({
  hostname,
  app,
  isPrimary,
  certificate: { isConfigured: true }
});
const moon = {
  id: 7,
  slug: 'moon',
  domains: [
    domain('admin.moon.se', 'cdwr-cms-moon', true),
    domain('moon.se', 'cdwr-headless-moon', true)
  ]
};

const findByID = jest.fn();
const error = jest.fn();
const editor = {
  id: 1,
  collection: 'users',
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
};

const args = ({
  user = editor as unknown,
  data = { id: 42, slug: 'about', tenant: 7 } as Record<string, unknown>,
  collection = 'pages'
} = {}) => ({
  collection,
  data,
  locale: 'en',
  req: {
    user,
    payload: {
      findByID,
      logger: { error },
      config: { serverURL: 'https://cms.example.com/' }
    }
  } as unknown as PayloadRequest
});

describe('headlessPreviewUrl', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'host', signatureSecrets: [secret, 'previous'] }
    } as unknown as ReturnType<typeof getEnv>);
    findByID.mockResolvedValue(moon);
  });

  it('should point at the headless origin with a token for the document', async () => {
    const url = new URL((await headlessPreviewUrl(args())) ?? '');

    expect(url.origin).toBe('https://moon.se');
    expect(url.pathname).toBe('/about');
    expect(url.searchParams.get('locale')).toBe('en');
    expect(
      verifyPreviewToken({ token: url.searchParams.get('preview'), secret })
    ).toMatchObject({
      success: true,
      payload: {
        tenant: 'moon',
        collection: 'pages',
        id: '42',
        locale: 'en',
        origin: 'https://cms.example.com'
      }
    });
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'tenants', id: 7, depth: 0 })
    );
  });

  it('should put a post below its collection and read a populated tenant', async () => {
    const url = await headlessPreviewUrl(
      args({
        collection: 'posts',
        data: { id: 5, slug: 'news', tenant: { id: 7 } }
      })
    );

    expect(new URL(url ?? '').pathname).toBe('/posts/news');
  });

  it('should take a headless domain not marked primary', async () => {
    findByID.mockResolvedValue({
      ...moon,
      domains: [domain('moon.se', 'cdwr-headless-moon')]
    });

    expect(new URL((await headlessPreviewUrl(args())) ?? '').origin).toBe(
      'https://moon.se'
    );
  });

  it('should give no url for a tenant without a headless domain', async () => {
    findByID.mockResolvedValue({ ...moon, domains: [moon.domains[0]] });

    expect(await headlessPreviewUrl(args())).toBeNull();
  });

  it('should give no url in tenant mode', async () => {
    jest.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);

    expect(await headlessPreviewUrl(args())).toBeNull();
  });

  it.each([
    ['no user', null],
    ['a reader', { ...editor, tenants: [{ tenant: 7, role: 'reader' }] }],
    [
      'an editor of another tenant',
      { ...editor, tenants: [{ tenant: 8, role: 'user' }] }
    ],
    [
      'an editor who owes the second factor',
      { ...editor, _strategy: 'local-jwt', hasTotp: true }
    ]
  ])('should give no url to %s', async (_, user) => {
    expect(await headlessPreviewUrl(args({ user }))).toBeNull();
  });

  it.each([
    ['a collection live preview does not open', { collection: 'media' }],
    ['a document without a slug', { data: { id: 42, tenant: 7 } }],
    ['a document without a tenant', { data: { id: 42, slug: 'about' } }]
  ])('should give no url for %s', async (_, override) => {
    expect(await headlessPreviewUrl(args(override))).toBeNull();
    expect(findByID).not.toHaveBeenCalled();
  });

  it('should log and give no url when the tenant lookup fails', async () => {
    findByID.mockRejectedValue(new Error('db down'));

    expect(await headlessPreviewUrl(args())).toBeNull();
    expect(error).toHaveBeenCalled();
  });
});
