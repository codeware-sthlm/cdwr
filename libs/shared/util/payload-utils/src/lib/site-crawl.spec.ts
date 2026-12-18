import { describe, expect, it } from 'vitest';

import { robotsRules, sitemapEntries } from './site-crawl';

describe('sitemapEntries', () => {
  const origin = 'https://moon.example';

  it('lists pages at the root, posts and tours under their collection', () => {
    expect(
      sitemapEntries({
        pages: [{ id: 2, slug: 'om', updatedAt: '2026-01-02T03:04:05.000Z' }],
        posts: [{ id: 3, slug: 'nyheter' }],
        tours: [{ id: 4, slug: 'fjallen', updatedAt: null }],
        docs: [{ path: 'guide/start', updatedAt: 'doc' }],
        origin
      })
    ).toEqual([
      {
        url: 'https://moon.example/om',
        lastModified: '2026-01-02T03:04:05.000Z'
      },
      { url: 'https://moon.example/posts/nyheter', lastModified: undefined },
      { url: 'https://moon.example/tours/fjallen', lastModified: null },
      { url: 'https://moon.example/docs/guide/start', lastModified: 'doc' }
    ]);
  });

  it('lists the landing page at the root', () => {
    expect(
      sitemapEntries({
        pages: [{ id: 1, slug: 'hem' }],
        posts: [],
        tours: [],
        landingId: 1,
        origin
      }).map(({ url }) => url)
    ).toEqual(['https://moon.example/']);
  });

  it('lists an address once, at its first place', () => {
    expect(
      sitemapEntries({
        pages: [
          { id: 1, slug: 'hem', updatedAt: 'first' },
          { id: 2, slug: '', updatedAt: 'second' }
        ],
        posts: [],
        tours: [],
        landingId: 1,
        origin
      })
    ).toEqual([{ url: 'https://moon.example/', lastModified: 'first' }]);
  });

  it('lists nothing without documents', () => {
    expect(sitemapEntries({ pages: [], posts: [], tours: [], origin })).toEqual(
      []
    );
  });
});

describe('sitemapEntries in more than one language', () => {
  const origin = 'https://moon.example';
  const alternates = (path: string) => [
    { hreflang: 'en', path },
    { hreflang: 'sv', path: path === '/' ? '/sv' : `/sv${path}` },
    { hreflang: 'x-default', path }
  ];
  const languages = (en: string, sv: string) => ({
    en: `${origin}${en}`,
    sv: `${origin}${sv}`,
    'x-default': `${origin}${en}`
  });

  it('lists each language with the others as its alternates', () => {
    expect(
      sitemapEntries({
        pages: [{ id: 1, slug: 'hem' }],
        posts: [{ id: 2, slug: 'nytt', updatedAt: 'then' }],
        tours: [],
        landingId: 1,
        origin,
        alternates
      })
    ).toEqual([
      {
        url: `${origin}/`,
        lastModified: undefined,
        languages: languages('/', '/sv')
      },
      {
        url: `${origin}/sv`,
        lastModified: undefined,
        languages: languages('/', '/sv')
      },
      {
        url: `${origin}/posts/nytt`,
        lastModified: 'then',
        languages: languages('/posts/nytt', '/sv/posts/nytt')
      },
      {
        url: `${origin}/sv/posts/nytt`,
        lastModified: 'then',
        languages: languages('/posts/nytt', '/sv/posts/nytt')
      }
    ]);
  });

  it('lists one address when there are no alternates', () => {
    expect(
      sitemapEntries({
        pages: [{ id: 2, slug: 'om' }],
        posts: [],
        tours: [],
        origin,
        alternates: () => []
      })
    ).toEqual([{ url: `${origin}/om`, lastModified: undefined }]);
  });

  it('lists a doc at its one address, with no alternates', () => {
    expect(
      sitemapEntries({
        pages: [],
        posts: [],
        tours: [],
        docs: [{ path: 'guide/start' }],
        origin,
        alternates: (path) => [
          { hreflang: 'en', path },
          { hreflang: 'sv', path: `/sv${path}` }
        ]
      })
    ).toEqual([{ url: `${origin}/docs/guide/start`, lastModified: undefined }]);
  });
});

describe('robotsRules', () => {
  it('keeps crawlers out of a gated site', () => {
    expect(
      robotsRules({
        gated: true,
        disallow: ['/admin'],
        origin: 'https://moon.example'
      })
    ).toEqual({ disallow: ['/'] });
  });

  it('welcomes crawlers to an open site and names the sitemap', () => {
    expect(
      robotsRules({ gated: false, origin: 'https://moon.example' })
    ).toEqual({
      allow: '/',
      disallow: [],
      sitemap: 'https://moon.example/sitemap.xml'
    });
  });

  it('keeps out what the app serves besides the site', () => {
    expect(robotsRules({ gated: false, disallow: ['/admin'] })).toEqual({
      allow: '/',
      disallow: ['/admin']
    });
  });

  it('names no sitemap when the origin is unknown', () => {
    expect(robotsRules({ gated: false, origin: null })).toEqual({
      allow: '/',
      disallow: []
    });
  });
});
