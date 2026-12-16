import {
  type TenantCollectionSlug,
  tenantCollectionSlugs
} from '@codeware/app-cms/util/definitions';
import { customT } from '@codeware/app-cms/util/i18n';
import { getId } from '@codeware/app-cms/util/misc';
import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities';
import * as Sentry from '@sentry/nextjs';
import {
  APIError,
  type CollectionAfterDeleteHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeOperationHook,
  type CollectionSlug,
  type Payload,
  type PayloadRequest,
  generateCookie,
  mergeHeaders
} from 'payload';

import { hasProvisioningTraces } from '../../../provisioning/provisioning-traces';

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
  docs: 7,
  posts: 8,
  pages: 9,
  'reusable-content': 10,
  forms: 11,
  'custom-themes': 12,
  'custom-components': 13,
  categories: 14,
  tags: 15,
  media: 16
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
 * The workspace's reusable content in the order to delete it, a document
 * before the ones it embeds: a block's reference is NOT NULL but `on delete
 * set null`. Throws on a cycle, so it runs before anything is written.
 */
const planReusableContent = async (
  { payload, req }: Call,
  tenantId: number
) => {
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

  const order: number[] = [];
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
      order.push(id);
      remaining.delete(id);
    }
  }

  return order;
};

/** Media ids per request and workspace, collected before the workspace row is gone */
const pendingMedia = new WeakMap<
  PayloadRequest,
  Map<number, Array<number | string>>
>();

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
 * Everything runs in the delete's own transaction, one step at a time. What
 * can refuse the delete is checked before the first write.
 *
 * Media is left to {@link deleteWorkspaceMediaHook}: its S3 files can't roll
 * back, so they go only once the workspace row is deleted.
 */
export const deleteWorkspaceContentHook: CollectionBeforeDeleteHook = async ({
  id,
  req
}) => {
  const { payload } = req;
  const call = { payload, req };
  const tenantId = Number(id);

  const tenant = await payload.findByID({
    collection: 'tenants',
    id: tenantId,
    ...options(req)
  });

  // A pending signup's deployment is only a reserved name until provision
  // runs; provision can leave a deployed workspace pending
  if (
    tenant.deployment &&
    (tenant.status !== 'pending' || (await hasProvisioningTraces(tenant)))
  ) {
    throw new APIError(customT(req.t)('validation:workspaceDeployed'), 400);
  }

  const reusableOrder = await planReusableContent(call, tenantId);

  await removeMemberships(call, tenantId);
  await deleteWhere(call, 'agents', tenantId);

  for (const collection of deleteOrder) {
    if (collection === 'media') {
      // Last in rank, but deleted after the workspace; see the afterDelete hook
      await collectMedia(call, tenantId);
    } else if (collection === 'reusable-content') {
      for (const reusableId of reusableOrder) {
        await payload.delete({
          collection,
          id: reusableId,
          ...options(req)
        });
      }
    } else {
      await deleteWhere(call, collection, tenantId);
    }
  }
};

/**
 * A bulk delete records a failing hook per document and commits the rest, so
 * one workspace failing part way would stay half emptied.
 *
 * A delete by id reports its operation as `delete` too, so only its `id`
 * tells it from a bulk delete.
 */
export const refuseBulkWorkspaceDelete: CollectionBeforeOperationHook<
  'tenants'
> = ({ args, operation, req }) => {
  if (operation === 'delete' && !('id' in args)) {
    throw new APIError(customT(req.t)('validation:workspaceBulkDelete'), 400);
  }
  return args;
};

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

  // The rows are gone and the files may be too, so nothing here may throw and
  // roll the workspace delete back; what is left behind is reported instead
  const report = (message: string, error: unknown) => {
    req.payload.logger.error(`${message}: ${String(error)}`);
    Sentry.captureException(error, { extra: { tenantId, mediaIds: ids } });
  };

  try {
    const { errors } = await req.payload.delete({
      collection: 'media',
      where: { id: { in: ids } },
      ...options(req)
    });

    for (const error of errors) {
      report(
        `Could not delete media ${String(error.id)} of workspace ${tenantId}`,
        error.message
      );
    }
  } catch (error) {
    report(
      `Could not delete media ${ids.join(', ')} of workspace ${tenantId}`,
      error
    );
  }
};
