import { STATS_PATH } from '@codeware/shared/util/umami';

/**
 * Prefixes whose paths may hold a dot: the statistics relay and the server
 * functions, whose ids can end in a dotted segment.
 *
 * Not `/assets`: Nitro serves the built files before the request handler, so
 * a dotted asset path that gets this far is missing anyway. Nor `/api` or
 * `/.well-known`, where no route serves a dotted path.
 */
const OPEN_PREFIXES = [STATS_PATH, '/_serverFn'];

/**
 * Dotted site paths that a route serves.
 *
 * A spec in the app reads its route files from disk, so a new one that is
 * missing here fails it rather than turning into a 404.
 */
export const SITE_FILES = ['/robots.txt', '/sitemap.xml', '/site-icon.svg'];

/** A dot, also when percent-encoded */
const DOT = /\.|%2e/i;

/**
 * Whether no route can answer this path, so it can be refused before
 * anything renders.
 *
 * Document slugs keep only word characters, dashes and slashes, so a dot
 * never matches one. Without this, a scanner's `/.env` or `/wp-config.php`
 * renders the not-found page, and the root route asks the cms for the whole
 * site first: a burst of probes becomes a burst of cms queries.
 *
 * The counterpart of the cms's `isUnroutableSitePath`, with this app's own
 * routes.
 *
 * @param pathname - Path of the incoming request
 */
export function isUnroutableHeadlessPath(pathname: string): boolean {
  if (!DOT.test(pathname)) {
    return false;
  }

  if (
    OPEN_PREFIXES.some(
      (open) => pathname === open || pathname.startsWith(`${open}/`)
    )
  ) {
    return false;
  }

  // The router matches routes regardless of case
  return !SITE_FILES.includes(pathname.toLowerCase());
}
