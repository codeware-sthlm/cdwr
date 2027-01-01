import {
  type CollectionSlug,
  type Where,
  appendVersionToQueryKey
} from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

import { isTenantScoped } from './is-tenant-scoped';

/** Number of UTC days in an activity series, today included */
export const ACTIVITY_DAYS = 14;

/** Most rows read per collection; a busier window undercounts its oldest days */
export const ACTIVITY_ROW_CAP = 500;

const DAY_MS = 24 * 60 * 60 * 1000;

const utcMidnight = (date: Date): number =>
  Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/**
 * Bucket timestamps into daily counts over the last `days` UTC days.
 *
 * Dates before the window, after the UTC day of `now`, or invalid are ignored.
 *
 * @param dates - ISO strings or dates to count
 * @param now - Reference time; its UTC day is the last bucket
 * @param days - Number of daily buckets
 * @returns Counts, oldest day first and today last
 */
export function bucketDailyActivity(
  dates: readonly (string | Date)[],
  now: Date,
  days = ACTIVITY_DAYS
): number[] {
  const today = utcMidnight(now);
  const buckets = Array.from({ length: days }, () => 0);

  for (const value of dates) {
    const time = new Date(value).getTime();
    if (Number.isNaN(time)) {
      continue;
    }
    const age = Math.floor((today - utcMidnight(new Date(time))) / DAY_MS);
    if (age >= 0 && age < days) {
      buckets[days - 1 - age] += 1;
    }
  }
  return buckets;
}

/**
 * Daily edit counts across multiple collections, respecting access control.
 *
 * A collection with versions counts every save (autosave updates its row in
 * place); any other counts the documents last changed that day. At most
 * `ACTIVITY_ROW_CAP` rows are read per collection, so a very busy fortnight
 * undercounts its oldest days.
 *
 * The `tenantWhere` scope is applied only to tenant-scoped collections.
 * Collections without timestamps, and those whose read failed, are omitted.
 *
 * @param runtime - Authenticated Payload runtime instance
 * @param slugs - Collection slugs to read
 * @param options - Optional tenant scope, number of days and reference time
 * @returns Map of slug → daily counts, oldest day first and today last
 */
export async function getCollectionActivity(
  runtime: PayloadRuntime,
  slugs: CollectionSlug[],
  options: { tenantWhere?: Where; days?: number; now?: Date } = {}
): Promise<Record<string, number[]>> {
  const { payload } = runtime;
  const { tenantWhere, days = ACTIVITY_DAYS, now = new Date() } = options;
  const start = new Date(utcMidnight(now) - (days - 1) * DAY_MS);
  const since: Where = {
    updatedAt: { greater_than_equal: start.toISOString() }
  };

  const entries = await Promise.all(
    slugs.map(async (slug) => {
      const config = payload.config.collections.find((c) => c.slug === slug);
      if (config?.timestamps === false) {
        return null;
      }
      const scoped = tenantWhere && isTenantScoped(runtime, slug);
      const common = {
        collection: slug,
        select: { updatedAt: true },
        depth: 0,
        limit: ACTIVITY_ROW_CAP,
        pagination: false,
        sort: '-updatedAt',
        overrideAccess: payload.authenticatedUser === null,
        user: payload.authenticatedUser
      } as const;

      try {
        if (config?.versions) {
          const { docs } = await payload.findVersions({
            ...common,
            // An include select can be applied to the version's own fields,
            // so ask for its `updatedAt` as well and fall back to it
            select: { updatedAt: true, version: { updatedAt: true } },
            where: scoped
              ? // A version row holds the document's fields under `version`
                { and: [since, appendVersionToQueryKey(tenantWhere)] }
              : since
          });
          return [
            slug,
            bucketDailyActivity(
              docs.flatMap((doc) => {
                const updatedAt =
                  doc.updatedAt ??
                  (doc.version && 'updatedAt' in doc.version
                    ? doc.version.updatedAt
                    : undefined);
                return updatedAt ? [updatedAt] : [];
              }),
              now,
              days
            )
          ] as const;
        }

        const { docs } = await payload.find({
          ...common,
          where: scoped ? { and: [since, tenantWhere] } : since
        });
        return [
          slug,
          bucketDailyActivity(
            docs.flatMap((doc) => ('updatedAt' in doc ? [doc.updatedAt] : [])),
            now,
            days
          )
        ] as const;
      } catch {
        // Mirror the `disableErrors` semantics of the find-based functions
        return null;
      }
    })
  );

  const activity: Record<string, number[]> = {};
  for (const entry of entries) {
    if (entry) {
      activity[entry[0]] = entry[1];
    }
  }
  return activity;
}
