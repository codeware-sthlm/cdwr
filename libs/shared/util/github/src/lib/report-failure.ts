import * as core from '@actions/core';

/** A line flyctl writes for the error that ends a command */
const ERROR_LINE = /^\s*Error\b/;

/** Lines kept from the end when the message has no `Error` line */
const TAIL_LINES = 5;

/** GitHub cuts an annotation short, so it never carries more than this */
export const ANNOTATION_MAX_LENGTH = 1000;

const nonBlankLines = (message: string): string[] =>
  message.split(/\r?\n/).filter((line) => line.trim());

/**
 * The part of a failure message that is worth an annotation: its first line,
 * then everything from the last line starting with `Error` (or the last 5
 * lines when there is none), as `transientCause` in `@cdwr/fly-node` reads a
 * flyctl error.
 *
 * Longer than `ANNOTATION_MAX_LENGTH`, it is cut so the `Error` line stays:
 * from the end when there is one, else from the front.
 */
export const failureTail = (message: string): string => {
  const lines = nonBlankLines(message);
  const last = lines.map((line) => ERROR_LINE.test(line)).lastIndexOf(true);
  const start = last >= 0 ? last : Math.max(0, lines.length - TAIL_LINES);
  const kept = start > 1 ? [lines[0], '…', ...lines.slice(start)] : lines;
  const text = kept.join('\n');

  if (text.length <= ANNOTATION_MAX_LENGTH) {
    return text;
  }
  return last >= 0
    ? `${text.slice(0, ANNOTATION_MAX_LENGTH - 1)}…`
    : `…${text.slice(-(ANNOTATION_MAX_LENGTH - 1))}`;
};

/**
 * Reports a failure so its cause survives: a long message goes in full to the
 * plain log, where GitHub cuts nothing, and the annotation gets only what
 * `failureTail` keeps.
 *
 * @param annotate `core.setFailed` (the default) to fail the step, or
 * `core.error` to annotate without failing it
 */
export const reportFailure = (
  message: string,
  options: { annotate?: (message: string) => void } = {}
): void => {
  const { annotate = core.setFailed } = options;
  const tail = failureTail(message);
  if (tail !== nonBlankLines(message).join('\n')) {
    core.info(message);
  }
  annotate(tail);
};
