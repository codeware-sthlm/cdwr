import { isShowcaseSlug } from '@codeware/shared/util/pure';

import { defineCommand } from '../../cli/command';
import { CliError, UsageError } from '../../cli/errors';
import { input } from '../../cli/inputs';
import {
  resolveDatabaseUrl,
  runCmsScript,
  withDatabase
} from '../../services/database';
import {
  ENVIRONMENTS,
  environmentInput,
  previewAppInput
} from '../../services/environment';
import type { Environment } from '../../services/infisical';

import {
  type ResetReport,
  SHOWCASE_SLUGS,
  parseResetReport,
  planNotes,
  planSteps,
  resultSummary
} from './reset-showcase.logic';

/**
 * Runs the reset in the cms app, where Payload lives.
 *
 * A dry run is not a simulation: the reset really runs, inside a transaction
 * that is then rolled back, so the plan shows what the write did.
 */
export async function resetInPayload(
  root: string,
  environment: Environment,
  databaseUrl: string,
  tenantSlug: string,
  dryRun: boolean
): Promise<ResetReport> {
  const { stdout } = await runCmsScript(
    root,
    'reset-showcase.ts',
    environment,
    {
      RESET_DATABASE_URL: databaseUrl,
      RESET_TENANT_SLUG: tenantSlug,
      RESET_DRY_RUN: String(dryRun)
    },
    { reports: 'RESET_REPORT' }
  );

  return parseResetReport(stdout);
}

interface PlanData {
  environment: Environment;
  databaseUrl: string;
  tenant: string;
}

/** The report of a reset that did something, or the error saying why not. */
function resetOrThrow(
  report: ResetReport,
  environment: string
): Extract<ResetReport, { status: 'reset' }> {
  if (report.status === 'failed') {
    throw new CliError(`The reset of '${report.slug}' failed: ${report.error}`);
  }
  if (report.status === 'not-provisioned') {
    throw new CliError(
      `'${report.slug}' is not provisioned in ${environment}, so there is nothing to reset`
    );
  }
  if (report.status === 'not-a-showcase') {
    throw new CliError(
      `'${report.slug}' in ${environment} is not flagged as a showcase, so it is not the reset's to touch. Apply its registry definition with \`cdwr tenant apply-site\` first.`
    );
  }
  if (report.status === 'busy') {
    throw new CliError(
      `Another reset of the showcases is running in ${environment}. Try again when it is done.`
    );
  }
  return report;
}

/**
 * Puts a showcase back to its definition, as the nightly reset does.
 *
 * Everything a visitor left goes, whoever made it, and the definition's own
 * documents are recreated. Destructive, so it confirms; on production that
 * means typing the tenant's name. `--dry-run` stops after the plan, which is
 * the reset run and rolled back.
 */
export default defineCommand<
  {
    environment: ReturnType<typeof environmentInput<typeof ENVIRONMENTS>>;
    previewApp: ReturnType<typeof previewAppInput>;
    tenant: ReturnType<typeof input.select<string>>;
  },
  PlanData
>({
  summary: 'Put a showcase back to its definition',
  description:
    'Removes everything a visitor left and recreates the definition, as the nightly reset does. The plan is produced by running the reset and rolling it back, so it is what the write actually did rather than a guess.',
  danger: 'destructive',
  needs: ['fly', 'infisical'],
  inputs: {
    environment: environmentInput(ENVIRONMENTS),
    previewApp: previewAppInput(),
    tenant: input.select<string>({
      prompt: 'Which showcase?',
      short: 't',
      description: 'A showcase in the registry',
      choices: () => SHOWCASE_SLUGS.map((value) => ({ value }))
    })
  },

  async plan(ctx, { environment, previewApp, tenant }) {
    if (!isShowcaseSlug(tenant)) {
      throw new UsageError(
        `'${tenant}' is not a showcase`,
        `The showcases are ${SHOWCASE_SLUGS.join(', ')}`
      );
    }

    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);

    const result = await ctx.ui.task(
      `Resetting '${tenant}' and rolling back, to see what it does`,
      () =>
        withDatabase(databaseUrl, (url) =>
          resetInPayload(ctx.root, environment, url, tenant, true)
        ),
      (r) => r.status
    );
    const report = resetOrThrow(result, environment);

    return {
      steps: planSteps(report),
      notes: planNotes(report),
      target: { environment, name: tenant },
      data: { environment, databaseUrl, tenant }
    };
  },

  async apply(ctx, { environment, databaseUrl, tenant }) {
    const result = await ctx.ui.task(
      `Resetting '${tenant}'`,
      () =>
        withDatabase(databaseUrl, (url) =>
          resetInPayload(ctx.root, environment, url, tenant, false)
        ),
      (r) => r.status
    );
    const report = resetOrThrow(result, environment);

    const { summary, details } = resultSummary(report);

    return {
      summary,
      details,
      next: [
        `Open '${tenant}' and check it reads the way the definition intends`
      ],
      json: report
    };
  }
});
