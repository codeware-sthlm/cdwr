/**
 * Turning the cms script's report into something a person reads.
 *
 * The report type comes from the pure `@codeware/shared/util/docs`: it carries
 * no Payload, which running the work in a subprocess keeps out of the CLI.
 */
import type {
  DocOutcome,
  DocsManifest,
  DocsSyncReport
} from '@codeware/shared/util/docs';

/** A plan step: the line, and what it covers. */
export type PlanStep = { label: string; detail?: Array<string> };

/** Every markdown file the manifest names: section indexes, intros and docs, each once. */
export function manifestFiles(manifest: DocsManifest): Array<string> {
  return [
    ...new Set(
      manifest.sections.flatMap((section) => [
        ...(section.index ? [section.index] : []),
        ...(section.intro ? [section.intro] : []),
        ...section.docs.map((doc) => doc.file)
      ])
    )
  ];
}

/** The commit date `git log -1 --format=%cI` printed, or null for a file with no commit. */
export function parseFileDate(stdout: string): string | null {
  return stdout.trim() || null;
}

/** Repo path to last commit date, from each file's git output; a file without a date has no entry. */
export function fileDatesFrom(
  results: Array<[file: string, stdout: string]>
): Record<string, string> {
  return Object.fromEntries(
    results.flatMap(([file, stdout]) => {
      const date = parseFileDate(stdout);
      return date ? [[file, date]] : [];
    })
  );
}

/** Reads the report the script printed, or says the run produced none. */
export function parseDocsReport(stdout: string): DocsSyncReport {
  const line = stdout.match(/^DOCS_REPORT=(.+)$/m)?.[1];

  if (!line) {
    throw new Error('The docs script reported no result');
  }

  const report = JSON.parse(line) as DocsSyncReport;

  if (!report?.tenant || !Array.isArray(report.outcomes)) {
    throw new Error('The docs script reported something unreadable');
  }

  return report;
}

export type OutcomeCounts = Record<DocOutcome['action'], number>;

/** How many docs of each action the run reported. */
export function countOutcomes(report: DocsSyncReport): OutcomeCounts {
  const counts: OutcomeCounts = {
    created: 0,
    updated: 0,
    unchanged: 0,
    deleted: 0,
    conflict: 0
  };
  for (const { action } of report.outcomes) counts[action] += 1;
  return counts;
}

const pathsOf = (report: DocsSyncReport, action: DocOutcome['action']) =>
  report.outcomes.filter((o) => o.action === action);

/** One line per kind of change, each with the paths it covers. */
export function planSteps(report: DocsSyncReport): Array<string> {
  return planStepDetails(report).map(({ label }) => label);
}

/** The steps with their detail: the paths, and for an update what changes. */
export function planStepDetails(report: DocsSyncReport): Array<PlanStep> {
  const counts = countOutcomes(report);
  const steps: Array<PlanStep> = [];

  if (counts.created) {
    steps.push({
      label: `Create ${counts.created} doc(s)`,
      detail: pathsOf(report, 'created').map((o) => o.path)
    });
  }
  if (counts.updated) {
    steps.push({
      label: `Update ${counts.updated} doc(s)`,
      detail: pathsOf(report, 'updated').flatMap((o) => [
        o.path,
        ...(o.changes ?? []).map((change) => `  ${change}`)
      ])
    });
  }
  if (counts.deleted) {
    steps.push({
      label: `Delete ${counts.deleted} doc(s)`,
      detail: pathsOf(report, 'deleted').map((o) => o.path)
    });
  }
  if (counts.unchanged) {
    steps.push({ label: `Leave ${counts.unchanged} doc(s) as they are` });
  }

  const uploads = report.media.filter((m) => m.action === 'would-upload');
  if (uploads.length) {
    steps.push({
      label: `Upload ${uploads.length} image(s)`,
      detail: uploads.map((m) => m.filename)
    });
  }

  return steps;
}

/** One line per warning and per conflict. */
export function planNotes(report: DocsSyncReport): Array<string> {
  return [
    ...report.warnings.map(({ file, message }) => `${file}: ${message}`),
    ...pathsOf(report, 'conflict').map(
      ({ path }) =>
        `${path}: a hand-written doc is in the way; move or delete it in the admin`
    )
  ];
}

/** True when the plan found nothing worth importing. */
export function nothingToApply(report: DocsSyncReport): boolean {
  const counts = countOutcomes(report);
  return (
    counts.created === 0 &&
    counts.updated === 0 &&
    counts.deleted === 0 &&
    counts.conflict === 0 &&
    report.media.every(({ action }) => action !== 'would-upload')
  );
}

export const nothingSummary = (
  tenant: string,
  report: DocsSyncReport
): string =>
  `'${tenant}' already has the ${countOutcomes(report).unchanged} doc(s) the manifest names, as the repo has them`;

export function resultSummary(report: DocsSyncReport): {
  summary: string;
  details: Array<string>;
} {
  const { created, updated, deleted, unchanged } = countOutcomes(report);

  return {
    summary: report.dryRun
      ? `Nothing was written to '${report.tenant}'`
      : `Imported docs into '${report.tenant}': ${created} created, ${updated} updated, ${deleted} deleted, ${unchanged} unchanged`,
    details: planSteps(report)
  };
}

/** Deleting a doc is not undone by the next import, so it confirms as destructive. */
export const syncDanger = (
  report: DocsSyncReport
): 'destructive' | undefined =>
  countOutcomes(report).deleted > 0 ? 'destructive' : undefined;
