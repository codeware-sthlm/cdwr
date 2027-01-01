import type { PostgresAdapter } from '@payloadcms/db-postgres';
import type { Payload } from 'payload';

/** The collections whose content drift an apply measures, and so stamps. */
export type StampedCollection = 'pages' | 'posts';

/** What an apply reads to tell whether a document was saved since it wrote it. */
export type AppliedRecord = {
  managedBy?: string | null;
  appliedAt?: string | null;
  updatedAt?: string | null;
};

/**
 * Record that an apply last wrote a document: its `appliedAt` takes the
 * `updatedAt` it holds now.
 *
 * One SQL statement rather than a Payload update, which would move
 * `updatedAt` itself and so never leave the two equal. The copy happens in the
 * database, so the stamp is the stored timestamp to the millisecond. Inside
 * the apply's transaction, so a dry run's stamps roll back with the rest.
 */
export async function stampApplied(
  payload: Payload,
  collection: StampedCollection,
  id: number,
  transactionID: string | number
): Promise<void> {
  const adapter = payload.db as unknown as PostgresAdapter;
  const table = adapter.tables?.[collection];

  if (!table) {
    throw new Error(`Cannot resolve the ${collection} table to stamp`);
  }

  // Never outside it: a dry run would commit the stamp for real, and a row
  // the transaction already wrote would wait on its own lock
  const db = adapter.sessions?.[String(transactionID)]?.db;
  if (!db) {
    throw new Error(`No open transaction '${transactionID}' to stamp in`);
  }

  // Loaded on use: a runtime import of the adapter from a lib the cms specs
  // reach fails in the specs, which cannot load it
  const { sql } = await import('@payloadcms/db-postgres');

  await adapter.execute({
    db,
    sql: sql`update ${table} set ${sql.identifier('applied_at')} = ${table['updatedAt']} where ${table['id']} = ${id}`
  });
}

/**
 * Whether nobody has saved a document since an apply last wrote it.
 *
 * Any save bumps `updatedAt` and leaves `appliedAt`, so equal timestamps mean
 * untouched. No stamp means no record either way.
 */
export function untouchedSinceApply(doc: AppliedRecord): boolean {
  return (
    typeof doc.appliedAt === 'string' &&
    typeof doc.updatedAt === 'string' &&
    Date.parse(doc.appliedAt) === Date.parse(doc.updatedAt)
  );
}

/**
 * Whether a document's newest version is a draft.
 *
 * A draft save in the admin leaves the document's own `updatedAt` alone, so
 * the stamp cannot see it — only the versions can. An apply that updated such
 * a document would publish over an editor's unpublished work.
 */
export async function hasPendingDraft(
  payload: Payload,
  collection: StampedCollection,
  id: number,
  transactionID: string | number
): Promise<boolean> {
  const { docs } = await payload.findVersions({
    collection,
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    depth: 0,
    limit: 1,
    req: { transactionID }
  });

  return docs[0]?.version?._status === 'draft';
}
