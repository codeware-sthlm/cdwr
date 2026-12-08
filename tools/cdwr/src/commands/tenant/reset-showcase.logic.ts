/**
 * Turning the cms script's report into something a person reads.
 *
 * The report shape is restated here rather than imported from
 * `@codeware/app-cms/feature/seed`: importing it would pull Payload into the
 * CLI, which is the very thing running the work in a subprocess avoids.
 */
export { SHOWCASE_SLUGS } from '@codeware/shared/util/pure';

type Entry = { collection: string; identifier: string };

/** What the script reports: the fields of the seed lib's result this command shows */
export type ResetReport =
  | {
      slug: string;
      status: 'reset';
      dryRun: boolean;
      /** What a visitor left, which the reset removes */
      visitorRemoved: Array<Entry>;
      /** What the definition had created, removed to be created again */
      removed: Array<Entry>;
      outcomes: Array<{
        collection: string;
        action: 'created' | 'existed' | 'updated';
      }>;
      unresolved: Array<{ blockType: string; field: string; lookup: string }>;
    }
  | { slug: string; status: 'failed'; error: string }
  | { slug: string; status: 'not-provisioned' }
  | { slug: string; status: 'not-a-showcase' }
  | { slug: string; status: 'busy' };

/** Reads the report the script printed, or says the run produced none. */
export function parseResetReport(stdout: string): ResetReport {
  const line = stdout.match(/^RESET_REPORT=(.+)$/m)?.[1];

  if (!line) {
    throw new Error('The reset script reported no result');
  }

  const report = JSON.parse(line) as ResetReport;

  if (!report?.slug || !report.status) {
    throw new Error('The reset script reported something unreadable');
  }

  return report;
}

/** How many entries each collection has, in the order first seen. */
export function countBy<T>(
  items: ReadonlyArray<T>,
  key: (item: T) => string
): Array<{ collection: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  }
  return [...counts.entries()].map(([collection, count]) => ({
    collection,
    count
  }));
}

/**
 * One line per collection: what a visitor left that goes, and what the
 * definition puts back.
 */
export function planSteps(
  report: Extract<ResetReport, { status: 'reset' }>
): Array<string> {
  const left = new Map(
    countBy(report.visitorRemoved, (entry) => entry.collection).map(
      ({ collection, count }) => [collection, count]
    )
  );
  const created = new Map(
    countBy(
      report.outcomes.filter(({ action }) => action === 'created'),
      (outcome) => outcome.collection
    ).map(({ collection, count }) => [collection, count])
  );

  const collections = [...new Set([...left.keys(), ...created.keys()])];
  const steps = collections.map((collection) => {
    const parts: Array<string> = [];
    const removing = left.get(collection);
    const creating = created.get(collection);
    if (removing) parts.push(`${removing} a visitor left to remove`);
    if (creating) parts.push(`${creating} to recreate`);
    return `${collection}: ${parts.join(', ')}`;
  });

  return steps.length ? steps : ['Nothing a visitor left, nothing to recreate'];
}

/** What still has to be said after the plan. */
export function planNotes(
  report: Extract<ResetReport, { status: 'reset' }>
): Array<string> {
  const notes: Array<string> = [];

  if (report.unresolved.length) {
    notes.push(
      `${report.unresolved.length} reference(s) lead nowhere, so the reset would fail:`
    );
    for (const { blockType, field, lookup } of report.unresolved) {
      notes.push(`  ${blockType}.${field} → '${lookup}'`);
    }
  }

  notes.push(
    `The reset removes everything a visitor left, whoever made it, and recreates the definition's own documents (${report.removed.length} removed first, their ids change).`,
    'The plan above was produced by resetting and rolling it back, so nothing was written.'
  );

  return notes;
}

/** A one-line summary and the per-collection detail of a finished reset. */
export function resultSummary(
  report: Extract<ResetReport, { status: 'reset' }>
): { summary: string; details: Array<string> } {
  return {
    summary: report.dryRun
      ? `Nothing was written to '${report.slug}'`
      : `Reset '${report.slug}': ${report.visitorRemoved.length} removed that a visitor left`,
    details: planSteps(report)
  };
}
