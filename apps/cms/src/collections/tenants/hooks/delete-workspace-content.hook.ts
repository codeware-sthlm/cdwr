import {
  type TenantCollectionSlug,
  tenantCollectionSlugs
} from '@codeware/app-cms/util/definitions';
import { customT } from '@codeware/app-cms/util/i18n';
import { getId } from '@codeware/app-cms/util/misc';
import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities';
import {
  APIError,
  type CollectionAfterDeleteHook,
  type CollectionBeforeDeleteHook,
  type CollectionSlug,
  type Payload,
  type PayloadRequest,
  generateCookie,
  mergeHeaders
} from 'payload';

/** Context flag for every write the clean-up makes, for hooks that need to tell */
const CONTEXT_FLAG = 'workspaceDelete';

/**
 * The order the workspace's documents are deleted in, lowest first. A document
 * that others point at goes after them: the foreign keys are NOT NULL but `on
 * delete set null`, so Postgres refuses to delete a referenced row. Media goes
 * last since S3 files can't roll back. A new tenant collection fails to compile
 * until it is ranked here.
 */
const deleteRank = {
  'tour-signups': 1,
  'form-submissions': 2,
  'site-settings': 3,
  navigation: 4,
  tours: 5,
  places: 6,
  posts: 7,
  pages: 8,
  'reusable-content': 9,
  forms: 10,
  'custom-themes': 11,
  'custom-components': 12,
  categories: 13,
  tags: 14,
  media: 15
} as const satisfies Record<TenantCollectionSlug, number>;

const deleteOrder = [...tenantCollectionSlugs].sort(
  (a, b) => deleteRank[a] - deleteRank[b]
);

type Call = {
  payload: Payload;
  req: PayloadRequest;
};

const options = (req: PayloadRequest) =>
  ({
    depth: 0,
    overrideAccess: true,
    // Payload merges this into the request's own context
    context: { [CONTEXT_FLAG]: true },
    // Only collections with trash enabled use it, others ignore it
    trash: true,
    req
  }) as const;

/** A bulk delete reports a document it could not delete instead of throwing */
const deleteWhere = async (
  { payload, req }: Call,
  collection: CollectionSlug,
  tenantId: number
) => {
  const { errors } = await payload.delete({
    collection,
    where: { tenant: { equals: tenantId } },
    ...options(req)
  });

  if (errors.length) {
    throw new APIError(
      `Could not delete ${errors.length} document(s) in '${collection}': ${errors
        .map((e) => e.message)
        .join('; ')}`,
      500
    );
  }
};

/** Takes the workspace out of every user's memberships. A user left with none is kept */
const removeMemberships = async ({ payload, req }: Call, tenantId: number) => {
  const { docs: users } = await payload.find({
    collection: 'users',
    where: { 'tenants.tenant': { equals: tenantId } },
    pagination: false,
    ...options(req)
  });

  for (const user of users) {
    await payload.update({
      collection: 'users',
      id: user.id,
      data: {
        tenants: (user.tenants ?? []).filter(
          (row) => getId(row.tenant) !== tenantId
        )
      },
      ...options(req)
    });
  }
};

/** The id of a relationship value, which is the id itself or the document at depth > 0 */
const embeddedId = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return value;
  }
  if (value && typeof value === 'object' && 'id' in value) {
    return typeof value.id === 'number' ? value.id : undefined;
  }
  return undefined;
};

/**
 * Collects the ids of every `reusable-content` block at any depth, as they
 * nest inside the content block's columns.
 */
const collectEmbeds = (value: unknown, found: Set<number>): void => {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectEmbeds(item, found);
    }
    return;
  }
  // Rich text keeps its embeds as JSON with no foreign key, so they never
  // decide the order
  if (!value || typeof value !== 'object' || 'root' in value) {
    return;
  }
  if (
    'blockType' in value &&
    value.blockType === 'reusable-content' &&
    'reusableContent' in value
  ) {
    const id = embeddedId(value.reusableContent);
    if (id !== undefined) {
      found.add(id);
    }
  }
  for (const item of Object.values(value)) {
    collectEmbeds(item, found);
  }
};

/**
 * Deletes the reusable content of a workspace, a document before the ones it
 * embeds: a block's reference is NOT NULL but `on delete set null`.
 */
const deleteReusableContent = async (call: Call, tenantId: number) => {
  const { payload, req } = call;
  const { docs } = await payload.find({
    collection: 'reusable-content',
    where: { tenant: { equals: tenantId } },
    pagination: false,
    ...options(req)
  });

  const titles = new Map(docs.map((doc) => [doc.id, doc.title]));
  // Documents each document embeds, among the ones being deleted
  const embeds = new Map<number, Set<number>>(
    docs.map((doc) => {
      const found = new Set<number>();
      collectEmbeds(doc.layout, found);
      return [doc.id, new Set([...found].filter((id) => titles.has(id)))];
    })
  );

  const remaining = new Set(titles.keys());

  while (remaining.size) {
    const embedded = new Set(
      [...remaining].flatMap((id) => [...(embeds.get(id) ?? [])])
    );
    const next = [...remaining].filter((id) => !embedded.has(id));

    if (!next.length) {
      const names = [...remaining].map((id) => `"${titles.get(id)}"`);
      throw new APIError(
        customT(req.t)('validation:reusableContentCycle', {
          titles: names.join(', ')
        }),
        400
      );
    }

    for (const id of next) {
      await payload.delete({
        collection: 'reusable-content',
        id,
        ...options(req)
      });
      remaining.delete(id);
    }
  }
};

/** Media ids per request and workspace, collected before the workspace row is gone */
const pendingMedia = new WeakMap<
  PayloadRequest,
  Map<number, Array<number | string>>
>();

/** The last hook run per request; a bulk delete runs the hook for each workspace at once */
const chains = new WeakMap<PayloadRequest, Promise<void>>();

/** Runs `work` after the earlier ones for the same request, whether they failed or not */
const serialized = (req: PayloadRequest, work: () => Promise<void>) => {
  const run = (chains.get(req) ?? Promise.resolve()).then(work);
  chains.set(
    req,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
};

const collectMedia = async ({ payload, req }: Call, tenantId: number) => {
  const { docs } = await payload.find({
    collection: 'media',
    where: { tenant: { equals: tenantId } },
    pagination: false,
    select: {},
    ...options(req)
  });
  const byTenant = pendingMedia.get(req) ?? new Map();
  byTenant.set(
    tenantId,
    docs.map((doc) => doc.id)
  );
  pendingMedia.set(req, byTenant);
};

/**
 * Deletes what belongs to a workspace before the workspace itself.
 *
 * The multi-tenant plugin's clean-up runs after the delete, too late for
 * `NOT NULL` foreign keys that are `on delete set null`, and in no order.
 * Everything runs in the delete's own transaction, one step at a time, and
 * one workspace at a time per request.
 *
 * Media is left to {@link deleteWorkspaceMediaHook}: its S3 files can't roll
 * back, so they go only once the workspace row is deleted.
 */
export const deleteWorkspaceContentHook: CollectionBeforeDeleteHook = ({
  id,
  req
}) =>
  serialized(req, async () => {
    const { payload } = req;
    const call = { payload, req };
    const tenantId = Number(id);

    const tenant = await payload.findByID({
      collection: 'tenants',
      id: tenantId,
      ...options(req)
    });

    if (tenant.deployment) {
      throw new APIError(customT(req.t)('validation:workspaceDeployed'), 400);
    }

    await removeMemberships(call, tenantId);
    await deleteWhere(call, 'agents', tenantId);

    for (const collection of deleteOrder) {
      if (collection === 'media') {
        // Last in rank, but deleted after the workspace; see the afterDelete hook
        await collectMedia(call, tenantId);
      } else if (collection === 'reusable-content') {
        await deleteReusableContent(call, tenantId);
      } else {
        await deleteWhere(call, collection, tenantId);
      }
    }
  });

/**
 * Deletes the workspace's media once the workspace row is gone, and clears the
 * admin's workspace cookie when it names the deleted workspace. Replaces the
 * multi-tenant plugin's own clean-up, which is turned off.
 */
export const deleteWorkspaceMediaHook: CollectionAfterDeleteHook = async ({
  id,
  req
}) => {
  const tenantId = Number(id);

  if (getTenantFromCookie(req.headers, 'number') === tenantId) {
    const cleared = new Headers({
      'Set-Cookie': generateCookie<false>({
        name: 'payload-tenant',
        expires: new Date(Date.now() - 1000),
        path: '/',
        returnCookieAsObject: false,
        value: ''
      })
    });
    req.responseHeaders = req.responseHeaders
      ? mergeHeaders(req.responseHeaders, cleared)
      : cleared;
  }

  const ids = pendingMedia.get(req)?.get(tenantId);
  pendingMedia.get(req)?.delete(tenantId);

  if (!ids?.length) {
    return;
  }

  const { errors } = await req.payload.delete({
    collection: 'media',
    where: { id: { in: ids } },
    ...options(req)
  });

  if (errors.length) {
    throw new APIError(
      `Could not delete ${errors.length} media file(s): ${errors
        .map((e) => e.message)
        .join('; ')}`,
      500
    );
  }
};
