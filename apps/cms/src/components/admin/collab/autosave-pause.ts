/** An autosave interval so long that no autosave fires in a session. */
export const PAUSED_AUTOSAVE_MS = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** A form state path that is inside a row, as `layout.0.title`. */
const inRow = (path: string) => path.split('.').some((s) => /^\d+$/.test(s));

/**
 * Makes Payload's autosave render again, so its debounce restarts with the
 * current interval and drops a timer armed with the old one. A no-op `UPDATE`
 * of an existing field does it: the reducer returns a new state object, and
 * without a `value` it marks nothing modified.
 */
export const nudgeAutosave = (
  fields: Record<string, unknown>,
  dispatch: (action: { type: 'UPDATE'; path: string }) => void
): void => {
  const path =
    'updatedAt' in fields
      ? 'updatedAt'
      : Object.keys(fields).find((key) => !inRow(key));
  if (path !== undefined) dispatch({ type: 'UPDATE', path });
};

/**
 * Raises the autosave interval of the document config, and returns a function
 * that puts the original back. `null` when the document has no autosave object.
 * `rerender` is called after each change, to restart an armed autosave timer.
 */
export const pauseAutosave = (
  docConfig: unknown,
  rerender?: () => void
): (() => void) | null => {
  if (!isRecord(docConfig) || !isRecord(docConfig.versions)) return null;
  const drafts = docConfig.versions.drafts;
  if (!isRecord(drafts) || !isRecord(drafts.autosave)) return null;
  const autosave = drafts.autosave;
  const original = autosave.interval;
  autosave.interval = PAUSED_AUTOSAVE_MS;
  rerender?.();
  return () => {
    autosave.interval = original;
    rerender?.();
  };
};
