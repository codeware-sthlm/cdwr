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

type StepKey = Pick<
  KeyboardEvent,
  'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'
>;

/**
 * The direction a key steps in: J or → for the next row, K or ← for the
 * previous one, as in a mail inbox. Any modifier leaves the key alone, so
 * browser and system shortcuts keep working.
 */
export function stepKeyDirection(event: StepKey): StepDirection | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return null;
  }
  // Caps Lock turns `j` into `J` without Shift
  switch (event.key.length === 1 ? event.key.toLowerCase() : event.key) {
    case 'j':
    case 'ArrowRight':
      return 'next';
    case 'k':
    case 'ArrowLeft':
      return 'previous';
    default:
      return null;
  }
}
