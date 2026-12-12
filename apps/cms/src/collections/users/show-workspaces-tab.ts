import { getId, getUserTenantIDs, hasRole } from '@codeware/app-cms/util/misc';
import type { User } from '@codeware/shared/util/payload-types';
import type { Condition } from 'payload';

/**
 * Condition function to determine whether the Workspaces tab should be shown in the admin UI for a user document.
 */
export const showWorkspacesTab: Condition<User> = (
  data,
  _,
  { operation, user }
) => {
  // System users editing: always show (for system user documents, hide is handled by role check)
  if (hasRole(user, 'system-user')) {
    // But hide for system-user documents as they don't have tenants
    return data?.role !== 'system-user';
  }

  // No workspaces means a new user only while creating one
  if (!data?.tenants?.length) {
    if (operation === 'create') {
      return true;
    }
    // A hidden tab's fields are left out of the form, so an existing user
    // whose tab was hidden on load has no `tenants` at all: it stays hidden,
    // and the save keeps the stored workspaces
    if (data?.tenants === undefined) {
      return false;
    }
    // Rows emptied in the form: an admin keeps the tab to add one back
    return getUserTenantIDs(user, 'admin').length > 0;
  }

  // For tenant admins: only show if they are admin of ALL tenants in this user
  const userAdminTenantIds = getUserTenantIDs(user, 'admin');
  const docTenantIds = data.tenants.map((t) => getId(t.tenant)).filter(Boolean);

  // Show tab only if user is admin of all tenants
  return docTenantIds.every((id) => userAdminTenantIds.includes(id));
};
