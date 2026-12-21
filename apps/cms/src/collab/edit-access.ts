import {
  type CollectionSlug,
  type Payload,
  createLocalReq,
  docAccessOperation
} from 'payload';

import { ACCESS_CACHE_MS, credentialsHash, sweepExpired } from './room-access';

/**
 * The field permissions of `docAccessOperation` as they arrive: a denied
 * field has no `update`, a fully denied one is not there at all, and `true`
 * stands for everything allowed below it.
 */
type FieldsPermissions = true | { [name: string]: FieldPermissions };
type FieldPermissions =
  | true
  | {
      update?: true;
      fields?: FieldsPermissions;
      blocks?: true | { [slug: string]: true | { fields: FieldsPermissions } };
    };

export type EditAccess = {
  /** Whether the user may change the field at this wire path */
  allows(wirePath: string): boolean;
};

/** Fields no edit may touch, whatever the access function says */
const PROTECTED_ROOT_FIELDS = new Set([
  'id',
  '_status',
  'createdAt',
  'updatedAt',
  'updatedBy',
  'tenant'
]);

/** Row keys Payload keeps beside a row's fields; only `blockName` is typed */
const ROW_KEYS = new Set(['blockName']);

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
  const segments = wirePath.split('.').filter((s) => !s.startsWith('#'));
  if (segments.length === 0 || PROTECTED_ROOT_FIELDS.has(segments[0])) {
    return false;
  }
  return walk(fields, segments);
};

const granted = new Map<string, { access: EditAccess; until: number }>();

/** Forgets every cached grant; for specs */
export const resetEditAccess = () => granted.clear();

/**
 * What the user may change in a document, or `null` when they may not update
 * it at all.
 *
 * Asked as the user, per field, since a collection can deny a single field.
 * Kept for 30 s per session and document like a room, so a lost permission
 * shows within that time.
 */
export const resolveEditAccess = async (
  payload: Payload,
  headers: Headers,
  collection: string,
  id: string,
  now = Date.now()
): Promise<EditAccess | null> => {
  const cacheKey = `${credentialsHash(headers)}:${collection}:${id}`;
  const cached = granted.get(cacheKey);
  if (cached && cached.until > now) {
    return cached.access;
  }
  granted.delete(cacheKey);

  const config = payload.collections[collection as CollectionSlug];
  if (!config) {
    return null;
  }

  const { user } = await payload.auth({ headers });
  if (!user) {
    return null;
  }

  let permissions: Awaited<ReturnType<typeof docAccessOperation>>;
  try {
    const req = await createLocalReq({ user }, payload);
    permissions = await docAccessOperation({ collection: config, id, req });
  } catch {
    return null;
  }
  if (permissions.update !== true) {
    return null;
  }

  const access: EditAccess = {
    allows: (wirePath) => fieldUpdateAllowed(permissions.fields, wirePath)
  };
  sweepExpired(granted, now);
  granted.set(cacheKey, { access, until: now + ACCESS_CACHE_MS });

  return access;
};
