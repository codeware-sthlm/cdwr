import type {
  SeedSource,
  SeedStrategy
} from '@codeware/app-cms/util/env-schema';
import { getId } from '@codeware/app-cms/util/misc';
import {
  type SiteSeedEnvironment,
  platform,
  tenantsSeededIn
} from '@codeware/shared/util/seed';
import type { Payload } from 'payload';

import { applyPlatformDefinition } from './apply-platform-definition';
import { applySiteDefinition } from './apply-site-definition';
import { SITE_BY_TENANT } from './definition-for';
import { DOC_FIXTURES } from './doc-fixtures';
import { ensureDoc } from './local-api/ensure-doc';
import { ensureTourSignups } from './local-api/ensure-tour-signups';
import { withSeedLock } from './seed-lock';
import { showcaseFor } from './showcases';

/** Seats on a seeded tour, which the seeded signup list is sized against */
const DEFAULT_TOUR_CAPACITY = 12;

export type SeedEnvironment = 'development' | 'preview' | 'production';

/**
 * Seed Payload collections.
 *
 * The seed process is designed to only make changes when needed.
 * It can run multiple times without creating duplicates.
 *
 * Orchestration only: the platform definition is applied first — its
 * tenants, users, labels, stock media and FAQ — then the site definition of
 * each tenant whose `seedSiteIn` names the environment, then the tour
 * capacity and signups fixture for those tenants.
 *
 * Applies run in a transaction; one that cannot start one refuses.
 *
 * @returns `true` if seeding was successful or skipped for a reason, otherwise `false`
 * @throws Never - just logs errors
 */
export const seed = async (args: {
  environment: SeedEnvironment;
  /** The seeded users' password in preview (`SEED_PASSWORD`); development always uses `dev` */
  password: string | undefined;
  payload: Payload;
  remoteDataUrl: string | undefined;
  source: SeedSource;
  strategy: SeedStrategy;
}): Promise<boolean> => {
  const { environment, payload, source } = args;

  try {
    if (source === 'off') {
      payload.logger.info('[SEED] Seed source is off, skip seeding');
      return true;
    }

    // Production is never seeded, whatever the source says
    if (environment === 'production') {
      payload.logger.warn(
        `[SEED] Seeding is not done in ${environment}, skip seeding`
      );
      return true;
    }

    // Machines booting together would otherwise race on check-then-insert
    return await withSeedLock(payload, () =>
      seedLocked({ ...args, environment })
    );
  } catch (error) {
    payload.logger.error((error as Error).message);
    const cause = (error as Error).cause;
    if (cause) {
      payload.logger.error(
        `[SEED] Cause: ${cause instanceof Error ? cause.message : String(cause)}`
      );
    }
    payload.logger.error('[SEED] Something broke :(');
    return false;
  }
};

/** Everything that writes, run while holding the seed lock */
const seedLocked = async (args: {
  environment: SiteSeedEnvironment;
  password: string | undefined;
  payload: Payload;
  remoteDataUrl: string | undefined;
  strategy: SeedStrategy;
}): Promise<boolean> => {
  const { environment, payload, remoteDataUrl, strategy } = args;

  if (strategy === 'once') {
    // Do not seed if tenants already exists; counted under the lock, so a
    // machine that waited sees what the other one seeded
    const { totalDocs } = await payload.count({
      collection: 'tenants'
    });
    if (totalDocs > 0) {
      payload.logger.info(
        '[SEED] Seed strategy is once, tenants already exists, skip seeding'
      );
      return true;
    }
  }

  payload.logger.info('[SEED] Seed started');

  // Preview has no repository files, so it is the only environment that
  // downloads media; every other environment uses the bundled local files
  const mediaUrl = environment === 'preview' ? remoteDataUrl : undefined;
  const preview = environment === 'preview';
  if (preview && !args.password) {
    payload.logger.warn(
      '[SEED] SEED_PASSWORD is not set, so the seeded users get a random password no one knows'
    );
  }
  // A preview url is public, so its users never get a password from the repo
  const password = preview ? (args.password ?? crypto.randomUUID()) : 'dev';

  // PLATFORM

  // Tenants, users, platform labels, stock media and the FAQ — everything
  // no single site owns
  // A preview serves real visitors, so it keeps the platform's own limit
  const platformDefinition = preview
    ? { ...platform, humanCheckRateLimit: undefined }
    : platform;
  const platformReport = await applyPlatformDefinition(
    payload,
    platformDefinition,
    {
      password,
      mediaBaseUrl: mediaUrl,
      // A preview database outlives a change of password; reset the users it
      // holds, but never to a random one, which would only lock them out
      resetPassword: preview && Boolean(args.password)
    }
  );

  if (platformReport.unresolved.length) {
    // The sites resolve place kinds and hero images against what was just
    // rolled back, so they would only fail one by one
    payload.logger.error(
      `[SEED] Platform has ${platformReport.unresolved.length} reference(s) that lead nowhere; everything but tenants was rolled back:\n` +
        platformReport.unresolved
          .map(
            ({ blockType, field, lookup }) =>
              `  ${blockType}.${field} → '${lookup}'`
          )
          .join('\n')
    );
    return false;
  }

  const platformCreated = platformReport.outcomes.filter(
    ({ action }) => action === 'created'
  ).length;
  payload.logger.info(
    `[SEED] >> Platform: ${platformCreated} created, ${platformReport.outcomes.length - platformCreated} already there`
  );

  // SITES

  // Everything a site is made of — pages, posts, media, tags, categories,
  // forms, navigation, places and tours — is stated in one definition per
  // tenant and applied by the same code that fills a real workspace. So the
  // seed is the apply path's continuous proof rather than a second
  // implementation of it. Only the sites meant for this environment: every
  // tenant and user above exists anyway, a skipped site just stays empty
  const seededTenants = tenantsSeededIn(platform.tenants, environment);
  const skipped = platform.tenants.filter(
    (tenant) => !seededTenants.includes(tenant)
  );
  if (skipped.length) {
    payload.logger.info(
      `[SEED] Sites not seeded in ${environment}: ${skipped.map(({ slug }) => slug).join(', ')}`
    );
  }

  let contentFailed = 0;

  for (const tenant of seededTenants) {
    const definition = SITE_BY_TENANT[tenant.slug];

    try {
      const report = await applySiteDefinition(payload, definition, {
        tenantSlug: tenant.slug,
        dryRun: false,
        locale: tenant.locale,
        mediaBaseUrl: mediaUrl
      });

      if (report.unresolved.length) {
        contentFailed++;
        payload.logger.error(
          `[SEED] '${tenant.slug}' has ${report.unresolved.length} reference(s) that lead nowhere, nothing was written:\n` +
            report.unresolved
              .map(
                ({ blockType, field, lookup }) =>
                  `  ${blockType}.${field} → '${lookup}'`
              )
              .join('\n')
        );
        continue;
      }

      const created = report.outcomes.filter(
        ({ action }) => action === 'created'
      ).length;
      payload.logger.info(
        `[SEED] Site '${tenant.slug}': ${created} created, ${report.outcomes.length - created} already there`
      );
    } catch (e) {
      contentFailed++;
      payload.logger.error((e as Error).message);
    }
  }

  payload.logger.info(
    contentFailed
      ? `[SEED] Problem occurred for ${contentFailed}/${seededTenants.length} sites`
      : '[SEED] >> Sites up to date'
  );

  // A seeded showcase gets its `showcase` flag from `applySiteDefinition` above
  // but no `demoPassword`: the seeded users share one password, and the banner
  // would print it. Its banner says a demo login is coming
  let hadIssues = contentFailed > 0;

  // DOCS

  // Demo data rather than site structure, like the tour signups below: a few
  // docs for the docs search to find, in the sites that exist for the e2e suite
  let docsFailed = 0;

  for (const tenant of seededTenants) {
    const fixtures = DOC_FIXTURES[tenant.slug] ?? [];
    const tenantId = platformReport.tenants.get(tenant.slug)?.id;
    if (!fixtures.length || tenantId === undefined) continue;

    for (const fixture of fixtures) {
      try {
        await ensureDoc(payload, tenantId, fixture, {
          transactionID: undefined
        });
      } catch (e) {
        docsFailed++;
        payload.logger.error((e as Error).message);
      }
    }
  }

  payload.logger.info(
    docsFailed
      ? `[SEED] Problem occurred for ${docsFailed} docs`
      : '[SEED] >> Docs up to date'
  );
  hadIssues = hadIssues || docsFailed > 0;

  // TOUR CAPACITY AND SIGNUPS

  // Demo data rather than site structure, so it stays imperative: a maximum
  // and a signup list give the fill bar, the waiting queue and the promote
  // button something to show. Tours come from the site content just applied,
  // so they are read back from the database
  const transactionID = await payload.db.beginTransaction();
  if (transactionID === null || transactionID === undefined) {
    throw new Error(
      'The database adapter started no transaction. Refusing to apply.'
    );
  }

  try {
    // Only the tours the site definitions own, in the tenants whose site was
    // just seeded; an editor's tour never gets made-up visitors, and a
    // preview seeded before a site was left out keeps its old tours as they are
    const seededTenantIds = seededTenants.flatMap(({ slug }) => {
      const id = platformReport.tenants.get(slug)?.id;
      return id === undefined ? [] : [id];
    });
    const { docs: tourDocs } = await payload.find({
      collection: 'tours',
      depth: 0,
      limit: 0,
      pagination: false,
      where: {
        and: [
          {
            managedBy: {
              in: Object.values(SITE_BY_TENANT).map(({ name }) => name)
            }
          },
          {
            tenant: {
              in: seededTenantIds
            }
          }
        ]
      },
      req: { transactionID }
    });

    // By id, resolved once from the platform apply, which is the only place
    // id, slug and locale meet: the tenant locale a tour's own update must
    // write in, and the showcase a tour belongs to, if any
    const tenantById = new Map(
      [...platformReport.tenants].map(([slug, { id, locale }]) => [
        id,
        { locale, showcase: showcaseFor(slug) }
      ])
    );

    let signupFailed = 0;

    for (const tour of tourDocs) {
      const tenantId = getId(tour.tenant);
      const tenant = tenantById.get(tenantId);

      try {
        // A showcase's registration of interest stays open, as its apply leaves it
        if (
          !tour.maxCustomers &&
          !(tenant?.showcase && tour.intent === 'interest')
        ) {
          await payload.update({
            collection: 'tours',
            id: tour.id,
            // A showcase keeps its tours small, so a visitor can fill one
            // and reach the waiting list
            data: {
              maxCustomers:
                tenant?.showcase?.tourCapacity ?? DEFAULT_TOUR_CAPACITY
            },
            context: { seedAction: true },
            // Tours carry localized required fields. Without the tenant's
            // own locale the update lands on the default one, where those
            // are empty — and validation refuses a tour with no title
            locale: tenant?.locale,
            req: { transactionID }
          });
        }

        // A showcase starts with no signups, as the nightly reset leaves it,
        // so a visitor finds places left
        if (tenant?.showcase) {
          continue;
        }

        const created = await ensureTourSignups(
          payload,
          { tour: tour.id, tenant: tenantId },
          { transactionID }
        );

        if (created) {
          payload.logger.info(
            `[SEED] ${created} signups on tour #${tour.id} for tenant #${tenantId}`
          );
        }
      } catch (e) {
        payload.logger.error((e as Error).message);
        signupFailed++;
      }
    }

    payload.logger.info(
      signupFailed
        ? `[SEED] Problem occurred for ${signupFailed}/${tourDocs.length} tours`
        : '[SEED] >> Tour capacity and signups up to date'
    );
    hadIssues = hadIssues || signupFailed > 0;

    await payload.db.commitTransaction(transactionID);
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID);
    throw error;
  }

  if (hadIssues) {
    payload.logger.warn(
      '[SEED] >> Seed completed with issues, check your data!'
    );
  } else {
    payload.logger.info('[SEED] >> Completed successfully');
  }

  return true;
};
