/**
 * Turning the cms script's report into something a person reads.
 *
 * The report shape is restated here rather than imported from
 * `@codeware/app-cms/feature/seed`: importing it would pull Payload into the
 * CLI, which is the very thing running the work in a subprocess avoids.
 */

/** The SEO fields a report speaks of; the image by filename. */
export type SeoMeta = { title?: string; description?: string; image?: string };

export type AppliedOutcome = {
  collection: string;
  identifier: string;
  /**
   * `updated`: rewritten in place — the landing page a fresh apply keeps, or a
   * page or post that follows the definition or that `--update` names
   */
  action: 'created' | 'existed' | 'updated';
  /** Why an existing page or post that differs is updated or left */
  drift?: Drift;
  /** What the definition states for the document's SEO, when it is news */
  meta?: { stated: SeoMeta; current?: SeoMeta };
  /** Where an existing page or post holds other content than the definition */
  content?: { changes: Array<ContentChange> };
};

/** The engine's `Drift`, restated. */
export type Drift = 'follows' | 'edited' | 'unrecorded' | 'forced';

/**
 * What becomes of an existing page or post that differs from the definition,
 * in the words the plan and `diff-site` print.
 *
 * Exhaustive by type, like `extraMeaning`.
 */
export function driftMeaning(drift: Drift): string {
  switch (drift) {
    case 'follows':
      return 'will follow the definition';
    case 'edited':
      return 'edited in the admin, left as it is';
    case 'unrecorded':
      return 'no record, `--update` overwrites it';
    case 'forced':
      return 'named by `--update`, overwritten';
  }
}

/** One line per existing page or post that differs, saying what an apply does with it. */
export function driftLines(
  outcomes: Array<AppliedOutcome>
): Array<{ collection: string; identifier: string; text: string }> {
  return outcomes.flatMap(({ collection, identifier, drift }) =>
    drift ? [{ collection, identifier, text: driftMeaning(drift) }] : []
  );
}

/** One field or layout block that differs — the engine's `ContentChange`, restated. */
export type ContentChange = {
  field: string;
  /** The block's position in the layout, from 0 */
  index?: number;
  blockType?: string;
  change: 'changed' | 'added' | 'removed';
  /** The first text the definition states that the tenant lacks */
  excerpt?: string;
};

const describeMeta = (meta: SeoMeta): string =>
  (['title', 'description', 'image'] as const)
    .flatMap((key) => (meta[key] ? [`${key} '${meta[key]}'`] : []))
    .join(', ');

/**
 * One line per page or post whose SEO meta an apply would write, or that
 * differs from what the definition states — as `diff-site` and the plan say it.
 */
export function metaLines(
  outcomes: Array<AppliedOutcome>
): Array<{ collection: string; identifier: string; text: string }> {
  return outcomes.flatMap(({ collection, identifier, action, meta }) => {
    if (!meta) return [];
    const held = describeMeta(meta.current ?? {}) || 'none';
    const text =
      action === 'created'
        ? `will write ${describeMeta(meta.stated)}`
        : action === 'updated'
          ? `will write ${describeMeta(meta.stated)} over ${held}`
          : `definition says ${describeMeta(meta.stated)}; tenant has ${held}`;
    return [{ collection, identifier, text }];
  });
}

const describeChange = ({
  field,
  index,
  blockType,
  change,
  excerpt
}: ContentChange): string => {
  // Numbered from 1, as an editor counts the blocks on the page
  const where =
    index === undefined
      ? field
      : `block ${index + 1}${blockType ? ` (${blockType})` : ''}`;
  const what =
    change === 'added'
      ? 'only in the definition'
      : change === 'removed'
        ? 'only in the tenant'
        : 'differs';
  return `${where} ${what}${excerpt ? `: "${excerpt}"` : ''}`;
};

/**
 * One line per change in a page or post that exists with other content than
 * the definition states — as `diff-site` says it. Whether an apply updates
 * such a document is `driftLines`' to say.
 */
export function contentLines(
  outcomes: Array<AppliedOutcome>
): Array<{ collection: string; identifier: string; text: string }> {
  return outcomes.flatMap(({ collection, identifier, content }) =>
    (content?.changes ?? []).map((change) => ({
      collection,
      identifier,
      text: describeChange(change)
    }))
  );
}

export type UnresolvedReference = {
  blockType: string;
  field: string;
  lookup: string;
};

/** Who put an extra document there — the engine's `ExtraOwner`, restated. */
export type ExtraOwner = 'this-definition' | 'another-definition' | 'nobody';

/** A document the tenant holds that the definition does not name. */
export type ExtraDocument = {
  collection: string;
  identifier: string;
  id: number;
  /** The definition that created it, or `null` when none did */
  managedBy: string | null;
  owner: ExtraOwner;
};

/**
 * What an extra document means, in the words `diff-site` prints.
 *
 * Exhaustive by type, so an owner added to the engine's union and restated
 * here cannot fall through to a blank column.
 */
export function extraMeaning(extra: ExtraDocument): string {
  switch (extra.owner) {
    case 'this-definition':
      return 'created by this definition, since dropped from it';
    case 'another-definition':
      return `created by the definition '${extra.managedBy}'`;
    case 'nobody':
      return 'no apply recorded — written in the admin, or older than the record';
  }
}

/** The collections a fresh apply reuses rather than recreates — the engine's `FRESH_POLICY`, restated. */
const REUSED: ReadonlyArray<string> = ['tags', 'media'];

/** A document a fresh apply removed first — the engine's `RemovedDocument`, restated. */
export type RemovedDocument = {
  collection: string;
  identifier: string;
  id: number;
};

/** What an apply did for one document of a translation — the engine's `TranslationOutcome`, restated. */
export type TranslationOutcome = {
  locale: string;
  collection: string;
  identifier: string;
  action: 'written' | 'kept' | 'skipped';
  /** Why a whole locale was skipped */
  reason?: string;
};

export type ApplyReport = {
  tenant: { slug: string; id: number };
  dryRun: boolean;
  outcomes: Array<AppliedOutcome>;
  unresolved: Array<UnresolvedReference>;
  extra: Array<ExtraDocument>;
  /** Whether the definition's own documents were removed before applying */
  fresh: boolean;
  /** What a fresh apply removed first; empty otherwise */
  removed: Array<RemovedDocument>;
  /** Named by the definition but not created by it, so a fresh apply left it */
  kept: Array<AppliedOutcome>;
  /** What the run did for the definition's translations */
  translations: Array<TranslationOutcome>;
  /** What the run did to the showcase flag, which follows the registry */
  showcase: {
    change: 'set' | 'cleared' | 'unchanged';
    warnings: Array<string>;
  };
};

/** Reads the report the script printed, or says the run produced none. */
export function parseApplyReport(stdout: string): ApplyReport {
  const line = stdout.match(/^APPLY_REPORT=(.+)$/m)?.[1];

  if (!line) {
    throw new Error('The apply script reported no result');
  }

  const report = JSON.parse(line) as ApplyReport;

  if (!report?.tenant?.slug || !Array.isArray(report.outcomes)) {
    throw new Error('The apply script reported something unreadable');
  }

  // A report from before translations existed has none
  report.translations ??= [];

  return report;
}

/** One line per translated document, and one per locale the tenant skipped. */
export function translationLines(
  translations: Array<TranslationOutcome>
): Array<string> {
  return translations.map(
    ({ locale, collection, identifier, action, reason }) =>
      action === 'skipped'
        ? `translation ${locale} skipped${reason ? `: ${reason}` : ''}`
        : `translation ${locale}  ${collection}  ${identifier}  ${action}`
  );
}

/** How many of each collection would be created, and how many already exist. */
export function countByCollection(outcomes: Array<AppliedOutcome>): Array<{
  collection: string;
  created: number;
  existed: number;
  updated: number;
}> {
  const counts = new Map<
    string,
    { created: number; existed: number; updated: number }
  >();

  for (const { collection, action } of outcomes) {
    const entry = counts.get(collection) ?? {
      created: 0,
      existed: 0,
      updated: 0
    };
    entry[action] += 1;
    counts.set(collection, entry);
  }

  return [...counts.entries()].map(([collection, entry]) => ({
    collection,
    ...entry
  }));
}

/** One line per collection, saying what the apply would do to it. */
export function planSteps(report: ApplyReport): Array<string> {
  const removedBy = new Map<string, number>();
  for (const { collection } of report.removed) {
    removedBy.set(collection, (removedBy.get(collection) ?? 0) + 1);
  }

  const counted = countByCollection(report.outcomes);
  // A collection the fresh apply only emptied still has to show up
  for (const collection of removedBy.keys()) {
    if (!counted.some((entry) => entry.collection === collection)) {
      counted.push({ collection, created: 0, existed: 0, updated: 0 });
    }
  }

  const steps = counted.map(({ collection, created, existed, updated }) => {
    const parts: Array<string> = [];
    const removed = removedBy.get(collection);
    if (removed) parts.push(`${removed} to remove`);
    if (created) parts.push(`${created} to create`);
    if (updated) parts.push(`${updated} to update`);
    if (existed) parts.push(`${existed} already there`);
    return `${collection}: ${parts.join(', ')}`;
  });

  steps.push(...translationLines(report.translations));

  return steps.length ? steps : ['Nothing to apply'];
}

/**
 * What still has to be said after the plan.
 *
 * An unresolved reference is the failure this whole path exists to prevent — a
 * page published without its image, reported only in a log nobody reads. It
 * refuses the apply rather than warning about it.
 */
export function planNotes(report: ApplyReport): Array<string> {
  const notes: Array<string> = [];

  if (report.unresolved.length) {
    notes.push(
      `${report.unresolved.length} reference(s) lead nowhere, so nothing will be written:`
    );
    for (const { blockType, field, lookup } of report.unresolved) {
      notes.push(`  ${blockType}.${field} → '${lookup}'`);
    }
  }

  for (const { collection, identifier, text } of metaLines(
    // What this apply writes; drift on a document it leaves alone is
    // `diff-site`'s to report
    report.outcomes.filter(({ action }) => action !== 'existed')
  )) {
    notes.push(`SEO meta, ${collection}/${identifier}: ${text}`);
  }

  // A fresh apply names what it could not replace under what it keeps instead
  const differing = driftLines(report.outcomes);
  if (differing.length && !report.fresh) {
    notes.push(
      `${differing.length} existing document(s) differ from the definition:`
    );
    for (const { collection, identifier, text } of differing) {
      notes.push(`  ${collection}/${identifier}: ${text}`);
    }
    notes.push('  `diff-site` says how they differ.');
  }

  const { showcase } = report;
  notes.push(`Showcase flag: ${showcase.change}`);
  for (const warning of showcase.warnings) {
    notes.push(`Warning: ${warning}`);
  }

  // A fresh apply removes only what this definition created, so anything
  // still found was not its to remove — an editor's, or from before
  // `managedBy` existed. Name each one: it is why the tenant will not match
  const { kept } = report;
  if (kept.length) {
    notes.push(
      `${kept.length} document(s) the definition names were not created by it, so they are left as they are:`
    );
    for (const { collection, identifier } of kept) {
      notes.push(`  ${collection}: ${identifier}`);
    }
    notes.push(
      '  Delete them once, or reseed, and the next fresh apply replaces them.'
    );
  }

  // Recreating is not editing in place: say what a live site loses meanwhile
  const collectionsOf = (removed: Array<RemovedDocument>) => [
    ...new Set(removed.map(({ collection }) => collection))
  ];
  const recreated = collectionsOf(
    report.removed.filter(({ collection }) => !REUSED.includes(collection))
  );
  if (recreated.length) {
    notes.push(
      `A fresh apply recreates ${recreated.join(', ')}: their ids change, admin edits to them are replaced, and a custom component renders nothing until it is rebuilt.`
    );
  }
  // A reused collection only loses what the definition dropped, for good
  const dropped = collectionsOf(
    report.removed.filter(({ collection }) => REUSED.includes(collection))
  );
  if (dropped.length) {
    notes.push(
      `What the definition dropped from ${dropped.join(', ')} is deleted, not recreated.`
    );
  }

  notes.push(
    'The plan above was produced by applying the definition and rolling it back, so Payload has already validated every field.'
  );

  return notes;
}

/**
 * A fresh apply outside development replaces a live site's documents, and
 * `--update` overwrites what an editor may have written, so either confirms
 * as destructive.
 */
export const freshDanger = (
  environment: string,
  fresh: boolean,
  update: ReadonlyArray<string> = []
): 'destructive' | undefined =>
  (fresh || update.length > 0) && environment !== 'development'
    ? 'destructive'
    : undefined;

/** True when the plan found nothing worth applying. */
export function nothingToApply(report: ApplyReport): boolean {
  return (
    report.removed.length === 0 &&
    report.showcase.change === 'unchanged' &&
    report.outcomes.every(({ action }) => action === 'existed')
  );
}

/**
 * What to say when there is nothing to apply. Content that differs is no
 * reason to apply when every such document is left as it is, but the plan
 * notes that would say so are never shown, so it is said here.
 */
export function nothingSummary(tenant: string, report: ApplyReport): string {
  // Nothing to apply means each of them is left: edited, or with no record
  const differing = report.outcomes.filter(
    ({ content, drift }) => content || drift
  ).length;
  return differing
    ? `'${tenant}' already has everything the definition names, but ${differing} document(s) differ from it and are left as they are; \`diff-site\` says how, and \`--update\` overwrites one with no record`
    : `'${tenant}' already has everything the definition names`;
}

export function resultSummary(report: ApplyReport): {
  summary: string;
  details: Array<string>;
} {
  const created = report.outcomes.filter(
    ({ action }) => action === 'created'
  ).length;
  const updated = report.outcomes.filter(
    ({ action }) => action === 'updated'
  ).length;

  return {
    summary: report.dryRun
      ? `Nothing was written to '${report.tenant.slug}'`
      : `Applied to '${report.tenant.slug}': ${
          report.fresh ? `${report.removed.length} removed, ` : ''
        }${created} document(s) created${updated ? `, ${updated} updated` : ''}`,
    details: planSteps(report)
  };
}
