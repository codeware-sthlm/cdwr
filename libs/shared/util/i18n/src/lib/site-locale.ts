import type { SupportedLocale } from './translations';

/** Every locale the platform can serve, in no particular order */
export const SITE_LOCALES = [
  'en',
  'sv'
] as const satisfies ReadonlyArray<SupportedLocale>;

// Fails to compile when a locale is added to the union but not to the list
type Unlisted = Exclude<SupportedLocale, (typeof SITE_LOCALES)[number]>;
export const allLocalesListed: [Unlisted] extends [never] ? true : never = true;

/** Each language named in its own language, for the language switcher */
export const LOCALE_NAMES: Record<SupportedLocale, string> = {
  en: 'English',
  sv: 'Svenska'
};

/**
 * The request header the proxy passes the path's locale prefix in.
 *
 * Set only by the proxy, which drops any copy the visitor sent.
 */
export const SITE_LOCALE_HEADER = 'x-site-locale';

export const isSiteLocale = (value: unknown): value is SupportedLocale =>
  SITE_LOCALES.includes(value as SupportedLocale);

/**
 * Split a leading locale segment off a site path.
 *
 * @example
 * splitLocalePath('/sv/about'); // { locale: 'sv', path: '/about' }
 * splitLocalePath('/sv'); // { locale: 'sv', path: '/' }
 * splitLocalePath('/svenska'); // { locale: null, path: '/svenska' }
 */
export const splitLocalePath = (
  pathname: string
): { locale: SupportedLocale | null; path: string } => {
  const [, first, ...rest] = pathname.split('/');

  if (!isSiteLocale(first)) {
    return { locale: null, path: pathname };
  }

  return { locale: first, path: `/${rest.join('/')}` };
};

/**
 * Roots the app serves beside the site's pages: the admin, the API, Next's
 * own files, local media storage and the statistics proxy
 */
const NOT_PAGES = [
  'admin',
  'api',
  'maintenance',
  '_next',
  'media',
  'stock-media',
  'stats'
];

/**
 * Whether a path is one of the site's pages, which a language prefix applies
 * to. Not a full url, an anchor, a file (page slugs never hold a dot) or
 * anything under a root the app serves beside the site.
 *
 * @param path - A path from the root; a query or anchor is ignored
 */
export const isPagePath = (path: string): boolean => {
  if (!path.startsWith('/') || path.startsWith('//')) {
    return false;
  }

  const pathname = path.split(/[?#]/)[0];
  return !pathname.includes('.') && !NOT_PAGES.includes(pathname.split('/')[1]);
};

/**
 * The site path a document has in the given locale.
 *
 * The default locale keeps the bare path; any other gets its code in front.
 * Anything not a page (see `isPagePath`) is returned as it is, and so is a
 * path that already names a locale, so localizing twice changes nothing.
 *
 * @param path - A bare site path, such as `/about` or `/posts/hello?x=1`
 * @param locale - The locale to link to
 * @param defaultLocale - The site's default locale, which has no prefix
 */
export const localizePath = (
  path: string,
  locale: SupportedLocale,
  defaultLocale: SupportedLocale
): string => {
  if (
    locale === defaultLocale ||
    !isPagePath(path) ||
    splitLocalePath(path.split(/[?#]/)[0]).locale
  ) {
    return path;
  }

  // The root keeps no trailing slash, but its query or anchor stays
  return path === '/' || /^\/[?#]/.test(path)
    ? `/${locale}${path.slice(1)}`
    : `/${locale}${path}`;
};

/**
 * Whether a page slug would be read as a locale prefix.
 *
 * A page at `/sv` or `/sv/...` would never be reached once the proxy takes
 * that segment for the locale, so the slug field refuses one.
 */
export const isLocaleSlug = (slug: string): boolean =>
  isSiteLocale(slug.replace(/^\/+/, '').split('/')[0]);
