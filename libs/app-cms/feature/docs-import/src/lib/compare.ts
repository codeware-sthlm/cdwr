import type { Doc } from '@codeware/shared/util/payload-types';

export type NextDoc = {
  title: string;
  parent: number | null;
  order: number | null | undefined;
  visibility: Doc['visibility'];
  markdown: string | null | undefined;
  content: Doc['content'];
  /** The site reads only published docs */
  _status: 'published';
};

/** JSON with object keys sorted, since Postgres jsonb does not keep their order. */
export const stableStringify = (value: unknown): string =>
  JSON.stringify(value, (_key, val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(
          Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
      : val
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Payload fills defaults into block and link fields on save, so the stored
 * nodes hold keys the import never set. Drop those from the existing tree,
 * node by node; a tree of another shape is left as it is and reads as changed.
 */
const withoutStoredDefaults = (existing: unknown, next: unknown): unknown => {
  if (Array.isArray(existing) && Array.isArray(next)) {
    return existing.length === next.length
      ? existing.map((item, i) => withoutStoredDefaults(item, next[i]))
      : existing;
  }
  if (!isRecord(existing) || !isRecord(next)) {
    return existing;
  }
  return Object.fromEntries(
    Object.entries(existing).map(([key, value]) => {
      if (key === 'fields' && isRecord(value) && isRecord(next[key])) {
        const nextFields = next[key];
        return [
          key,
          Object.fromEntries(
            Object.entries(value)
              .filter(([name]) => name in nextFields)
              .map(([name, field]) => [
                name,
                withoutStoredDefaults(field, nextFields[name])
              ])
          )
        ];
      }
      return [
        key,
        key in next ? withoutStoredDefaults(value, next[key]) : value
      ];
    })
  );
};

const parentId = (parent: Doc['parent']): number | null =>
  parent === null || parent === undefined
    ? null
    : typeof parent === 'object'
      ? parent.id
      : parent;

/**
 * Names of the fields whose stored value differs from the next one.
 *
 * `committedAt` is the source's last commit date as UTC ISO; it is stored in
 * `source`, so it is compared here but is not a field of `NextDoc`.
 */
export const docChanges = (
  existing: Doc,
  next: NextDoc,
  committedAt: string | null
): Array<keyof NextDoc | 'committedAt'> => {
  const changed: Array<keyof NextDoc | 'committedAt'> = [];
  if (existing.title !== next.title) {
    changed.push('title');
  }
  if (parentId(existing.parent) !== next.parent) {
    changed.push('parent');
  }
  if ((existing.order ?? null) !== (next.order ?? null)) {
    changed.push('order');
  }
  if (existing.visibility !== next.visibility) {
    changed.push('visibility');
  }
  if ((existing.markdown ?? null) !== (next.markdown ?? null)) {
    changed.push('markdown');
  }
  if (
    stableStringify(withoutStoredDefaults(existing.content, next.content)) !==
    stableStringify(next.content)
  ) {
    changed.push('content');
  }
  const storedDate = existing.source?.committedAt;
  if (
    (storedDate ? new Date(storedDate).toISOString() : null) !== committedAt
  ) {
    changed.push('committedAt');
  }
  // A doc saved as a draft is not on the site, so a re-sync publishes it
  if (existing._status !== next._status) {
    changed.push('_status');
  }
  return changed;
};
