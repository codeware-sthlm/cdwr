import { type SupportedLocale, localizePath } from '@codeware/shared/util/i18n';
import type { Tenant } from '@codeware/shared/util/payload-types';
import {
  type SiteCollection,
  adoptableDomains,
  sitePath
} from '@codeware/shared/util/payload-utils';

/**
 * The origin a tenant's site answers on, for the host admin.
 *
 * Its headless app's domain when it has one, else its cms tenant app's; the
 * primary domain first, else the first that serves. `null` when neither app has
 * a domain with an issued certificate, since then there is no live page to open.
 */
export const tenantSiteOrigin = (
  tenant: Pick<Tenant, 'slug' | 'domains'> | null | undefined
): string | null => {
  if (!tenant?.slug) {
    return null;
  }
  for (const app of [
    `cdwr-headless-${tenant.slug}`,
    `cdwr-cms-${tenant.slug}`
  ]) {
    const { primary, origins } = adoptableDomains(tenant.domains, app);
    const origin = primary ?? origins[0];
    if (origin) {
      return origin;
    }
  }
  return null;
};

/** What the tenant's site settings say about its addresses. */
export type SiteAddressing = {
  /** The page the site answers at `/` */
  landingPageId?: number | null;
  /** The locale whose pages have no prefix; others get `/<code>` in front */
  defaultLocale?: SupportedLocale | null;
};

type Args = SiteAddressing & {
  collection: SiteCollection;
  doc: {
    id?: number | string | null;
    slug?: string | null;
    _status?: string | null;
  };
  locale: SupportedLocale | undefined;
  /**
   * The site's origin, or `undefined` for a relative link when this app
   * serves the site itself (tenant mode)
   */
  origin: string | null | undefined;
};

/**
 * The live page of a document, for the dashboard's View on site button.
 *
 * Only a document whose newest version is published has one: the docs are
 * read with `draft: true`, so a published doc with a newer draft reads `draft`
 * and its live page would not show what the editor last saved. A document
 * without a slug has no page of its own, and a host-mode tenant without an
 * origin no site to open.
 */
export const siteHref = ({
  collection,
  doc,
  locale,
  origin,
  landingPageId,
  defaultLocale
}: Args): string | undefined => {
  // A doc without a status predates drafts and is live, as the access rules say
  if (doc._status === 'draft' || !doc.slug || origin === null) {
    return undefined;
  }

  // The site reads the locale from the path, never from a query
  const bare = sitePath(collection, doc, landingPageId);
  const path =
    locale && defaultLocale ? localizePath(bare, locale, defaultLocale) : bare;

  return origin ? new URL(path, origin).toString() : path;
};
