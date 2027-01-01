/** @jest-environment node */
import type { Tenant } from '@codeware/shared/util/payload-types';

import { siteHref, tenantSiteOrigin } from './site-href';

const domain = (
  hostname: string,
  app: string,
  { isPrimary = false, issued = true } = {}
) => ({ hostname, app, isPrimary, certificate: { isConfigured: issued } });

const tenant = (domains: Array<ReturnType<typeof domain>>) =>
  ({ slug: 'acme', domains }) as unknown as Pick<Tenant, 'slug' | 'domains'>;

describe('tenantSiteOrigin', () => {
  it('prefers the headless app over the cms tenant app', () => {
    expect(
      tenantSiteOrigin(
        tenant([
          domain('cms.acme.se', 'cdwr-cms-acme', { isPrimary: true }),
          domain('acme.se', 'cdwr-headless-acme')
        ])
      )
    ).toBe('https://acme.se');
  });

  it('takes the primary domain before the others', () => {
    expect(
      tenantSiteOrigin(
        tenant([
          domain('old.acme.se', 'cdwr-cms-acme'),
          domain('acme.se', 'cdwr-cms-acme', { isPrimary: true })
        ])
      )
    ).toBe('https://acme.se');
  });

  it('falls back to the cms tenant app', () => {
    expect(tenantSiteOrigin(tenant([domain('acme.se', 'cdwr-cms-acme')]))).toBe(
      'https://acme.se'
    );
  });

  it('is null without a domain that serves', () => {
    expect(
      tenantSiteOrigin(
        tenant([
          domain('acme.se', 'cdwr-headless-acme', { issued: false }),
          domain('other.se', 'cdwr-cms-other')
        ])
      )
    ).toBeNull();
    expect(tenantSiteOrigin(null)).toBeNull();
  });
});

describe('siteHref', () => {
  const published = { id: 7, slug: 'summer', _status: 'published' };

  it('is a relative path in tenant mode', () => {
    expect(
      siteHref({
        collection: 'posts',
        doc: published,
        locale: 'en',
        defaultLocale: 'en',
        origin: undefined
      })
    ).toBe('/posts/summer');
  });

  it('puts a locale other than the default in front of the path', () => {
    expect(
      siteHref({
        collection: 'pages',
        doc: published,
        locale: 'sv',
        defaultLocale: 'en',
        origin: undefined
      })
    ).toBe('/sv/summer');
  });

  it('links the landing page to the root', () => {
    expect(
      siteHref({
        collection: 'pages',
        doc: published,
        locale: 'en',
        defaultLocale: 'en',
        landingPageId: 7,
        origin: undefined
      })
    ).toBe('/');
  });

  it('is absolute on the tenant origin in host mode', () => {
    expect(
      siteHref({
        collection: 'posts',
        doc: published,
        locale: 'sv',
        defaultLocale: 'en',
        origin: 'https://acme.se'
      })
    ).toBe('https://acme.se/sv/posts/summer');
  });

  it('links a doc from before drafts, which has no status', () => {
    expect(
      siteHref({
        collection: 'posts',
        doc: { slug: 'summer', _status: null },
        locale: 'en',
        origin: undefined
      })
    ).toBe('/posts/summer');
  });

  it('keeps the bare path without a default locale to compare with', () => {
    expect(
      siteHref({
        collection: 'pages',
        doc: published,
        locale: 'sv',
        origin: undefined
      })
    ).toBe('/summer');
  });

  it.each([
    ['a draft', { slug: 'summer', _status: 'draft' }, undefined],
    ['no slug', { slug: null, _status: 'published' }, undefined],
    ['a host tenant without an origin', published, null]
  ])('is undefined for %s', (_, doc, origin) => {
    expect(
      siteHref({ collection: 'posts', doc, locale: 'en', origin })
    ).toBeUndefined();
  });
});
