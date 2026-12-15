import type { Payload } from 'payload';

import { type ApplyReport, applySiteDefinition } from './apply-site-definition';
import {
  clearDemoPassword,
  ensureDemoUser,
  rotateDemoPassword
} from './demo-user';
import type { VisitorRemoval } from './remove-managed-documents';
import { withShowcaseResetLock } from './seed-lock';
import { SHOWCASES, type Showcase, showcaseFor } from './showcases';

/** What became of one showcase. */
export type ShowcaseResetResult =
  | { slug: string; status: 'reset'; report: ApplyReport; recorded: boolean }
  | { slug: string; status: 'failed'; error: string; recorded: boolean }
  /** No tenant has the slug yet: the showcase is not provisioned */
  | { slug: string; status: 'not-provisioned' }
  /**
   * A tenant has the slug but is not flagged as a showcase, or carries no
   * page of the registry's definition: it is not the reset's to touch
   */
  | { slug: string; status: 'not-a-showcase' }
  /** Another reset holds the lock; only `resetShowcaseAlone` says so */
  | { slug: string; status: 'busy' };

export type ShowcaseResetOptions = {
  /** Roll back instead of committing, and write no outcome. Defaults to true */
  dryRun?: boolean;
  /** Where bundled media is served from, as for `applySiteDefinition` */
  mediaBaseUrl?: string;
  /** When the reset ran, for the outcome. Defaults to now */
  now?: Date;
};

/** Long enough for an error's first lines, short enough for a desk row */
const MAX_OUTCOME = 500;

/**
 * Put one showcase back to its registry definition, and record how it went on
 * the tenant.
 *
 * The outcome is written after the reset's own transaction has committed or
 * rolled back, so a failed reset still leaves `failed: …` behind. A dry run
 * writes nothing at all. `recorded` says whether the outcome reached the
 * tenant.
 *
 * @throws When the slug is not in the registry
 */
export async function resetShowcase(
  payload: Payload,
  slug: string,
  { dryRun = true, mediaBaseUrl, now = new Date() }: ShowcaseResetOptions = {}
): Promise<ShowcaseResetResult> {
  const entry = showcaseFor(slug);
  if (!entry) {
    throw new Error(`'${slug}' is not in the showcase registry`);
  }

  const { docs } = await payload.find({
    collection: 'tenants',
    where: { slug: { equals: slug } },
    depth: 0,
    limit: 1,
    overrideAccess: true
  });
  const tenant = docs[0];
  if (!tenant) {
    return { slug, status: 'not-provisioned' };
  }
  // Nothing is written to it either: the outcome is a showcase's
  if (!tenant.showcase) {
    return { slug, status: 'not-a-showcase' };
  }
  // A tenant flagged before the flag followed the definition (a customer that
  // took a showcase slug) carries no page of the registry's definition, so it
  // is never reset
  const { totalDocs: managed } = await payload.count({
    collection: 'pages',
    where: {
      and: [
        { tenant: { equals: tenant.id } },
        { managedBy: { equals: entry.definition.name } }
      ]
    },
    overrideAccess: true
  });
  if (managed === 0) {
    return { slug, status: 'not-a-showcase' };
  }

  // Logged rather than thrown: the reset itself has already gone the way it
  // went, and the showcases after this one must still be reset
  const record = async (outcome: string): Promise<boolean> => {
    if (dryRun) return true;
    try {
      await payload.update({
        collection: 'tenants',
        id: tenant.id,
        data: {
          showcaseResetAt: now.toISOString(),
          showcaseResetOutcome: outcome.slice(0, MAX_OUTCOME)
        },
        depth: 0,
        overrideAccess: true
      });
      return true;
    } catch (error) {
      payload.logger.error(
        `[resetShowcases] ${slug}: the outcome '${outcome.slice(0, 80)}' was not recorded: ${String(error)}`
      );
      return false;
    }
  };

  let result: ShowcaseResetResult;
  try {
    const report = await applySiteDefinition(payload, entry.definition, {
      tenantSlug: slug,
      reset: true,
      dryRun,
      mediaBaseUrl
    });
    // A reference that led nowhere rolls the apply back: a write that was
    // asked for and did not happen is a failure, not a dry run
    result =
      !dryRun && report.unresolved.length
        ? {
            slug,
            status: 'failed',
            error: `${report.unresolved.length} reference(s) did not resolve, nothing was written`,
            recorded: false
          }
        : { slug, status: 'reset', report, recorded: false };
    // Only once the reset has committed, so a failed one leaves yesterday's
    // password working and shown
    if (!dryRun && result.status === 'reset') {
      await renewDemoLogin(payload, tenant.id, entry.demoUser);
    }
  } catch (error) {
    result = {
      slug,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      recorded: false
    };
  }

  const recorded = await record(
    result.status === 'reset' ? 'ok' : `failed: ${result.error}`
  );
  return { ...result, recorded };
}

/**
 * The demo login as the registry names it, with a new password shown on the
 * site; a showcase without one shows no password
 */
const renewDemoLogin = async (
  payload: Payload,
  tenantId: number,
  demoUser: Showcase['demoUser']
): Promise<void> => {
  if (!demoUser) {
    await clearDemoPassword(payload, tenantId);
    return;
  }
  try {
    const userId = await ensureDemoUser(payload, { tenantId, ...demoUser });
    await rotateDemoPassword(payload, {
      tenantId,
      userId,
      email: demoUser.email
    });
  } catch (error) {
    throw new Error(
      `demo login: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * Reset one showcase while holding the seed lock, as a person does by hand,
 * so it never runs beside the nightly job, a seed or another person's reset.
 * A dry run takes the lock too: it deletes and recreates inside its
 * transaction all the same.
 */
export async function resetShowcaseAlone(
  payload: Payload,
  slug: string,
  options: ShowcaseResetOptions = {}
): Promise<ShowcaseResetResult> {
  const run = await withShowcaseResetLock(payload, () =>
    resetShowcase(payload, slug, options)
  );
  return run.busy ? { slug, status: 'busy' } : run.value;
}

/**
 * Put every provisioned showcase back to its definition, each in its own
 * transaction, so one that fails leaves the others reset.
 *
 * Holds the seed lock: another machine already resetting, or a seed running,
 * makes this one skip.
 */
export async function resetShowcases(
  payload: Payload,
  options: Omit<ShowcaseResetOptions, 'dryRun'> = {}
): Promise<{ busy: true } | { busy: false; results: ShowcaseResetResult[] }> {
  const run = await withShowcaseResetLock(payload, async () => {
    const results: Array<ShowcaseResetResult> = [];
    for (const { slug } of SHOWCASES) {
      results.push(
        await resetShowcase(payload, slug, { ...options, dryRun: false })
      );
    }
    return results;
  });
  return run.busy ? run : { busy: false, results: run.value };
}

/**
 * Whether the showcases have all been reset, and well, since `since`.
 *
 * Only a showcase tenant with an outcome counts: a tenant the reset never
 * recorded (one with no page of its definition) can't hold a night back. It
 * holds when at least one counts and each that counts was reset at or after
 * `since` with outcome `ok`, so a failed reset is run again.
 */
export async function showcasesResetSince(
  payload: Payload,
  since: Date
): Promise<boolean> {
  const { docs } = await payload.find({
    collection: 'tenants',
    where: {
      and: [
        { slug: { in: SHOWCASES.map(({ slug }) => slug) } },
        { showcase: { equals: true } }
      ]
    },
    depth: 0,
    pagination: false,
    overrideAccess: true
  });
  const recorded = docs.filter((tenant) => tenant.showcaseResetAt);
  return (
    recorded.length > 0 &&
    recorded.every(
      (tenant) =>
        new Date(tenant.showcaseResetAt as string).getTime() >=
          since.getTime() && tenant.showcaseResetOutcome === 'ok'
    )
  );
}

/**
 * One log line for a showcase: how it went, and what a visitor had left,
 * counted by collection (`removed 3 pages, 12 tour-signups a visitor left`).
 */
export const describeShowcaseReset = (result: ShowcaseResetResult): string => {
  if (result.status === 'not-provisioned') {
    return `${result.slug}: not provisioned, skipped`;
  }
  if (result.status === 'not-a-showcase') {
    return `${result.slug}: not flagged as a showcase, skipped`;
  }
  if (result.status === 'busy') {
    return `${result.slug}: another reset is running, skipped`;
  }
  const unrecorded = result.recorded ? '' : ' (outcome not recorded)';
  if (result.status === 'failed') {
    return `${result.slug}: failed: ${result.error}${unrecorded}`;
  }
  const counts = countByCollection(result.report.visitorRemoved);
  return counts
    ? `${result.slug}: reset, removed ${counts} a visitor left${unrecorded}`
    : `${result.slug}: reset, nothing a visitor left${unrecorded}`;
};

const countByCollection = (removed: ReadonlyArray<VisitorRemoval>): string =>
  Object.entries(
    removed.reduce<Record<string, number>>((counts, { collection }) => {
      counts[collection] = (counts[collection] ?? 0) + 1;
      return counts;
    }, {})
  )
    .map(([collection, count]) => `${count} ${collection}`)
    .join(', ');
