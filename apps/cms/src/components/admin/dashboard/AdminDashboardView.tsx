import {
  QueryMultipleOptions,
  countUnreadSubmissions,
  getCollectionActivity,
  getCollectionCounts,
  getCountableSlugs,
  getPages,
  getPosts,
  getPreference,
  mapToRuntime
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import type { RecentDoc } from '@codeware/app-cms/ui/dashboard';
import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import { hasRole } from '@codeware/app-cms/util/misc';
import type { SupportedLocale } from '@codeware/shared/util/i18n';
import type {
  CollectionSlug,
  Page,
  Post
} from '@codeware/shared/util/payload-types';
import type {
  AdminViewServerProps,
  BasePayload,
  ServerProps,
  Where
} from 'payload';
import React from 'react';

import { getFirstSiteState } from '../first-site/first-site-access';
import { getStarred } from '../get-starred';
import { formatRelativeTime } from '../utils/relative-time';
import { getTenantWhere } from '../utils/tenant-where';

import { AdminDashboard } from './AdminDashboard.client';
import {
  DASHBOARD_PREFERENCES_KEY,
  DEFAULT_DASHBOARD_TAB,
  type DashboardPreferences,
  isDashboardTab
} from './dashboard-preferences';
import { getPlatformData } from './get-platform-data';
import { isSitePending } from './is-site-pending';
import { PANEL_MAX_LIMIT } from './panel-limits';
import { type SiteAddressing, siteHref, tenantSiteOrigin } from './site-href';

const SKIPPED_COUNT_SLUGS: Set<CollectionSlug> = new Set([
  // Multi-tenant globals only have one document by design
  'navigation',
  'site-settings'
] satisfies CollectionSlug[]);

const toRecentDoc = (
  doc: Post | Page,
  collectionSlug: 'posts' | 'pages',
  siteHref?: string
): RecentDoc => ({
  id: String(doc.id),
  // New unpublished drafts may not have a name/title yet
  title: ('title' in doc ? doc.title : doc.name) ?? '',
  collectionSlug,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
  status: doc._status ?? undefined,
  ...(siteHref && { siteHref })
});

const tenantIdOf = (doc: {
  tenant?: number | { id: number } | null;
}): number | null =>
  typeof doc.tenant === 'object'
    ? (doc.tenant?.id ?? null)
    : (doc.tenant ?? null);

type TenantSite = SiteAddressing & {
  /** `undefined` when this app serves the site itself (tenant mode) */
  origin: string | null | undefined;
};

/**
 * How each tenant the published docs belong to addresses its site, read once
 * per tenant: its landing page and default locale, and in host mode its origin.
 * Tenant mode reads no origin: that app serves the site, so links stay relative.
 */
const getTenantSites = async (
  payload: BasePayload,
  docs: Array<Post | Page>,
  hostMode: boolean
): Promise<Map<number, TenantSite>> => {
  const ids = [
    ...new Set(
      docs
        .filter((doc) => doc._status !== 'draft')
        .map(tenantIdOf)
        .filter((id): id is number => typeof id === 'number')
    )
  ];
  if (!ids.length) {
    return new Map();
  }
  const [settings, tenants] = await Promise.all([
    payload.find({
      collection: 'site-settings',
      where: { tenant: { in: ids } },
      select: {
        tenant: true,
        general: { landingPage: true, defaultLocale: true }
      },
      depth: 0,
      limit: ids.length,
      pagination: false
    }),
    hostMode
      ? payload.find({
          collection: 'tenants',
          where: { id: { in: ids } },
          select: { slug: true, domains: true },
          depth: 0,
          limit: ids.length,
          pagination: false
        })
      : null
  ]);
  const origins = new Map(
    (tenants?.docs ?? []).map((tenant) => [tenant.id, tenantSiteOrigin(tenant)])
  );
  const addressing = new Map(
    settings.docs.map((doc) => {
      const landing = doc.general?.landingPage;
      return [
        tenantIdOf(doc),
        {
          landingPageId: typeof landing === 'object' ? landing?.id : landing,
          defaultLocale: doc.general?.defaultLocale
        } satisfies SiteAddressing
      ];
    })
  );
  return new Map(
    ids.map((id) => [
      id,
      {
        ...addressing.get(id),
        origin: hostMode ? (origins.get(id) ?? null) : undefined
      }
    ])
  );
};

const byUpdatedAtDesc = (a: RecentDoc, b: RecentDoc) =>
  new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();

/**
 * Server-component wrapper for the custom admin dashboard.
 *
 * Fetches all data through the shared data-access layer (Payload local API,
 * access control applied via the authenticated runtime) and passes plain
 * serializable props to the client component.
 *
 * Payload passes non-serializable props (locale config with toString methods)
 * here — we consume them without forwarding them.
 */
const AdminDashboardView: React.FC<
  ServerProps & Pick<AdminViewServerProps, 'initPageResult'>
> = async ({ payload, user, locale, initPageResult }) => {
  // A session that owes its second factor is refused every read below, and
  // the providers are already sending it on to verify or setup
  if (isSecondFactorPending(user)) {
    return null;
  }

  const runtime = mapToRuntime(payload, user);
  const tenantWhere = await getTenantWhere(user);

  // The platform tab is system-only, and one fact decides both whether it is
  // rendered and whether its data is fetched — two checks could drift into a
  // visible but empty tab, or a fetch nobody sees
  const canSeePlatform = hasRole(user ?? null, 'system-user');
  // `getEnv()` revalidates the whole environment on every call, so it is
  // parsed once here and handed down rather than read per widget
  const env = getEnv();
  const draftsWhere: Where = {
    and: [
      ...(tenantWhere ? [tenantWhere] : []),
      { _status: { equals: 'draft' } }
    ]
  };

  // Query with `draft: true` so filters, sorting and returned data reflect
  // each document's newest version. Never-published documents keep their
  // creation state in the main table (e.g. `tenant` may still be null there),
  // so main-table queries would miss them once a workspace is selected.
  //
  // Each panel merges two collections, so fetch the panel maximum from both —
  // the client slices the merged list to the user's selected limit.
  const listOptions: QueryMultipleOptions<'pages' | 'posts'> = {
    draft: true,
    locale: locale?.code as SupportedLocale,
    where: tenantWhere,
    limit: PANEL_MAX_LIMIT,
    sort: '-updatedAt',
    depth: 0
  };
  const draftOptions: QueryMultipleOptions<'pages' | 'posts'> = {
    ...listOptions,
    where: draftsWhere
  };

  // Count only the collections visible to this user (respecting access control).
  // The tenant scope is applied per-collection inside `getCollectionCounts`, so
  // non-tenant collections (faq) keep their count when a workspace is selected.
  const slugsToCount = getCountableSlugs(payload, user, {
    skip: SKIPPED_COUNT_SLUGS
  });

  // Resolve the last-used tab server-side so the client seeds `useState` with
  // it directly — no mount-time effect, so no flash to the default tab.
  const resolveActiveTab = async () => {
    const preferences = await getPreference<DashboardPreferences>(
      runtime,
      DASHBOARD_PREFERENCES_KEY
    );
    const stored = preferences?.activeTab;
    if (!isDashboardTab(stored)) {
      return DEFAULT_DASHBOARD_TAB;
    }
    // A user demoted since they last chose the platform tab would otherwise be
    // handed a value no trigger matches, which renders a blank pane in silence
    return stored === 'platform' && !canSeePlatform
      ? DEFAULT_DASHBOARD_TAB
      : stored;
  };

  const [
    counts,
    activity,
    unreadSubmissions,
    recentPosts,
    recentPages,
    draftPosts,
    draftPages,
    activeTab,
    initialStarred,
    platform
  ] = await Promise.all([
    getCollectionCounts(runtime, slugsToCount, { tenantWhere }),
    // The same slugs and scope, as 14 daily edit counts for the cards' sparklines
    getCollectionActivity(runtime, slugsToCount, { tenantWhere }),
    countUnreadSubmissions(runtime, { tenantWhere }),
    getPosts(runtime, listOptions),
    getPages(runtime, listOptions),
    getPosts(runtime, draftOptions),
    getPages(runtime, draftOptions),
    resolveActiveTab(),
    getStarred(payload, user),
    canSeePlatform
      ? getPlatformData(payload, user, env, (checkedAt) =>
          formatRelativeTime(checkedAt, locale?.code ?? 'en')
        )
      : null
  ]);

  // The messages task counts unread rather than everything ever received, so
  // the number falls as the editor works through them. Only the task card
  // switches — the All-content card keeps showing how many the collection holds
  const taskCounts: Record<string, number> =
    'form-submissions' in counts && unreadSubmissions !== null
      ? { 'form-submissions': unreadSubmissions }
      : {};

  // A published doc's row opens its live page: relative in tenant mode, where
  // this app serves the site, else on the doc's tenant's own domain
  const hostMode = env.APP_MODE.type === 'host';
  const tenantSites = await getTenantSites(
    payload,
    [...(recentPosts?.docs ?? []), ...(recentPages?.docs ?? [])],
    hostMode
  );
  const withSiteHref = (doc: Post | Page, collection: 'posts' | 'pages') => {
    const tenantId = tenantIdOf(doc);
    const site = tenantId === null ? undefined : tenantSites.get(tenantId);
    return toRecentDoc(
      doc,
      collection,
      siteHref({
        collection,
        doc,
        locale: locale?.code as SupportedLocale | undefined,
        ...site,
        // A host tenant unread has no site to open
        origin: site ? site.origin : hostMode ? null : undefined
      })
    );
  };

  const recentDocs = [
    ...(recentPosts?.docs ?? []).map((doc) => withSiteHref(doc, 'posts')),
    ...(recentPages?.docs ?? []).map((doc) => withSiteHref(doc, 'pages'))
  ]
    .sort(byUpdatedAtDesc)
    .slice(0, PANEL_MAX_LIMIT);

  const drafts = [
    ...(draftPosts?.docs ?? []).map((doc) => toRecentDoc(doc, 'posts')),
    ...(draftPages?.docs ?? []).map((doc) => toRecentDoc(doc, 'pages'))
  ]
    .sort(byUpdatedAtDesc)
    .slice(0, PANEL_MAX_LIMIT);

  const userName = user?.name ?? '';
  const showBuildSite =
    (await getFirstSiteState(initPageResult.req, user)).kind === 'available';
  const pendingSite = await isSitePending(initPageResult.req, user);

  return (
    <AdminDashboard
      userName={userName}
      counts={counts}
      activity={activity}
      taskCounts={taskCounts}
      recentDocs={recentDocs}
      drafts={drafts}
      initialActiveTab={activeTab}
      initialStarred={initialStarred}
      platform={platform}
      showBuildSite={showBuildSite}
      pendingSite={pendingSite}
    />
  );
};

export default AdminDashboardView;
