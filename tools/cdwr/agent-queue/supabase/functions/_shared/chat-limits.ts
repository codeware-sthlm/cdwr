// The desk chat's limits, shared by the desk-chat function and the desk so a message the composer
// takes is one the function takes. No imports and no Deno globals: the desk bundles this file too

/** The longest message the desk may post, in characters after trimming */
export const CHAT_TEXT_MAX = 8000;

/** The most labels a thread takes; the table's check holds the same */
export const CHAT_LABELS_MAX = 8;

/** One label: 1 to 24 of a-z, 0-9 and -, as the table's check holds */
export const CHAT_LABEL = /^[a-z0-9-]{1,24}$/;

/** A message search's query length, in characters after trimming */
export const CHAT_SEARCH_MIN = 2;
export const CHAT_SEARCH_MAX = 100;

/**
 * The labels as `chat_set_labels` stores them: trimmed, lowercased, deduped and sorted, empty
 * ones dropped. Null when one is no label or there are too many
 */
export const normalizeChatLabels = (
  labels: readonly string[]
): string[] | null => {
  const set = [
    ...new Set(
      labels.map((l) => l.trim().toLowerCase()).filter((l) => l !== '')
    )
  ].sort();
  return set.length <= CHAT_LABELS_MAX && set.every((l) => CHAT_LABEL.test(l))
    ? set
    : null;
};
