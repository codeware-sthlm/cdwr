import { type DocsSyncReport, readManifest } from '@codeware/shared/util/docs';

import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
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
import { run } from '../../services/shell';

import {
  fileDatesFrom,
  manifestFiles,
  nothingSummary,
  nothingToApply,
  parseDocsReport,
  planNotes,
  planStepDetails,
  resultSummary,
  syncDanger
} from './sync.logic';

/**
 * Runs the import in the cms app, where Payload lives.
 *
 * A dry run is not a simulation: the docs really are imported, inside a
 * transaction that is then rolled back, so Payload validates every doc on the
 * way in. What the plan shows is what the write did.
 */
async function importInPayload(
  root: string,
  environment: Environment,
  databaseUrl: string,
  tenantSlug: string,
  manifest: string,
  commit: string,
  fileDates: Record<string, string>,
  dryRun: boolean
): Promise<DocsSyncReport> {
  const { stdout } = await runCmsScript(
    root,
    'docs-sync.ts',
    environment,
    {
      DOCS_DATABASE_URL: databaseUrl,
      DOCS_TENANT_SLUG: tenantSlug,
      DOCS_ROOT: root,
      DOCS_MANIFEST: manifest,
      DOCS_COMMIT: commit,
      DOCS_FILE_DATES: JSON.stringify(fileDates),
      DOCS_DRY_RUN: String(dryRun)
    },
    { reports: 'DOCS_REPORT' }
  );

  return parseDocsReport(stdout);
}

interface PlanData {
  environment: Environment;
  databaseUrl: string;
  tenant: string;
  manifest: string;
  commit: string;
  fileDates: Record<string, string>;
  report: DocsSyncReport;
}

/**
 * Imports the repository's markdown docs into a tenant's workspace.
 *
 * The manifest names which files go where. A doc is created, updated, left as
 * it is or deleted, so the tenant matches the manifest; only docs an import
 * wrote are ever deleted. A hand-written doc at an imported path stops the
 * run. Every imported doc is members-only.
 */
export default defineCommand<
  {
    environment: ReturnType<typeof environmentInput<typeof ENVIRONMENTS>>;
    previewApp: ReturnType<typeof previewAppInput>;
    tenant: ReturnType<typeof input.string>;
    manifest: ReturnType<typeof input.string>;
  },
  PlanData
>({
  summary: "Import the repo's markdown docs into a tenant",
  description:
    'The plan is produced by importing the docs and rolling it back, so it is what the write actually did rather than a guess. A doc is created, updated, left as it is or deleted, so the tenant matches the manifest; only docs an earlier import wrote are deleted. A hand-written doc at an imported path stops the run, and nothing is written. --dry-run shows all of it.',
  danger: 'mutate',
  needs: ['fly', 'infisical'],
  inputs: {
    environment: environmentInput(ENVIRONMENTS),
    previewApp: previewAppInput(),
    tenant: input.string({
      prompt: 'Which tenant slug?',
      short: 't',
      description: 'The workspace that holds the docs'
    }),
    manifest: input.string({
      prompt: 'Which manifest file?',
      short: 'm',
      default: 'docs.manifest.json',
      description: 'The manifest file, relative to the repo root'
    })
  },

  async plan(ctx, { environment, previewApp, tenant, manifest }) {
    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);
    const { stdout } = await run('git', ['rev-parse', 'HEAD'], {
      cwd: ctx.root
    });
    const commit = stdout.trim();

    // source.commit must describe the text that is imported
    const docFiles = manifestFiles(await readManifest(ctx.root, manifest));
    const files = [manifest, ...docFiles];
    const status = await run('git', ['status', '--porcelain', '--', ...files], {
      cwd: ctx.root
    });
    const dirty = status.stdout
      .split('\n')
      .filter((line) => line.trim() !== '');
    if (dirty.length && environment !== 'development') {
      throw new CliError(
        [
          `${dirty.length} docs file(s) have uncommitted changes:`,
          ...dirty.map((line) => `  ${line.slice(3)}`),
          '',
          `Commit them first: source.commit must describe the text that is imported into ${environment}.`
        ].join('\n')
      );
    }

    // A shallow clone would date every file by the shallow boundary
    const shallow = await run('git', ['rev-parse', '--is-shallow-repository'], {
      cwd: ctx.root
    });
    if (shallow.stdout.trim() === 'true') {
      throw new CliError(
        [
          'The checkout is shallow, so every file would be dated by the shallow boundary.',
          'Run `git fetch --unshallow` first.'
        ].join('\n')
      );
    }

    // The date each doc was last committed, for its published date
    const fileDates = fileDatesFrom(
      await Promise.all(
        docFiles.map(async (file): Promise<[string, string]> => {
          const { stdout } = await run(
            'git',
            ['log', '-1', '--format=%cI', '--', file],
            { cwd: ctx.root }
          );
          return [file, stdout];
        })
      )
    );

    const report = await ctx.ui.task(
      `Importing into '${tenant}' and rolling back, to see what it does`,
      () =>
        withDatabase(databaseUrl, (url) =>
          importInPayload(
            ctx.root,
            environment,
            url,
            tenant,
            manifest,
            commit,
            fileDates,
            true
          )
        ),
      (r) => `${r.outcomes.length} doc(s) considered`
    );

    const conflicts = report.outcomes.filter(
      ({ action }) => action === 'conflict'
    );
    if (conflicts.length) {
      throw new CliError(
        [
          `${conflicts.length} hand-written doc(s) are in the way of the import:`,
          ...conflicts.map(({ path }) => `  ${path}`),
          '',
          'Nothing was written. Move or delete them in the admin and run again.'
        ].join('\n')
      );
    }

    return {
      // The runtime prints a step's detail on its own indented line
      steps: planStepDetails(report).map(({ label, detail }) =>
        detail ? { label, detail: detail.join('\n    ') } : label
      ),
      notes: [
        ...(dirty.length
          ? [
              `Uncommitted changes in ${dirty.length} file(s); the docs are imported as they are on disk, source.commit says ${commit.slice(0, 7)}`
            ]
          : []),
        ...planNotes(report)
      ],
      target: { environment, name: tenant },
      danger: syncDanger(report),
      nothing: nothingToApply(report)
        ? nothingSummary(tenant, report)
        : undefined,
      data: {
        environment,
        databaseUrl,
        tenant,
        manifest,
        commit,
        fileDates,
        report
      }
    };
  },

  async apply(ctx, data) {
    const { environment, databaseUrl, tenant, manifest, commit, fileDates } =
      data;

    const report = await ctx.ui.task(
      `Importing into '${tenant}'`,
      () =>
        withDatabase(databaseUrl, (url) =>
          importInPayload(
            ctx.root,
            environment,
            url,
            tenant,
            manifest,
            commit,
            fileDates,
            false
          )
        ),
      (r) => `${r.outcomes.length} doc(s)`
    );

    if (report.dryRun) {
      throw new CliError('The import rolled back. Nothing was written.');
    }

    const { summary, details } = resultSummary(report);

    return {
      summary,
      details,
      next: [
        'The /docs pages come with part 3 (COD-1120); until then, check the Docs collection in the admin'
      ],
      json: report
    };
  }
});
