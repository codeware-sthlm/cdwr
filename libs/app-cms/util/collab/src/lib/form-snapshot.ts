import { type RowIds, toWirePath } from './wire-path';

/** The part of a Payload form field the snapshot reads. */
export type FormStateField = {
  value?: unknown;
  rows?: { id: string; blockType?: string; isLoading?: boolean }[];
};

/** Payload form state: a flat map from local field path to field state. */
export type FormStateLike = Record<string, FormStateField>;

export type RowRef = { id: string; blockType: string | null };

export type FormSnapshot = {
  /** Field values by wire path. */
  values: Record<string, unknown>;
  /** Row ids and block types of each array or blocks field by wire path. */
  rows: Record<string, RowRef[]>;
};

/** Document fields at the root that are never shared. */
const ROOT_SKIPPED = new Set([
  'id',
  '_status',
  'createdAt',
  'updatedAt',
  'updatedBy',
  'tenant'
]);

const isIndex = (segment: string): boolean => /^\d+$/.test(segment);

/** True for the `id` and `blockType` entries Payload keeps for each row. */
const isRowMeta = (path: string, rowFields: Map<string, string[]>): boolean => {
  const segments = path.split('.');
  const last = segments.pop();
  if (last !== 'id' && last !== 'blockType') return false;
  const index = segments.pop();
  return index !== undefined && isIndex(index)
    ? rowFields.has(segments.join('.'))
    : false;
};

/**
 * Reads a form state as wire paths: values by path and row ids per array.
 * Array parents, row meta entries and document-level fields are left out.
 */
export const snapshotForm = (formState: FormStateLike): FormSnapshot => {
  const rowFields = new Map<string, string[]>();
  for (const [path, field] of Object.entries(formState)) {
    if (Array.isArray(field.rows)) {
      rowFields.set(
        path,
        field.rows.map((row) => row.id)
      );
    }
  }
  const rowIds: RowIds = (path) => rowFields.get(path);

  const values: FormSnapshot['values'] = {};
  const rows: FormSnapshot['rows'] = {};
  for (const [path, field] of Object.entries(formState)) {
    if (ROOT_SKIPPED.has(path)) continue;
    if (Array.isArray(field.rows)) {
      const wire = toWirePath(path, rowIds);
      if (wire !== null) {
        rows[wire] = field.rows.map((row) => ({
          id: row.id,
          blockType: row.blockType ?? null
        }));
      }
      continue;
    }
    if (isRowMeta(path, rowFields)) continue;
    const wire = toWirePath(path, rowIds);
    if (wire !== null) values[wire] = field.value;
  }
  return { values, rows };
};

/** The ids of the rows whose sub-fields the form is still loading. */
export const loadingRowIds = (formState: FormStateLike): Set<string> =>
  new Set(
    Object.values(formState).flatMap((field) =>
      (field.rows ?? []).filter((row) => row.isLoading).map((row) => row.id)
    )
  );

export type RowOp =
  | {
      kind: 'add';
      path: string;
      rowId: string;
      after: string | null;
      blockType: string | null;
    }
  | { kind: 'remove'; path: string; rowId: string }
  | { kind: 'move'; path: string; rowId: string; after: string | null };

const insertAfter = (
  rows: readonly RowRef[],
  row: RowRef,
  after: string | null
): RowRef[] => {
  const index = after === null ? -1 : rows.findIndex((r) => r.id === after);
  // An unknown `after` appends
  const at = after !== null && index === -1 ? rows.length : index + 1;
  return [...rows.slice(0, at), row, ...rows.slice(at)];
};

/** Applies one row op to the rows of its array. */
export const applyRowOp = (rows: readonly RowRef[], op: RowOp): RowRef[] => {
  switch (op.kind) {
    case 'add':
      return insertAfter(
        rows,
        { id: op.rowId, blockType: op.blockType },
        op.after
      );
    case 'remove':
      return rows.filter((row) => row.id !== op.rowId);
    case 'move': {
      const row = rows.find((r) => r.id === op.rowId);
      return row
        ? insertAfter(
            rows.filter((r) => r.id !== op.rowId),
            row,
            op.after
          )
        : [...rows];
    }
  }
};

/** Indexes of one longest strictly increasing subsequence. */
const longestIncreasing = (values: readonly number[]): Set<number> => {
  const length: number[] = [];
  const previous: number[] = [];
  let best = -1;
  for (let i = 0; i < values.length; i++) {
    length[i] = 1;
    previous[i] = -1;
    for (let j = 0; j < i; j++) {
      if (values[j] < values[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
    if (best === -1 || length[i] > length[best]) best = i;
  }
  const keep = new Set<number>();
  for (let i = best; i !== -1; i = previous[i]) keep.add(i);
  return keep;
};

/**
 * The ops that turn `before` into `after`, per array path present in both:
 * removes first, then moves of the surviving rows, then adds in order, so
 * applying them in order with {@link applyRowOp} reproduces `after`. A path
 * present in only one side is not diffed.
 */
export const diffRows = (
  before: Record<string, readonly RowRef[]>,
  after: Record<string, readonly RowRef[]>
): RowOp[] => {
  const ops: RowOp[] = [];
  for (const [path, next] of Object.entries(after)) {
    const previous = before[path];
    if (!previous) continue;

    const beforeIds = new Set(previous.map((row) => row.id));
    const afterIds = new Set(next.map((row) => row.id));

    for (const row of previous) {
      if (!afterIds.has(row.id)) {
        ops.push({ kind: 'remove', path, rowId: row.id });
      }
    }

    const oldOrder = previous.filter((row) => afterIds.has(row.id));
    const newOrder = next.filter((row) => beforeIds.has(row.id));
    const oldPosition = new Map(oldOrder.map((row, i) => [row.id, i]));
    const fixed = longestIncreasing(
      newOrder.map((row) => oldPosition.get(row.id) ?? 0)
    );
    newOrder.forEach((row, i) => {
      if (!fixed.has(i)) {
        ops.push({
          kind: 'move',
          path,
          rowId: row.id,
          after: newOrder[i - 1]?.id ?? null
        });
      }
    });

    next.forEach((row, i) => {
      if (!beforeIds.has(row.id)) {
        ops.push({
          kind: 'add',
          path,
          rowId: row.id,
          after: next[i - 1]?.id ?? null,
          blockType: row.blockType
        });
      }
    });
  }
  return ops;
};

/** A Lexical editor state: an object with a `root` object. */
export const isRichText = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  'root' in value &&
  typeof value.root === 'object' &&
  value.root !== null;
