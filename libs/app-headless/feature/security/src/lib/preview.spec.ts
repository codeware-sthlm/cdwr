import { createPreviewToken } from '@codeware/shared/util/signature';

import { adminOrigin, readPreview } from './preview';

const env = { SIGNATURE_SECRET: 'signing', TENANT_ID: 'moon', DEBUG: false };

const token = (
  overrides: Partial<Parameters<typeof createPreviewToken>[0]['payload']> = {},
  secret = env.SIGNATURE_SECRET
) =>
  createPreviewToken({
    payload: {
      tenant: 'moon',
      collection: 'pages',
      id: '42',
      locale: 'en',
      origin: 'https://admin.example.com',
      ...overrides
    },
    secret
  });

const page = (search: string) => new Request(`http://localhost/about${search}`);

describe('adminOrigin', () => {
  it.each([
    ['https://admin.example.com', 'https://admin.example.com'],
    ['https://admin.example.com/admin/x?y', 'https://admin.example.com'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['http://127.0.0.1:3000/', 'http://127.0.0.1:3000']
  ])('keeps %s', (value, origin) => {
    expect(adminOrigin(value)).toBe(origin);
  });

  it.each([
    'http://admin.example.com',
    'javascript:alert(1)',
    'data:text/html,x',
    "https://a.example.com 'unsafe-inline'",
    'not a url',
    ''
  ])('refuses %j', (value) => {
    expect(adminOrigin(value)).toBeNull();
  });
});

describe('readPreview', () => {
  it('reads the grant from the search param', () => {
    const value = token();

    expect(readPreview(page(`?preview=${value}`), env)).toEqual({
      token: value,
      collection: 'pages',
      id: '42',
      locale: 'en',
      origin: 'https://admin.example.com'
    });
  });

  it('reads the grant from the header of a server function call', () => {
    const request = new Request('http://localhost/_serverFn/abc', {
      headers: { 'x-preview-token': token() }
    });

    expect(readPreview(request, env)?.id).toBe('42');
  });

  it('normalises the origin', () => {
    const value = token({ origin: 'https://admin.example.com/admin' });

    expect(readPreview(page(`?preview=${value}`), env)?.origin).toBe(
      'https://admin.example.com'
    );
  });

  it.each([
    ['no token', ''],
    ['an empty token', '?preview='],
    ['garbage', '?preview=abc'],
    ['another secret', `?preview=${token({}, 'other')}`],
    ['another tenant', `?preview=${token({ tenant: 'sun' })}`],
    ['an http origin', `?preview=${token({ origin: 'http://evil.example' })}`]
  ])('is no preview with %s', (_, search) => {
    expect(readPreview(page(search), env)).toBeNull();
  });

  it('is no preview with an expired token', () => {
    const value = createPreviewToken({
      payload: {
        tenant: 'moon',
        collection: 'pages',
        id: '42',
        locale: 'en',
        origin: 'https://admin.example.com'
      },
      secret: env.SIGNATURE_SECRET,
      now: Date.now() - 7_200_000
    });

    expect(readPreview(page(`?preview=${value}`), env)).toBeNull();
  });
});
