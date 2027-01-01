import {
  type Peer,
  type SavedMessage,
  colorFor
} from '@codeware/app-cms/util/collab';
import type { PostgresAdapter } from '@payloadcms/db-postgres';
import type { CollectionAfterOperationHook, PayloadRequest } from 'payload';

import { collabRelay } from './collab-relay';
import { COLLAB_CHANNEL, notifyPayloads } from './relay';
import { roomOf, viewerOf } from './room-access';

/** Who saved: a user as in the room, any other identity by collection and id */
const saverOf = (user: PayloadRequest['user'] & object): Peer => {
  if (user.collection === 'users') {
    return viewerOf(user);
  }
  const id = `${user.collection}:${user.id}`;
  const name =
    'name' in user && typeof user.name === 'string' && user.name
      ? user.name
      : 'slug' in user && typeof user.slug === 'string' && user.slug
        ? user.slug
        : id;
  return { id, name, color: colorFor(id) };
};

/**
 * Sends the notices on the transaction's own connection, so Postgres delivers
 * them when the save commits, and not at all if it rolls back.
 */
const notifyInTransaction = async (
  adapter: PostgresAdapter,
  transactionID: string | number,
  payloads: string[]
) => {
  const db = adapter.sessions[String(transactionID)]?.db;
  if (!db) {
    throw new Error(`No open transaction '${transactionID}' to notify in`);
  }

  // Loaded on use: a runtime import of the adapter from a module the cms specs
  // reach fails in the specs, which cannot load it
  const { sql } = await import('@payloadcms/db-postgres');
  const values = sql.join(
    payloads.map((payload) => sql`${payload}`),
    sql`, `
  );

  await adapter.execute({
    db,
    sql: sql`SELECT pg_notify(${COLLAB_CHANNEL}, t.x) FROM unnest(ARRAY[${values}]::text[]) WITH ORDINALITY AS t(x, ord) ORDER BY t.ord`
  });
};

/**
 * Tells the open editors of a document that a version was saved by hand.
 *
 * Only an explicit save counts, since an autosave says nothing a tab doesn't
 * already know. The save commits after this hook, so inside a transaction the
 * notice goes through the transaction's own connection and reaches the
 * listeners only on commit. Never throws: a lost notice must not fail a save.
 */
export const publishSaved = async <TSlug extends 'pages' | 'posts'>({
  args,
  collection,
  operation,
  req,
  result
}: Parameters<CollectionAfterOperationHook<TSlug>>[0]): Promise<
  Awaited<ReturnType<CollectionAfterOperationHook<TSlug>>>
> => {
  if (operation !== 'updateByID' || args.autosave || !req.user) {
    return result;
  }

  try {
    const message: SavedMessage = {
      type: 'saved',
      versionId: result.updatedAt,
      from: saverOf(req.user),
      at: Date.now()
    };
    const room = roomOf(result, collection.slug, result.id);

    if (req.transactionID) {
      await notifyInTransaction(
        req.payload.db as unknown as PostgresAdapter,
        await req.transactionID,
        notifyPayloads(room, message)
      );
    } else {
      await collabRelay().publish(room, message);
    }
  } catch (error) {
    req.payload.logger.warn({
      err: error,
      msg: 'Could not send a saved notice'
    });
  }

  return result;
};
