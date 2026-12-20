import { readTenant } from '@codeware/app-cms/data-access';
import { headers } from 'next/headers';
import type { PayloadRequest, TypedUser } from 'payload';

import {
  firstSiteTenantId,
  workspaceHasPages
} from '../../../security/first-site-tenant';

export type FirstSiteState =
  | { kind: 'available'; tenantName: string }
  | { kind: 'has-pages' }
  | { kind: 'unavailable' };

/** Whether the signed-in user of an admin view is offered the guide */
export async function getFirstSiteState(
  req: PayloadRequest,
  user: TypedUser | null | undefined
): Promise<FirstSiteState> {
  const { payload } = req;
  const tenantId = await firstSiteTenantId(payload, await headers(), user);
  if (tenantId === null) {
    return { kind: 'unavailable' };
  }

  if (await workspaceHasPages(payload, tenantId)) {
    return { kind: 'has-pages' };
  }

  const tenant = await readTenant(req, tenantId, {
    overrideAccess: true,
    select: { name: true }
  });
  if (!tenant) {
    return { kind: 'unavailable' };
  }

  return { kind: 'available', tenantName: tenant.name };
}
