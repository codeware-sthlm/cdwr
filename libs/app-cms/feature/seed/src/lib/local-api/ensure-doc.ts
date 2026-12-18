import type { Payload } from 'payload';

export type DocFixture = {
  title: string;
  /** Where the doc lives under /docs */
  path: string;
  visibility: 'public' | 'members';
  markdown: string;
};

export type EnsureDocResult = {
  id: number;
  /** `existed` means a doc already held the path and nothing was written */
  action: 'created' | 'existed';
};

/**
 * Ensure that a published doc exists at the given path in a tenant.
 *
 * Matched on the tenant and the path. An existing doc is left as it is, so
 * applying the same fixtures again writes nothing and an editor's changes
 * survive. Never deletes.
 *
 * @param payload - Payload instance
 * @param tenantId - The tenant that owns the doc
 * @param data - The doc's title, path, visibility and markdown
 * @param options - The transaction to run in
 * @returns The doc's id and whether it was created or already there
 */
export async function ensureDoc(
  payload: Payload,
  tenantId: number,
  data: DocFixture,
  options: { transactionID: string | number | undefined }
): Promise<EnsureDocResult> {
  const { transactionID } = options;

  const existing = await payload.find({
    collection: 'docs',
    where: {
      and: [{ tenant: { equals: tenantId } }, { path: { equals: data.path } }]
    },
    depth: 0,
    limit: 1,
    req: { transactionID }
  });

  if (existing.totalDocs) {
    return { id: existing.docs[0].id, action: 'existed' };
  }

  const doc = await payload.create({
    collection: 'docs',
    data: { ...data, tenant: tenantId, _status: 'published' },
    context: { seedAction: true },
    req: { transactionID }
  });

  return { id: doc.id, action: 'created' };
}
