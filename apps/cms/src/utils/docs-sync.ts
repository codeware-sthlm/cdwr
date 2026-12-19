import './exit-guard';

import { importDocs } from '@codeware/app-cms/feature/docs-import';

import { report as writeReport } from './report';
import { getScriptPayload, runScript } from './script-payload';

/** Reads `DOCS_FILE_DATES`; anything but an object of valid date strings exits. */
function parseFileDates(raw: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const entries =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.entries(parsed)
      : null;

  if (
    !entries ||
    !entries.every(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && !Number.isNaN(Date.parse(entry[1]))
    )
  ) {
    console.error(
      'Error: DOCS_FILE_DATES must be a JSON object of path to ISO date'
    );
    process.exit(1);
  }

  return Object.fromEntries(entries);
}

/**
 * Import the repository's markdown docs into a tenant, using the local-api.
 *
 * The manifest names what to import and where each file lands; the tenant is
 * named here, and it has to exist already: this fills a workspace, it does not
 * create one.
 *
 * Runs as a script rather than from the admin panel for the same reason
 * `apply-site` does. This writes docs and their images on the operator's
 * authority, and the host stays read-only rather than holding that.
 *
 * Driven by env vars so the caller controls the target:
 * - `DOCS_DATABASE_URL` - target database (required; the caller reaches it
 *   through a pooler or a Fly proxy rather than the way a deployment does)
 * - `DOCS_TENANT_SLUG` - the workspace that holds the docs (required)
 * - `DOCS_ROOT` - absolute path to the repository root (required)
 * - `DOCS_MANIFEST` - the manifest file, relative to the root; defaults to
 *   `docs.manifest.json`
 * - `DOCS_COMMIT` - the commit the docs are read at (required)
 * - `DOCS_FILE_DATES` - JSON object of repo path to the ISO 8601 date of the
 *   file's last commit (required; `{}` is valid, and a file without an entry
 *   has no date)
 * - `DOCS_DRY_RUN` - anything but `false` rolls the transaction back
 *
 * The report is written to stdout as `DOCS_REPORT=` for the caller.
 */
async function docsSync() {
  const databaseUrl = process.env['DOCS_DATABASE_URL'];
  const tenantSlug = process.env['DOCS_TENANT_SLUG'];
  const root = process.env['DOCS_ROOT'];
  const commit = process.env['DOCS_COMMIT'];
  const manifestFile = process.env['DOCS_MANIFEST'] || 'docs.manifest.json';
  const rawFileDates = process.env['DOCS_FILE_DATES'];

  // Only an explicit `false` commits. A missing or misspelled value rolls back,
  // which is the direction a mistake should fall
  const dryRun = process.env['DOCS_DRY_RUN'] !== 'false';

  for (const [name, value] of [
    ['DOCS_DATABASE_URL', databaseUrl],
    ['DOCS_TENANT_SLUG', tenantSlug],
    ['DOCS_ROOT', root],
    ['DOCS_COMMIT', commit],
    ['DOCS_FILE_DATES', rawFileDates]
  ] as const) {
    if (!value) {
      console.error(`Error: ${name} is required`);
      process.exit(1);
    }
  }

  const fileDates = parseFileDates(rawFileDates as string);

  const payload = await getScriptPayload(databaseUrl as string);

  const report = await importDocs(payload, {
    tenantSlug: tenantSlug as string,
    root: root as string,
    manifestFile,
    commit: commit as string,
    fileDates,
    dryRun
  });

  console.log(
    `[DOCS] ${report.outcomes.length} doc(s), ${
      report.dryRun ? 'rolled back' : 'committed'
    }`
  );
  writeReport('DOCS_REPORT', JSON.stringify(report));

  process.exit(0);
}

runScript('docs-sync', docsSync);
