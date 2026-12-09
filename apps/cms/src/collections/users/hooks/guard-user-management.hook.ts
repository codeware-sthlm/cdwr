import { canManageOtherUser } from '@codeware/app-cms/util/access';
import { hasRole, isUser } from '@codeware/app-cms/util/misc';
import type { User } from '@codeware/shared/util/payload-types';
import {
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  Forbidden,
  type RequestContext
} from 'payload';

/** The platform's own writes, which act on users no one requested */
const isPlatformWrite = (context: RequestContext | undefined): boolean =>
  Boolean(
    context?.['seedAction'] ||
    context?.['signup'] ||
    context?.['statsAccountWrite'] ||
    context?.['idleCleanup'] ||
    context?.['showcaseDemo']
  );

/**
 * The same rule as the users' update access, per document: a bulk update is
 * let through by a query that can only ask for one shared workspace, so each
 * user it reaches is judged whole here. A user may always change themselves.
 */
export const guardUserManagementHook: CollectionBeforeChangeHook<User> = ({
  context,
  data,
  operation,
  originalDoc,
  req
}) => {
  const { user } = req;
  if (
    operation !== 'update' ||
    !isUser(user) ||
    hasRole(user, 'system-user') ||
    isPlatformWrite(context) ||
    originalDoc?.id === user.id
  ) {
    return data;
  }

  if (!canManageOtherUser(user, originalDoc)) {
    throw new Forbidden(req.t);
  }

  return data;
};

/** The delete side: nobody deletes themself, nor a user they don't manage */
export const guardUserManagementDeleteHook: CollectionBeforeDeleteHook =
  async ({ context, id, req }) => {
    const { user } = req;
    if (
      !isUser(user) ||
      hasRole(user, 'system-user') ||
      isPlatformWrite(context)
    ) {
      return;
    }

    const target = await req.payload.findByID({
      collection: 'users',
      id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
      req
    });

    if (target?.id === user.id || !canManageOtherUser(user, target)) {
      throw new Forbidden(req.t);
    }
  };
