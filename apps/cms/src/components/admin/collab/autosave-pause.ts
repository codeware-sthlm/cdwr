/** An autosave interval so long that no autosave fires in a session. */
export const PAUSED_AUTOSAVE_MS = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Raises the autosave interval of the document config, and returns a function
 * that puts the original back. `null` when the document has no autosave object.
 */
export const pauseAutosave = (docConfig: unknown): (() => void) | null => {
  if (!isRecord(docConfig) || !isRecord(docConfig.versions)) return null;
  const drafts = docConfig.versions.drafts;
  if (!isRecord(drafts) || !isRecord(drafts.autosave)) return null;
  const autosave = drafts.autosave;
  const original = autosave.interval;
  autosave.interval = PAUSED_AUTOSAVE_MS;
  return () => {
    autosave.interval = original;
  };
};
