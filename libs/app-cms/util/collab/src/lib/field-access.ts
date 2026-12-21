/**
 * The field permissions of `docAccessOperation` as they arrive: a denied
 * field has no `update`, a fully denied one is not there at all, and `true`
 * stands for everything allowed below it.
 */
export type FieldsPermissions = true | { [name: string]: FieldPermissions };
export type FieldPermissions =
  | true
  | {
      update?: true;
      fields?: FieldsPermissions;
      blocks?: true | { [slug: string]: true | { fields: FieldsPermissions } };
    };

/** Fields no edit may touch, whatever the access function says */
export const PROTECTED_ROOT_FIELDS: ReadonlySet<string> = new Set([
  'id',
  '_status',
  'createdAt',
  'updatedAt',
  'updatedBy',
  'tenant'
]);

/** Row keys Payload keeps beside a row's fields; only `blockName` is typed */
const ROW_KEYS = new Set(['blockName']);

/** Row keys the server owns; an edit may not set them */
const ROW_META_KEYS = new Set(['id', 'blockType']);

const walk = (
  fields: FieldsPermissions | undefined,
  segments: string[]
): boolean => {
  const [name, ...rest] = segments;
  if (fields === true || name === undefined) {
    return true;
  }
  // A field the user may not even read is left out of the tree, so a name
  // that isn't there is refused rather than taken for unknown
  const field = fields?.[name];
  if (field === undefined) {
    return false;
  }
  if (field === true) {
    return true;
  }
  if (field.update !== true) {
    return false;
  }
  if (rest.length === 0 || (rest.length === 1 && ROW_KEYS.has(rest[0]))) {
    return true;
  }
  if (field.blocks !== undefined) {
    if (field.blocks === true) {
      return true;
    }
    // The block type isn't in the path: every block that has the field decides
    const having = Object.values(field.blocks).filter(
      (block) =>
        block === true || block.fields === true || rest[0] in block.fields
    );
    return (
      having.length > 0 &&
      having.every((block) => block === true || walk(block.fields, rest))
    );
  }
  return walk(field.fields, rest);
};

/**
 * Whether a field may be updated, from the field permissions of its
 * collection. A wire path has `#<rowId>` where Payload has a row index, which
 * carries no permission and is skipped.
 */
export const fieldUpdateAllowed = (
  fields: FieldsPermissions,
  wirePath: string
): boolean => {
  const raw = wirePath.split('.');
  // Wire paths name rows by `#<rowId>`; an index or an empty segment is not one,
  // and a row's own `id` and `blockType` are not editable fields
  if (
    raw.some(
      (s, i) =>
        s === '' ||
        /^\d+$/.test(s) ||
        (i > 0 && raw[i - 1].startsWith('#') && ROW_META_KEYS.has(s))
    )
  ) {
    return false;
  }
  const segments = raw.filter((s) => !s.startsWith('#'));
  if (segments.length === 0 || PROTECTED_ROOT_FIELDS.has(segments[0])) {
    return false;
  }
  return walk(fields, segments);
};
