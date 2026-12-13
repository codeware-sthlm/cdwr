import { splitLocalePath } from '@codeware/shared/util/i18n';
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

  // A prefix the runtime didn't serve resolved to the default
  return locale && served === defaultLocale
    ? { to: `${path}${search}`, permanent: locale === defaultLocale }
    : null;
};
