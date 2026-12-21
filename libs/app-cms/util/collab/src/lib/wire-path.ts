/**
 * The row ids of the array or blocks field at a local path (Payload form
 * path with numeric indexes), in order. `undefined` when it is not a row field.
 */
export type RowIds = (localArrayPath: string) => readonly string[] | undefined;

const isIndex = (segment: string): boolean => /^\d+$/.test(segment);

/**
 * Replaces each row index with `#<rowId>`. A numeric segment under a field
 * without row ids is kept; an index out of range gives `null`.
 */
export const toWirePath = (
  localPath: string,
  rowIds: RowIds
): string | null => {
  const local: string[] = [];
  const wire: string[] = [];
  for (const segment of localPath.split('.')) {
    if (isIndex(segment)) {
      const ids = rowIds(local.join('.'));
      if (ids) {
        const id = ids[Number(segment)];
        if (id === undefined) return null;
        local.push(segment);
        wire.push(`#${id}`);
        continue;
      }
    }
    local.push(segment);
    wire.push(segment);
  }
  return wire.join('.');
};

/** The inverse of `toWirePath`; an unknown row id gives `null`. */
export const toLocalPath = (
  wirePath: string,
  rowIds: RowIds
): string | null => {
  const local: string[] = [];
  for (const segment of wirePath.split('.')) {
    if (segment.startsWith('#')) {
      const ids = rowIds(local.join('.'));
      const index = ids ? ids.indexOf(segment.slice(1)) : -1;
      if (index === -1) return null;
      local.push(String(index));
    } else {
      local.push(segment);
    }
  }
  return local.join('.');
};

/** True for the prefix itself and anything below it, segment-wise. */
export const isUnder = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}.`);
