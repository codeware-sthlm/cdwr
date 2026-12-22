/** @jest-environment node */
import {
  buildTenantConfig,
  getGeneralSiteSettings,
  getPageData,
  getPost
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  createPreviewToken,
  generateSignature
} from '@codeware/shared/util/signature';
import {
  type FakeReqOverrides,
  fakePayload,
  fakeReq
} from '@codeware/shared/util/testing/payload';
import type { PayloadRequest } from 'payload';

import { PREVIEW_TOKEN_HEADER, previewDocEndpoint } from './preview-doc';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));
jest.mock('@codeware/app-cms/data-access', () => ({
  buildTenantConfig: jest.fn(),
  getCustomThemes: jest.fn(),
  getGeneralSiteSettings: jest.fn(),
  getPageData: jest.fn(),
  getPost: jest.fn(),
  getTour: jest.fn()
}));
// The ESM-only helper is pulled in through the misc utilities
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn()
}));
jest.mock('payload', () => ({
  headersWithCors: ({ headers }: { headers: Headers }) => headers
}));

const secret = 'active-secret';
const tenant = {
  id: 7,
  slug: 'moon',
  collection: 'tenants'
} satisfies FakeReqOverrides['user'];
const grant = {
  tenant: 'moon',
  collection: 'pages',
  id: '42',
  locale: 'en',
  origin: 'https://cms.example.com'
};
const page = { id: 42, title: 'Draft' };
const info = jest.fn();

const request = ({
  token = createPreviewToken({ payload: grant, secret }),
  query = 'collection=pages&id=42&locale=en',
  user = tenant,
  signed = secret
}: {
  token?: string | null;
  query?: string;
  user?: FakeReqOverrides['user'];
  signed?: string;
} = {}) => {
  const headers = new Headers(
    generateSignature({
      deviceId: '0b5ce7a4-0f4d-4b8c-9f5e-0a6b4f9c2d11',
      secret: signed,
      userAgent: 'headless/1.0.0'
    })
  );
  if (token) {
    headers.set(PREVIEW_TOKEN_HEADER, token);
  }
  return fakeReq({
    headers,
    searchParams: new URLSearchParams(query),
    user,
    payload: fakePayload({
      logger: { info },
      config: { serverURL: 'https://cms.example.com/' }
    })
  });
};

const call = async (req: PayloadRequest) => {
  const response = await previewDocEndpoint.handler(req);
  return { status: response.status, body: await response.json() };
};

describe('previewDocEndpoint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'host', signatureSecrets: [secret] }
    } as unknown as ReturnType<typeof getEnv>);
    jest.mocked(getGeneralSiteSettings).mockResolvedValue({
      customThemeIds: []
    } as never);
    // The tenant serves en and sv
    jest.mocked(buildTenantConfig).mockImplementation(
      ({ locale }) =>
        ({
          tenant,
          locale: locale === 'en' || locale === 'sv' ? locale : 'sv'
        }) as never
    );
    jest
      .mocked(getPageData)
      .mockResolvedValue({ page, blocksData: { posts: {} } } as never);
  });

  it('should return the draft page with its blocks data', async () => {
    expect(await call(request())).toEqual({
      status: 200,
      body: { collection: 'pages', doc: page, blocksData: { posts: {} } }
    });

    const [runtime, id, options] = jest.mocked(getPageData).mock.calls[0];
    expect(id).toBe(42);
    expect(options).toEqual({ draft: true, locale: 'en' });
    expect(runtime).toMatchObject({
      payload: { authenticatedUser: tenant, tenant, asVisitor: false },
      tenantConfig: { tenant, locale: 'en' }
    });
  });

  it('should read a post draft with its authors as ids only', async () => {
    jest.mocked(getPost).mockResolvedValue({
      id: 5,
      authors: [{ id: 3, email: 'editor@moon.se' }, 4]
    } as never);
    const token = createPreviewToken({
      payload: { ...grant, collection: 'posts', id: '5' },
      secret
    });

    expect(
      await call(request({ token, query: 'collection=posts&id=5&locale=en' }))
    ).toEqual({
      status: 200,
      body: { collection: 'posts', doc: { id: 5, authors: [3, 4] } }
    });
  });

  it("should send a page's linked and listed posts with author ids only", async () => {
    const author = { id: 3, email: 'editor@moon.se' };
    jest.mocked(getPageData).mockResolvedValue({
      page: {
        ...page,
        layout: [{ blockType: 'card', link: { id: 6, authors: [author] } }]
      },
      blocksData: { posts: { block1: [{ id: 7, authors: [author, 4] }] } }
    } as never);

    expect((await call(request())).body).toEqual({
      collection: 'pages',
      doc: {
        ...page,
        layout: [{ blockType: 'card', link: { id: 6, authors: [3] } }]
      },
      blocksData: { posts: { block1: [{ id: 7, authors: [3, 4] }] } }
    });
  });

  it('should refuse a token minted by another admin origin', async () => {
    const token = createPreviewToken({
      payload: { ...grant, origin: 'https://cms-preview.example.com' },
      secret
    });

    expect((await call(request({ token }))).status).toBe(403);
  });

  it('should refuse a locale the tenant does not serve', async () => {
    const token = createPreviewToken({
      payload: { ...grant, locale: 'de' },
      secret
    });

    expect(
      (
        await call(
          request({ token, query: 'collection=pages&id=42&locale=de' })
        )
      ).status
    ).toBe(400);
    expect(getPageData).not.toHaveBeenCalled();
  });

  it('should answer 404 when the document is gone', async () => {
    jest.mocked(getPageData).mockResolvedValue(null);

    expect((await call(request())).status).toBe(404);
  });

  it('should refuse in tenant mode', async () => {
    jest.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);

    expect((await call(request())).status).toBe(406);
  });

  it.each<[string, FakeReqOverrides['user']]>([
    ['no identity', null],
    ['an admin user', { id: 1, collection: 'users' }]
  ])('should refuse %s', async (_, user) => {
    expect((await call(request({ user }))).status).toBe(403);
  });

  it('should refuse a request signed with another secret', async () => {
    expect((await call(request({ signed: 'other' }))).status).toBe(403);
  });

  it('should refuse a request without a token', async () => {
    expect((await call(request({ token: null }))).status).toBe(403);
    expect(getPageData).not.toHaveBeenCalled();
  });

  it('should refuse an expired token', async () => {
    const token = createPreviewToken({
      payload: grant,
      secret,
      now: Date.now() - 3_600_001
    });

    expect((await call(request({ token }))).status).toBe(403);
  });

  it("should refuse another tenant's token", async () => {
    const token = createPreviewToken({
      payload: { ...grant, tenant: 'sun' },
      secret
    });

    expect((await call(request({ token }))).status).toBe(403);
  });

  it.each([
    ['another document', 'collection=pages&id=43&locale=en'],
    ['another collection', 'collection=tours&id=42&locale=en'],
    ['another locale', 'collection=pages&id=42&locale=sv']
  ])('should refuse the token for %s', async (_, query) => {
    expect((await call(request({ query }))).status).toBe(403);
    expect(getPageData).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-renderable collection', 'collection=users&id=42&locale=en'],
    ['a prototype key', 'collection=toString&id=42&locale=en'],
    ['an id that is no number', 'collection=pages&id=abc&locale=en'],
    ['no locale', 'collection=pages&id=42']
  ])('should refuse %s', async (_, query) => {
    expect((await call(request({ query }))).status).toBe(400);
  });
});
