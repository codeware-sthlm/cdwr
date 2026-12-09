import { canManageOtherUser } from '@codeware/app-cms/util/access';
import {
  canEdit,
  getUserTenantIDs,
  hasRole
} from '@codeware/app-cms/util/misc';
import type { User } from '@codeware/shared/util/payload-types';
import type { Access, Where } from 'payload';

/**
 * Who may change or delete a user: a system user anyone, and a workspace admin
 * a user who belongs only to workspaces they admin (`canManageOtherUser`).
 * Everyone else only themselves, as `selfRule` says.
 *
 * A single document is read and judged whole. Without an id (the list, a bulk
 * operation) the answer is a query for the users that share a workspace the
 * requester admins; `guardUserManagementHook` then judges each of them whole,
 * since a query can't say "every membership".
 *
 * @param selfRule - Whether the requester may do this to their own account
 */
export const adminAccessToAllDocTenants =
  (selfRule: 'allowSelf' | 'denySelf'): Access<User> =>
  async ({ id, req }) => {
    const { user } = req;
    if (!canEdit(user)) {
      return false;
    }

    if (hasRole(user, 'system-user')) {
      return true;
    }

    if (id !== undefined) {
      if (String(id) === String(user.id)) {
        return selfRule === 'allowSelf';
      }
      const target = await req.payload.findByID({
        collection: 'users',
        id,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
        req
      });
      // A missing user is left to the operation, which answers 404
      return target === null || canManageOtherUser(user, target);
    }

    const adminTenantIds = getUserTenantIDs(user, 'admin');
    const self: Where = { id: { equals: user.id } };
    const others: Where = {
      and: [
        { role: { equals: 'user' } },
        { 'tenants.tenant': { in: adminTenantIds } },
        { id: { not_equals: user.id } }
      ]
    };

    if (!adminTenantIds.length) {
      return selfRule === 'allowSelf' ? self : false;
    }
    return selfRule === 'allowSelf' ? { or: [self, others] } : others;
  };
