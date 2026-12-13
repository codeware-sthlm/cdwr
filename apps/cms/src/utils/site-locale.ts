import {
  isPagePath,
  localizePath,
  splitLocalePath
} from '@codeware/shared/util/i18n';
import type { TenantRuntimeConfig } from '@codeware/shared/util/payload-types';
import type { SiteAlternate } from '@codeware/shared/util/payload-utils';
import type { TypedLocale } from 'payload';

/**
 * Where a site path with a locale prefix the site won't serve under that
 * prefix belongs instead, or `null` to serve it as it is.
 *
 * The default locale has no prefix of its own, so `/en/about` on an
 * English site is `/about` for good. A locale the site doesn't serve is
 * served in the default too, at its own address, but only for now: the
 * tenant may add it later. Either way one page keeps one url.
 *
 * @param pathname - The path the visitor asked for, prefix included
 * @param search - Its query string, kept on the way
 * @param served - The locale the runtime resolved for this request
 * @param defaultLocale - The site's default locale
 */
export const localeRedirect = ({
  pathname,
  search = '',
  served,
  defaultLocale
}: {
  pathname: string;
  search?: string;
  served: TypedLocale;
  defaultLocale: TypedLocale;
}): { to: string; permanent: boolean } | null => {
  const { locale, path } = splitLocalePath(pathname);

  // A prefix the runtime didn't serve resolved to the default. Only a page
  // the proxy would have served is a target: `/sv//host` must never become
  // a redirect to another site
  return locale && served === defaultLocale && isPagePath(path)
    ? { to: `${path}${search}`, permanent: locale === defaultLocale }
    : null;
};

/** What a page's address depends on: the locale it is served in, and the rest */
type SiteLocales = Pick<
  TenantRuntimeConfig,
  'locale' | 'defaultLocale' | 'locales'
>;

/**
 * A document's address in the language it is served in, and in each of the
 * others, for its canonical link and its `hreflang` alternates.
 *
 * A site in one language has no alternates. `x-default` is the default
 * locale's address, the one a visitor lands on without choosing.
 *
 * @param path - The document's bare site path, as `sitePath` gives it
 * @param config - The tenant config; without one the path stands alone
 */
export const localeAlternates = (
  path: string,
  config: SiteLocales | null | undefined
): { path: string; alternates: Array<SiteAlternate> } => {
  if (!config) {
    return { path, alternates: [] };
  }

  const { locale, defaultLocale, locales } = config;
  const alternates =
    locales.length > 1
      ? [
          ...locales.map((code) => ({
            hreflang: code,
            path: localizePath(path, code, defaultLocale)
          })),
          { hreflang: 'x-default', path }
        ]
      : [];

  return { path: localizePath(path, locale, defaultLocale), alternates };
};
