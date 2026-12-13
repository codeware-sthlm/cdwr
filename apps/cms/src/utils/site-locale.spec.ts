import { localeAlternates, localeRedirect } from './site-locale';

describe('localeRedirect', () => {
  it.each([
    // A served locale keeps its prefix
    ['/sv/about', 'sv', 'en', null],
    ['/sv', 'sv', 'en', null],
    // The default needs none, for good
    ['/en/about', 'en', 'en', { to: '/about', permanent: true }],
    ['/en', 'en', 'en', { to: '/', permanent: true }],
    ['/sv/about', 'sv', 'sv', { to: '/about', permanent: true }],
    // A locale the site doesn't serve fell back to the default, for now
    ['/sv/about', 'en', 'en', { to: '/about', permanent: false }],
    // No prefix, nothing to do
    ['/about', 'en', 'en', null],
    ['/', 'sv', 'sv', null]
  ] as const)('%s served in %s (default %s)', (pathname, served, def, to) => {
    expect(localeRedirect({ pathname, served, defaultLocale: def })).toEqual(
      to
    );
  });

  it.each(['/sv//evil.example', '/sv/admin', '/sv/media/a.pdf'])(
    'never redirects %s off the site or to what is not a page',
    (pathname) => {
      expect(
        localeRedirect({ pathname, served: 'en', defaultLocale: 'en' })
      ).toBeNull();
    }
  );

  it('keeps the query string', () => {
    expect(
      localeRedirect({
        pathname: '/en/posts',
        search: '?page=2',
        served: 'en',
        defaultLocale: 'en'
      })
    ).toEqual({ to: '/posts?page=2', permanent: true });
  });
});

describe('localeAlternates', () => {
  const site = (
    locale: 'en' | 'sv',
    defaultLocale: 'en' | 'sv',
    locales: Array<'en' | 'sv'>
  ) => ({ locale, defaultLocale, locales });

  it('leaves a site in one language without alternates', () => {
    expect(localeAlternates('/om', site('en', 'en', ['en']))).toEqual({
      path: '/om',
      alternates: []
    });
  });

  it('serves the prefixed path and names every language', () => {
    expect(localeAlternates('/om', site('sv', 'en', ['en', 'sv']))).toEqual({
      path: '/sv/om',
      alternates: [
        { hreflang: 'en', path: '/om' },
        { hreflang: 'sv', path: '/sv/om' },
        { hreflang: 'x-default', path: '/om' }
      ]
    });
  });

  it('keeps the front page without a trailing slash', () => {
    expect(
      localeAlternates('/', site('en', 'sv', ['sv', 'en'])).alternates
    ).toEqual([
      { hreflang: 'sv', path: '/' },
      { hreflang: 'en', path: '/en' },
      { hreflang: 'x-default', path: '/' }
    ]);
  });

  it('passes the path through without a tenant', () => {
    expect(localeAlternates('/om', null)).toEqual({
      path: '/om',
      alternates: []
    });
  });
});
