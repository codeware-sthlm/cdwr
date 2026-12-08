import './exit-guard';

import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { resetShowcaseAlone } from '@codeware/app-cms/feature/seed';

import { report as writeReport } from './report';
import { getScriptPayload, runScript } from './script-payload';

/**
 * Put one showcase back to its registry definition, using the local-api.
 *
 * The same reset the nightly job runs, for a showcase that needs it at once or
 * a run to see what the reset would remove. Runs as a script rather than from
 * the admin panel for the same reason `apply-site` does: it deletes across many
 * collections on the operator's authority.
 *
 * Driven by env vars so the caller controls the target:
 * - `RESET_DATABASE_URL` - target database (required)
 * - `RESET_TENANT_SLUG` - the showcase to reset (required; must be in the
 *   registry)
 * - `RESET_DRY_RUN` - anything but `false` rolls the transaction back and
 *   writes no outcome to the tenant
 *
 * The report is written to stdout as `RESET_REPORT=` for the caller, a failed
 * reset included: its reason is in the report, which the command shows, so
 * only a script that could not run exits non-zero.
 */
async function resetShowcaseScript() {
  const databaseUrl = process.env['RESET_DATABASE_URL'];
  const tenantSlug = process.env['RESET_TENANT_SLUG'];

  // Only an explicit `false` commits. A missing or misspelled value rolls back,
  // which is the direction a mistake should fall
  const dryRun = process.env['RESET_DRY_RUN'] !== 'false';

  for (const [name, value] of [
    ['RESET_DATABASE_URL', databaseUrl],
    ['RESET_TENANT_SLUG', tenantSlug]
  ] as const) {
    if (!value) {
      console.error(`Error: ${name} is required`);
      process.exit(1);
    }
  }

  const payload = await getScriptPayload(databaseUrl as string);

  const result = await resetShowcaseAlone(payload, tenantSlug as string, {
    dryRun,
    mediaBaseUrl: getEnv().SEED_DATA_URL
  });

  // Only what the command shows, not the whole apply report
  const summary =
    result.status === 'reset'
      ? {
          slug: result.slug,
          status: result.status,
          dryRun: result.report.dryRun,
          visitorRemoved: result.report.visitorRemoved.map(
            ({ collection, identifier }) => ({ collection, identifier })
          ),
          removed: result.report.removed.map(({ collection, identifier }) => ({
            collection,
            identifier
          })),
          outcomes: result.report.outcomes.map(({ collection, action }) => ({
            collection,
            action
          })),
          unresolved: result.report.unresolved
        }
      : result;

  console.log(`[RESET] ${tenantSlug}: ${result.status}`);
  writeReport('RESET_REPORT', JSON.stringify(summary));

  process.exit(0);
}

runScript('reset-showcase', resetShowcaseScript);
