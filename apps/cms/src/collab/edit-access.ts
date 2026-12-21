import { fieldUpdateAllowed } from '@codeware/app-cms/util/collab';
import {
  type CollectionSlug,
  type Payload,
  createLocalReq,
  docAccessOperation
} from 'payload';

import {
  ACCESS_CACHE_MS,
  type RoomUser,
  credentialsHash,
  sweepExpired
} from './room-access';

export type EditAccess = {
  /** Whether the user may change the field at this wire path */
  allows(wirePath: string): boolean;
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
 * shows within that time. The user is the one `resolveRoom` authenticated.
 */
export const resolveEditAccess = async (
  payload: Payload,
  headers: Headers,
  collection: string,
  id: string,
  user: RoomUser,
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
