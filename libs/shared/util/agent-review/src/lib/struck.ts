/**
 * Whether a checklist item's text, what follows its box, is struck through and so dropped: it
 * starts with `~~…~~`, or with a code span that does. Linear may write a dropped `~~cmd~~` back
 * as `` `~~cmd~~` `` once it re-saves the comment. Only the start counts, and the strike must
 * close, so a command that merely begins with tildes is not dropped.
 *
 * The same rule as `struck` in `tools/cdwr/agent-queue/guard.jq`; a spec runs both.
 */
export const isStruck = (text: string): boolean => STRUCK.test(text.trim());

/** Kept as a source string too, so the spec can check jq holds the same pattern */
export const STRUCK_PATTERN = '^(~~.+?~~|`~~[^`]+?~~`)';
const STRUCK = new RegExp(STRUCK_PATTERN);
