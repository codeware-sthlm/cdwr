import { localeRedirect } from './site-locale';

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
