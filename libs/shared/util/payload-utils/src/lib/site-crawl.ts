import { docsUrl } from '@codeware/shared/util/docs/navigation';

import type { SiteAlternate } from './document-seo';
import { sitePath } from './site-path';

/** Most documents of a kind a sitemap lists; the protocol allows 50 000 URLs */
export const SITEMAP_LIMIT = 5000;

/** One address a sitemap lists */
export type SitemapEntry = {
  /** Absolute */
  url: string;
  /** When the document last changed, as the cms states it */
  lastModified?: string | null;
  /** The same document in each language the site serves, by `hreflang` */
  languages?: Record<string, string>;
};

/** What a sitemap reads of a document: its address and its last change */
type CrawledDoc = {
  id?: number | string | null;
  slug?: string | null;
  updatedAt?: string | null;
};

/** What a sitemap reads of a doc, which lives at its path under `/docs` */
type CrawledTechDoc = {
  path: string;
  updatedAt?: string | null;
};

/**
 * The addresses a sitemap lists for the site's pages, posts, tours and docs.
 *
 * Fetching is the caller's: pass only what a crawler may see. An address
 * listed twice, such as a page that is also the landing page, is listed once,
 * at its first place.
 *
 * @param landingId - The tenant's landing page, which answers at `/`
 * @param origin - The address the site calls its own, so the list names one
 *   host whichever one the crawler came in on
 * @param alternates - A site in more than one language: a document's address
 *   in each of them. Each address is then listed, with the others as its
 *   alternates
 */
export function sitemapEntries({
  pages,
  posts,
  tours,
  docs = [],
  landingId,
  origin,
  alternates
}: {
  pages: ReadonlyArray<CrawledDoc>;
  posts: ReadonlyArray<CrawledDoc>;
  tours: ReadonlyArray<CrawledDoc>;
  docs?: ReadonlyArray<CrawledTechDoc>;
  landingId?: number | string | null;
  origin: string;
  alternates?: (path: string) => ReadonlyArray<SiteAlternate>;
}): Array<SitemapEntry> {
  const paths: Array<{
    path: string;
    doc: { updatedAt?: string | null };
    localized: boolean;
  }> = [
    ...pages.map((doc) => ({
      path: sitePath('pages', doc, landingId),
      doc,
      localized: true
    })),
    ...posts.map((doc) => ({
      path: sitePath('posts', doc),
      doc,
      localized: true
    })),
    ...tours.map((doc) => ({
      path: sitePath('tours', doc),
      doc,
      localized: true
    })),
    // Docs are not localized: one address each, with no alternates
    ...docs.map((doc) => ({ path: docsUrl(doc.path), doc, localized: false }))
  ];

  const seen = new Set<string>();
  return paths.flatMap(({ path, doc, localized }) => {
    if (seen.has(path)) {
      return [];
    }
    seen.add(path);

    const absolute = (to: string) => new URL(to, origin).toString();
    const languages = (localized && alternates?.(path)) || [];
    if (!languages.length) {
      return [{ url: absolute(path), lastModified: doc.updatedAt }];
    }

    const all = Object.fromEntries(
      languages.map(({ hreflang, path }) => [hreflang, absolute(path)])
    );
    // `x-default` names one of the others, so it is no address of its own
    return languages
      .filter(({ hreflang }) => hreflang !== 'x-default')
      .map(({ path }) => ({
        url: absolute(path),
        lastModified: doc.updatedAt,
        languages: all
      }));
  });
}

/** What robots.txt tells every crawler */
export type RobotsRules = {
  allow?: string;
  disallow: Array<string>;
  /** Absolute address of the sitemap */
  sitemap?: string;
};

/**
 * What crawlers are told about the site.
 *
 * A gated site keeps them out altogether; an open one welcomes them, minus
 * what the app serves besides the site, and names its sitemap when its own
 * origin is known.
 *
 * @param disallow - Paths kept out of an open site, such as the cms's `/admin`
 * @param origin - The address the site calls its own
 */
export function robotsRules({
  gated,
  disallow = [],
  origin
}: {
  gated: boolean;
  disallow?: ReadonlyArray<string>;
  origin?: string | null;
}): RobotsRules {
  if (gated) {
    return { disallow: ['/'] };
  }

  return {
    allow: '/',
    disallow: [...disallow],
    ...(origin && { sitemap: new URL('/sitemap.xml', origin).toString() })
  };
}
