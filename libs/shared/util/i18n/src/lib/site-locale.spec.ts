import { describe, expect, it } from 'vitest';

import {
  isLocaleSlug,
  isSiteLocale,
  localizePath,
  splitLocalePath
} from './site-locale';

describe('isSiteLocale', () => {
  it.each([
    ['en', true],
    ['sv', true],
    ['de', false],
    ['', false],
    [undefined, false]
  ])('%s → %s', (value, expected) => {
    expect(isSiteLocale(value)).toBe(expected);
  });
});

describe('splitLocalePath', () => {
  it.each([
    ['/sv/about', { locale: 'sv', path: '/about' }],
    ['/sv/tours/a/b', { locale: 'sv', path: '/tours/a/b' }],
    ['/sv', { locale: 'sv', path: '/' }],
    ['/sv/', { locale: 'sv', path: '/' }],
    ['/en/about', { locale: 'en', path: '/about' }],
    ['/svenska', { locale: null, path: '/svenska' }],
    ['/about/sv', { locale: null, path: '/about/sv' }],
    ['/', { locale: null, path: '/' }]
  ])('%s', (pathname, expected) => {
    expect(splitLocalePath(pathname)).toEqual(expected);
  });
});

describe('localizePath', () => {
  it.each([
    ['/about', 'sv', 'en', '/sv/about'],
    ['/', 'sv', 'en', '/sv'],
    ['/?q=1', 'sv', 'en', '/sv?q=1'],
    ['/#top', 'sv', 'en', '/sv#top'],
    ['/posts/hello?x=1#a', 'sv', 'en', '/sv/posts/hello?x=1#a'],
    ['/about', 'en', 'en', '/about'],
    ['/about', 'en', 'sv', '/en/about'],
    ['https://example.com/x', 'sv', 'en', 'https://example.com/x'],
    ['//example.com/x', 'sv', 'en', '//example.com/x'],
    ['#contact', 'sv', 'en', '#contact'],
    ['/api/media/file/a.pdf', 'sv', 'en', '/api/media/file/a.pdf'],
    ['/api', 'sv', 'en', '/api'],
    ['/apiary', 'sv', 'en', '/sv/apiary'],
    ['/admin', 'sv', 'en', '/admin'],
    ['/media/brochure.pdf', 'sv', 'en', '/media/brochure.pdf'],
    ['/sitemap.xml', 'sv', 'en', '/sitemap.xml'],
    ['/stats/script.js', 'sv', 'en', '/stats/script.js'],
    // Already localized
    ['/sv/about', 'sv', 'en', '/sv/about'],
    ['/en/about', 'en', 'sv', '/en/about'],
    ['/sv?q=1', 'sv', 'en', '/sv?q=1']
  ] as const)('%s in %s (default %s) → %s', (path, locale, def, expected) => {
    expect(localizePath(path, locale, def)).toBe(expected);
  });

  it('round-trips through splitLocalePath', () => {
    expect(splitLocalePath(localizePath('/a/b', 'sv', 'en'))).toEqual({
      locale: 'sv',
      path: '/a/b'
    });
  });
});

describe('isLocaleSlug', () => {
  it.each([
    ['sv', true],
    ['en/about', true],
    ['/sv/x', true],
    ['svenska', false],
    ['about/sv', false],
    ['', false]
  ])('%s → %s', (slug, expected) => {
    expect(isLocaleSlug(slug)).toBe(expected);
  });
});
