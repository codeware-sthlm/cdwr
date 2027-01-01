'use client';

import {
  CollectionCard,
  type DashboardData,
  getSlugIcon
} from '@codeware/app-cms/ui/dashboard';
import { isGlobalCollectionSlug } from '@codeware/app-cms/util/definitions';
import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import type { User } from '@codeware/shared/util/payload-types';
import { useAuth, useTranslation } from '@payloadcms/ui';
import Link from 'next/link';
import type { ClientCollectionConfig, CollectionSlug } from 'payload';
import { useMemo } from 'react';

import {
  type StarredEntry,
  resolveStarred,
  toggleStarred
} from '../nav-preferences';
import { useStarredCollections } from '../use-starred-collections';
import { localize } from '../utils/localize';
import { useVisibleCollections } from '../utils/use-visible-collections';

import { hasCreatePermission } from './has-create-permission';

/**
 * Dashboard All-content tab: one card per visible collection, grouped by the
 * collection's admin group.
 */
export function AllContentTab({
  counts,
  activity,
  initialStarred
}: Pick<DashboardData, 'counts' | 'activity'> & {
  /** Server-resolved starred collections and their owner. */
  initialStarred?: StarredEntry;
}) {
  const { permissions, user } = useAuth<User>();
  const { i18n, t } = useTranslation<TranslationsObject, TranslationsKeys>();
  const visibleCollections = useVisibleCollections();
  const { starred, setStarred } = useStarredCollections(initialStarred);

  const language = i18n.language;

  const visible = useMemo(() => visibleCollections(), [visibleCollections]);

  const grouped = useMemo(() => {
    const map = new Map<string, ClientCollectionConfig[]>();
    for (const col of visible) {
      const group = localize(col.admin.group, language) || '';
      map.set(group, [...(map.get(group) ?? []), col]);
    }
    return map;
  }, [visible, language]);

  const isSystemUser = user?.role === 'system-user';
  const effective = useMemo(
    () =>
      resolveStarred(starred, {
        isSystemUser,
        visible: visible.map((col) => col.slug)
      }),
    [starred, isSystemUser, visible]
  );

  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {t('dashboard:contentLead')}
      </p>

      {[...grouped.entries()].map(([groupName, collections]) => (
        <section key={groupName}>
          <h2 className="mb-3 text-xs font-semibold tracking-widest text-muted-foreground uppercase">
            {groupName}
          </h2>
          <div className="grid-cols-content-cards grid gap-4">
            {collections.map((col) => {
              const href = `/admin/collections/${col.slug}`;
              const count = counts[col.slug];
              const days = activity[col.slug];
              const thisWeek = days
                ?.slice(-7)
                .reduce((sum, edits) => sum + edits, 0);
              // Hide "New" for globals (single-doc, no create page) and where
              // the user lacks create permission.
              const canCreate =
                !isGlobalCollectionSlug(col.slug) &&
                hasCreatePermission(permissions, col.slug);
              return (
                <CollectionCard
                  key={col.slug}
                  href={href}
                  createHref={canCreate ? `${href}/create` : undefined}
                  label={localize(col.labels.plural, language, col.slug)}
                  description={
                    localize(col.admin.description, language) || undefined
                  }
                  countLabel={
                    count !== undefined
                      ? t('dashboard:items', { count })
                      : t('dashboard:openToEdit')
                  }
                  activity={days}
                  activityLabel={
                    thisWeek === undefined
                      ? undefined
                      : thisWeek === 0
                        ? t('dashboard:noEditsThisWeek')
                        : thisWeek === 1
                          ? t('dashboard:editsThisWeekOne')
                          : t('dashboard:editsThisWeek', { count: thisWeek })
                  }
                  activityAriaLabel={t('dashboard:activityAria')}
                  newLabel={canCreate ? t('dashboard:newButton') : undefined}
                  starred={effective.includes(col.slug)}
                  onStarredChange={() =>
                    setStarred(toggleStarred(effective, col.slug))
                  }
                  starLabel={t('dashboard:showInSidebar')}
                  icon={getSlugIcon(col.slug)}
                  linkComponent={Link}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
