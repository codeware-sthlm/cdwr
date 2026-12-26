/** Whether a failed deploy is worth a rerun as it is, or needs a change first */
export type DeployFailureClass = 'transient' | 'needs-fix';

/** The longest error line kept for a table cell or a notice */
export const DEPLOY_ERROR_LINE_MAX = 200;

/**
 * Errors from Fly's API or the network that a rerun of the same commit can
 * get past: a 5xx from the API, a broken HTTP/2 stream (`INTERNAL_ERROR`), a
 * dropped or refused connection, a timeout. A health probe that failed is not
 * one of them, even when the probe itself timed out: the app was deployed and
 * did not answer.
 */
const TRANSIENT = [
  /\bINTERNAL_ERROR\b/,
  /\bstream error\b/i,
  /\b(?:status(?: code)?|HTTP|answered|returned)\s*:?\s*5\d\d\b/i,
  /\b50[234] (?:Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i,
  /\bECONNRESET\b|\bECONNREFUSED\b|\bETIMEDOUT\b|\bEAI_AGAIN\b|\bENOTFOUND\b/,
  /\bsocket hang up\b/i,
  /\bnetwork (?:error|is unreachable)\b/i,
  /\b(?:timed out|timeout)\b/i
];

/** Failures that say the deploy itself went wrong, whatever else they mention */
const NEEDS_FIX = [/health probe failed/i, /^Skipped: host deployment failed/];

/**
 * Classify the error of a failed deploy. Anything not known to be transient
 * needs a fix: a build error, a missing secret, a failed health probe, a
 * tenant skipped because its host failed.
 */
export const deployFailureClass = (error: string): DeployFailureClass => {
  if (NEEDS_FIX.some((pattern) => pattern.test(error))) return 'needs-fix';
  return TRANSIENT.some((pattern) => pattern.test(error))
    ? 'transient'
    : 'needs-fix';
};

/**
 * One line of a deploy error for a table cell: the last line that starts
 * with `Error`, else the last non-blank line, cut at
 * `DEPLOY_ERROR_LINE_MAX` characters.
 */
export const deployErrorLine = (error: string): string => {
  const lines = error
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const errors = lines.filter((l) => /^Error\b/i.test(l));
  const line = errors.at(-1) ?? lines.at(-1) ?? '';
  return line.length > DEPLOY_ERROR_LINE_MAX
    ? `${line.slice(0, DEPLOY_ERROR_LINE_MAX - 1)}…`
    : line;
};
