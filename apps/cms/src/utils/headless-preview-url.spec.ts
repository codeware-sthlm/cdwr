// @vitest-environment node
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { verifyPreviewToken } from '@codeware/shared/util/signature';
import {
  type FakeReqOverrides,
  fakePayload,
  fakeReq
} from '@codeware/shared/util/testing/payload';
import { vi } from 'vitest';

import { headlessPreviewUrl } from './headless-preview-url';

vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));
// The ESM-only helper is pulled in through the misc utilities
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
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

const findByID = vi.fn();
const error = vi.fn();
const editor = {
  id: 1,
  collection: 'users',
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
} satisfies FakeReqOverrides['user'];
// `_strategy` is set by the auth strategy at runtime, so the user type has no such field
const pendingEditor = { ...editor, _strategy: 'local-jwt', hasTotp: true };

const args = ({
  user = editor,
  data = { id: 42, slug: 'about', tenant: 7 },
  collection = 'pages'
}: {
  user?: FakeReqOverrides['user'];
  data?: Record<string, unknown>;
  collection?: string;
} = {}) => ({
  collection,
  data,
  locale: 'en',
  req: fakeReq({
    user,
    payload: fakePayload({
      findByID,
      logger: { error },
      config: { serverURL: 'https://cms.example.com/' }
    })
  })
});

describe('headlessPreviewUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEnv).mockReturnValue({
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
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);

    expect(await headlessPreviewUrl(args())).toBeNull();
  });

  it.each<[string, FakeReqOverrides['user']]>([
    ['no user', null],
    ['a reader', { ...editor, tenants: [{ tenant: 7, role: 'reader' }] }],
    [
      'an editor of another tenant',
      { ...editor, tenants: [{ tenant: 8, role: 'user' }] }
    ],
    ['an editor who owes the second factor', pendingEditor]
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
