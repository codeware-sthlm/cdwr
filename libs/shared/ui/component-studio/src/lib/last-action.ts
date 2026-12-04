import type { ComponentDiagnostic } from '@codeware/shared/util/payload-utils';

import { type StudioCopy, defaultStudioCopy, formatSeconds } from './copy';
import type { RebuildOutcome } from './rebuild';

export type Tone = 'ok' | 'warn' | 'error' | 'muted';

/** What the host did to its form when asked to sync the inputs */
export type SyncOutcome =
  | {
      status: 'changed';
      added: readonly string[];
      removed: readonly string[];
      updated: readonly string[];
      /** Props of a type no input can supply */
      skipped: readonly string[];
    }
  | { status: 'unchanged'; skipped: readonly string[] };

/** What the studio is doing right now */
export type BusyTask = 'format' | 'check' | 'sync' | 'rebuild';

/** What the last action came to; the strip words it */
export type ActionResult =
  | { kind: 'busy'; task: BusyTask }
  | { kind: 'format'; changed: boolean }
  | {
      kind: 'format-error';
      message: string;
      line: number | null;
      column: number | null;
    }
  | {
      kind: 'check';
      errors: number;
      warnings: number;
      durationMs: number | null;
    }
  | {
      kind: 'check-failed';
      /** Which action asked for the check: sync runs one too */
      task: 'check' | 'sync';
      reason: 'forbidden' | 'unreachable';
    }
  | { kind: 'rebuild'; outcome: RebuildOutcome['status'] }
  | { kind: 'sync'; outcome: SyncOutcome }
  | { kind: 'sync-unresolved' }
  | { kind: 'sync-failed'; message: string }
  | { kind: 'import'; label: string; added: boolean };

/** An action's outcome in words, with the lines that fold out */
export type Described = {
  tone: Tone;
  text: string;
  details: string[];
};

const problemsText = (total: number, copy: StudioCopy) =>
  total === 1
    ? copy.checkProblemsOne
    : copy.checkProblemsMany({ count: total });

const errorsText = (count: number, copy: StudioCopy) =>
  count === 1 ? copy.errorsOne : copy.errorsMany({ count });

const warningsText = (count: number, copy: StudioCopy) =>
  count === 1 ? copy.warningsOne : copy.warningsMany({ count });

/** `a, b and 2 more` stays short enough for a line */
export const nameList = (
  names: readonly string[],
  max = 6,
  copy: StudioCopy = defaultStudioCopy
): string =>
  names.length <= max
    ? names.join(', ')
    : copy.nameListMore({
        names: names.slice(0, max).join(', '),
        count: names.length - max
      });

const syncText = (outcome: SyncOutcome, copy: StudioCopy): string => {
  if (outcome.status === 'unchanged') {
    return copy.syncUnchanged;
  }
  const parts = [
    outcome.added.length > 0
      ? copy.syncAddedCount({ count: outcome.added.length })
      : null,
    outcome.removed.length > 0
      ? copy.syncRemovedCount({ count: outcome.removed.length })
      : null,
    outcome.updated.length > 0
      ? copy.syncUpdatedCount({ count: outcome.updated.length })
      : null
  ].filter((part) => part !== null);
  return parts.length > 0
    ? copy.syncDoneWith({ parts: parts.join(', ') })
    : copy.syncDone;
};

const syncDetails = (outcome: SyncOutcome, copy: StudioCopy): string[] => {
  const lines: string[] = [];
  if (outcome.status === 'changed') {
    if (outcome.added.length > 0) {
      lines.push(
        copy.syncAdded({ names: nameList(outcome.added, undefined, copy) })
      );
    }
    if (outcome.removed.length > 0) {
      lines.push(
        copy.syncRemoved({ names: nameList(outcome.removed, undefined, copy) })
      );
    }
    if (outcome.updated.length > 0) {
      lines.push(
        copy.syncUpdated({ names: nameList(outcome.updated, undefined, copy) })
      );
    }
  }
  if (outcome.skipped.length > 0) {
    lines.push(
      copy.syncSkipped({ names: nameList(outcome.skipped, undefined, copy) })
    );
  }
  return lines;
};

const positioned = (
  message: string,
  line: number | null,
  column: number | null
) => (line === null ? message : `${message} (${line}:${column ?? 1})`);

/** One describer per kind; a new kind does not compile without one */
const describers = {
  busy: ({ task }, copy) => ({
    tone: 'muted',
    text: {
      format: copy.busyFormat,
      check: copy.busyCheck,
      sync: copy.busySync,
      rebuild: copy.busyRebuild
    }[task],
    details: []
  }),
  format: ({ changed }, copy) => ({
    tone: 'ok',
    text: changed ? copy.formatChanged : copy.formatUnchanged,
    details: []
  }),
  'format-error': ({ message, line, column }, copy) => ({
    tone: 'error',
    text: copy.formatFailed({ message: positioned(message, line, column) }),
    details: [copy.formatFailedDetail]
  }),
  check: ({ errors, warnings, durationMs }, copy) => {
    const total = errors + warnings;
    return {
      tone: errors > 0 ? 'error' : warnings > 0 ? 'warn' : 'ok',
      text: total === 0 ? copy.checkNoProblems : problemsText(total, copy),
      details: [
        ...(total > 0
          ? [
              copy.checkCounts({
                errors: errorsText(errors, copy),
                warnings: warningsText(warnings, copy)
              })
            ]
          : []),
        ...(durationMs === null
          ? []
          : [
              copy.checkDuration({
                duration: copy.duration({
                  seconds: formatSeconds(durationMs, copy.locale)
                })
              })
            ])
      ]
    };
  },
  'check-failed': ({ task, reason }, copy) =>
    reason === 'forbidden'
      ? {
          tone: 'error',
          text: task === 'sync' ? copy.syncForbidden : copy.checkForbidden,
          details: [copy.checkForbiddenDetail]
        }
      : {
          tone: 'error',
          text: task === 'sync' ? copy.syncUnreachable : copy.checkUnreachable,
          details: []
        },
  rebuild: ({ outcome }, copy) =>
    outcome === 'queued'
      ? { tone: 'ok', text: copy.rebuildQueued, details: [] }
      : {
          tone: 'error',
          text:
            outcome === 'forbidden'
              ? copy.rebuildForbidden
              : copy.rebuildFailed,
          details: []
        },
  sync: ({ outcome }, copy) => ({
    tone: outcome.status === 'changed' ? 'ok' : 'muted',
    text: syncText(outcome, copy),
    details: syncDetails(outcome, copy)
  }),
  'sync-unresolved': (_result, copy) => ({
    tone: 'error',
    text: copy.syncUnresolved,
    details: [copy.syncUnresolvedDetail]
  }),
  'sync-failed': ({ message }, copy) => ({
    tone: 'error',
    text: copy.syncFailed({ message }),
    details: []
  }),
  import: ({ label, added }, copy) => ({
    tone: added ? 'ok' : 'muted',
    text: added ? copy.importAdded({ label }) : copy.importAlready({ label }),
    details: []
  })
} as const satisfies {
  [K in ActionResult['kind']]: (
    result: Extract<ActionResult, { kind: K }>,
    copy: StudioCopy
  ) => Described;
};

export const describeAction = (
  result: ActionResult,
  copy: StudioCopy = defaultStudioCopy
): Described => {
  switch (result.kind) {
    case 'busy':
      return describers.busy(result, copy);
    case 'format':
      return describers.format(result, copy);
    case 'format-error':
      return describers['format-error'](result, copy);
    case 'check':
      return describers.check(result, copy);
    case 'check-failed':
      return describers['check-failed'](result, copy);
    case 'rebuild':
      return describers.rebuild(result, copy);
    case 'sync':
      return describers.sync(result, copy);
    case 'sync-unresolved':
      return describers['sync-unresolved'](result, copy);
    case 'sync-failed':
      return describers['sync-failed'](result, copy);
    case 'import':
      return describers.import(result, copy);
  }
};

/** Counts the findings of a check by severity. */
export const countFindings = (
  diagnostics: readonly ComponentDiagnostic[]
): { errors: number; warnings: number } => ({
  errors: diagnostics.filter(({ severity }) => severity === 'error').length,
  warnings: diagnostics.filter(({ severity }) => severity === 'warning').length
});
