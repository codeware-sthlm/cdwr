export type StepDirection = 'previous' | 'next';

/**
 * The row before or after the open one, or `null` at either end of the list
 * and when the open row isn't in it. The sheet never turns the page, so the
 * list is the page's rows as they were when the sheet opened.
 */
export function stepSubmission<T extends { id: number }>(
  rows: ReadonlyArray<T>,
  openId: number | null,
  direction: StepDirection
): T | null {
  const index = rows.findIndex((row) => row.id === openId);
  if (index === -1) {
    return null;
  }
  return rows[direction === 'next' ? index + 1 : index - 1] ?? null;
}
