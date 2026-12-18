import { isUser } from '@codeware/app-cms/util/misc';
import { publicVisibilityWhere } from '@codeware/shared/util/payload-utils';
import type { Where } from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

import { resolveDraftQuery } from './resolve-draft-query';

/**
 * The access and scoping of a docs read for the site.
 *
 * Builds on `resolveDraftQuery`, and adds two constraints of its own:
 *
 * - The public-only filter for every identity that is not a signed-in user,
 *   draft mode included. An anonymous read and a draft read by the tenant api
 *   key bypass access control, and with it the visibility rule, so a members
 *   doc would otherwise reach the tree, previous/next and the sitemap. A draft
 *   cookie outlives the editor's session, so draft mode alone proves nothing.
 * - The tenant being served, always: the docs index lists every doc it gets,
 *   so a user who belongs to several tenants must not get the others' docs.
 *
 * Without a tenant being served there is nothing to scope to, so `null`: the
 * caller reads nothing rather than every tenant's docs.
 */
export function docsReadQuery(
  runtime: PayloadRuntime,
  draft: boolean | undefined,
  where?: Where
): { overrideAccess: boolean; where: Where | undefined } | null {
  const tenant = runtime.tenantConfig?.tenant.id ?? runtime.payload.tenant?.id;
  if (tenant == null) {
    return null;
  }

  const constraints = [
    where,
    { tenant: { equals: tenant } },
    isUser(runtime.payload.authenticatedUser)
      ? undefined
      : publicVisibilityWhere
  ].filter((constraint): constraint is Where => Boolean(constraint));

  return resolveDraftQuery(
    runtime,
    draft,
    constraints.length > 1 ? { and: constraints } : constraints[0]
  );
}
