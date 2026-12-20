import {
  isSecondFactorPending,
  isTotpSetupPending
} from '@codeware/app-cms/util/access';
import { getUserTenantIDs, isUser } from '@codeware/app-cms/util/misc';
import type { Tenant, UserAny } from '@codeware/shared/util/payload-types';

/**
 * What a visitor who can read no docs is asked to do: `signed-out` to sign in,
 * `code` to enter the second factor their session still owes
 */
export type DocsSignInState = 'signed-out' | 'code';

/**
 * Whether the docs ask the visitor to sign in instead of showing a 404, for a
 * visitor whose docs index is empty.
 *
 * Only on a tenant with members docs: without them signing in reveals nothing,
 * so the 404 is the truth. A member of this tenant who still owes the code is
 * asked for it. A member who is fully signed in and still reads nothing keeps
 * the 404, as signing in again would change nothing.
 *
 * A member who has yet to set up an authenticator has no code to give, so they
 * are sent to the password form, which tells them to set it up.
 *
 * A session of another workspace is no different from none, the same as
 * `getAuthenticatedPayload` treats it.
 *
 * @param user - The raw session user, a pending second factor included
 * @param tenantId - The tenant being served
 * @param hasMembersDocs - Whether the tenant has any members doc
 */
export const docsSignInState = (
  user: UserAny | null,
  tenantId: Tenant['id'],
  hasMembersDocs: boolean
): DocsSignInState | null => {
  if (!hasMembersDocs) {
    return null;
  }

  if (isUser(user) && getUserTenantIDs(user).includes(tenantId)) {
    if (!isSecondFactorPending(user)) {
      return null;
    }
    return isTotpSetupPending(user) ? 'signed-out' : 'code';
  }

  return 'signed-out';
};
