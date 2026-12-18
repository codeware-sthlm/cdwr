import {
  getDocsIndex,
  getPages,
  getPosts,
  getTours,
  isShowcase
} from '@codeware/app-cms/data-access';
import {
  SITEMAP_LIMIT,
  publicVisibilityWhere,
  sitemapEntries
} from '@codeware/shared/util/payload-utils';
import type { MetadataRoute } from 'next';

import { payloadRuntime } from '../../security/payload-runtime';
import { isSiteGated } from '../../utils/site-gated';
import { localeAlternates } from '../../utils/site-locale';

/** Answered per request: the gate and the content only exist at runtime */
export const dynamic = 'force-dynamic';

/**
 * The tenant's published, public pages, posts, tours and docs.
 *
 * Read as a visitor, so a signed-in editor gets the same list a crawler would;
 * the visibility rule is applied on top because access control lets an editor
 * read members-only content. Empty while the site is gated or has no tenant,
 * the same cases robots.txt keeps crawlers out of. Also empty for a showcase,
 * a demo site that is not to be listed.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (isSiteGated()) {
    return [];
  }

  const runtime = await payloadRuntime({ asVisitor: true });
  if (!runtime.tenantConfig || isShowcase(runtime.tenantConfig)) {
    return [];
  }

  // The address the site calls its own, the workspace's primary domain once
  // adopted, so the list names one host whichever one the crawler came in on
  const origin = runtime.payload.config.serverURL;
  if (!origin) {
    return [];
  }

  // Listed in the default locale; a slug is the same in every one
  const query = { depth: 0, limit: SITEMAP_LIMIT };
  // Tours have no visibility field, and Payload refuses a query on one
  const visible = { ...query, where: publicVisibilityWhere };
  const [pages, posts, tours, docs] = await Promise.all([
    getPages(runtime, visible),
    getPosts(runtime, visible),
    getTours(runtime, query),
    getDocsIndex(runtime, { where: publicVisibilityWhere })
  ]);

  return sitemapEntries({
    pages: pages?.docs ?? [],
    posts: posts?.docs ?? [],
    tours: tours?.docs ?? [],
    docs,
    landingId: runtime.tenantConfig.landingPage.id,
    origin,
    alternates: (path) =>
      localeAlternates(path, runtime.tenantConfig).alternates
  }).map(({ url, lastModified, languages }) => ({
    url,
    ...(lastModified && { lastModified }),
    ...(languages && { alternates: { languages } })
  }));
}
