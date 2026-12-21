import { createHash } from 'node:crypto';

import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import {
  type Peer,
  colorFor,
  isCollabCollection,
  roomKey
} from '@codeware/app-cms/util/collab';
import { canEdit } from '@codeware/app-cms/util/misc';
import type { Payload } from 'payload';

/** How long a granted room is trusted before the document is read again */
export const ACCESS_CACHE_MS = 30_000;

/** A document id as it may appear in a room path */
const DOCUMENT_ID = /^[\w-]{1,64}$/;

/** The user a request authenticated as */
export type RoomUser = NonNullable<
  Awaited<ReturnType<Payload['auth']>>['user']
>;

export type RoomAccess = {
  /** `<tenant>:<collection>:<id>`, from the document's own tenant */
  room: string;
  /** The identity every message from this user carries */
  viewer: Peer;
  /** The authenticated user, as of the grant */
  user: RoomUser;
};

/** Past this many cached grants, the expired ones are swept */
export const MAX_GRANTS = 1000;

const granted = new Map<string, { access: RoomAccess; until: number }>();

/** Drops the expired entries once the cache has reached `MAX_GRANTS` */
export const sweepExpired = (
  cache: Map<string, { until: number }>,
  now: number
) => {
  if (cache.size < MAX_GRANTS) return;
  for (const [key, entry] of cache) {
    if (entry.until <= now) cache.delete(key);
  }
};

/** What identifies a session, hashed so no token is kept in memory */
export const credentialsHash = (headers: Headers) =>
  createHash('sha256')
    .update(headers.get('cookie') ?? '')
    .update('\n')
    .update(headers.get('authorization') ?? '')
    .digest('base64url');

/** The room of a document, from the document's own tenant */
export const roomOf = (
  doc: { tenant?: unknown },
  collection: string,
  id: string | number
): string => {
  const tenant =
    typeof doc.tenant === 'object' && doc.tenant !== null
      ? (doc.tenant as { id: unknown }).id
      : doc.tenant;
  return roomKey(String(tenant ?? 'none'), collection, String(id));
};

/** The identity every message from a user carries */
export const viewerOf = (user: { id: number | string; name: string }): Peer => {
  const id = String(user.id);
  return { id, name: user.name, color: colorFor(id) };
};

/** Forgets every cached grant; for specs */
export const resetRoomAccess = () => granted.clear();

/**
 * The room of a document, for a signed-in admin user who may read it, else
 * `null`.
 *
 * A tenant API key, a user with only a reader role, a session that still owes
 * its second factor, a collection
 * that hasn't opted in, a wrong tenant, no read access and a missing document
 * all get the same `null`, so a refusal tells nothing about the document. The
 * document is read as the user with access enforced, and only its tenant. A
 * grant is kept for 30 s per session and document, since every send checks
 * again, so a sign-out or lost access shows within that time.
 */
export const resolveRoom = async (
  payload: Payload,
  headers: Headers,
  collection: string,
  id: string,
  now = Date.now()
): Promise<RoomAccess | null> => {
  if (!isCollabCollection(collection) || !DOCUMENT_ID.test(id)) {
    return null;
  }

  // Keyed by the credentials the request carries, so a granted session skips
  // the auth lookup too: a moving pointer sends 20 requests a second
  const cacheKey = `${credentialsHash(headers)}:${collection}:${id}`;
  const cached = granted.get(cacheKey);
  if (cached && cached.until > now) {
    return cached.access;
  }
  granted.delete(cacheKey);

  const { user } = await payload.auth({ headers });
  // The admin panel's own rule: a reader may read a page but not enter admin
  if (!canEdit(user) || isSecondFactorPending(user)) {
    return null;
  }

  let doc: { tenant?: unknown } | null;
  try {
    doc = await payload.findByID({
      collection,
      id,
      user,
      overrideAccess: false,
      disableErrors: true,
      draft: true,
      depth: 0,
      select: { tenant: true }
    });
  } catch {
    return null;
  }
  if (!doc) {
    return null;
  }

  const access: RoomAccess = {
    room: roomOf(doc, collection, id),
    viewer: viewerOf(user),
    user
  };
  sweepExpired(granted, now);
  granted.set(cacheKey, { access, until: now + ACCESS_CACHE_MS });

  return access;
};
