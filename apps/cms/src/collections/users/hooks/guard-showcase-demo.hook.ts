import { customT } from '@codeware/app-cms/util/i18n';
import type { User } from '@codeware/shared/util/payload-types';
import { isShowcaseDemoEmail } from '@codeware/shared/util/pure';
import {
  APIError,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeOperationHook
} from 'payload';

/**
 * A showcase's demo login is shared by every visitor, so only the platform's
 * nightly renewal (`showcaseDemo` in the context) may change its email,
 * password, second factor, name or description, or give another user its
 * email. Otherwise one visitor could lock the rest out for the day, or
 * rewrite the profile every other visitor sees.
 *
 * Keyed on the context rather than on a missing user: payload-totp saves an
 * enrolment with no user on the request.
 */
export const guardShowcaseDemoHook: CollectionBeforeChangeHook<User> = ({
  context,
  data,
  operation,
  originalDoc,
  req
}) => {
  if (context?.['showcaseDemo'] || !data) {
    return data;
  }

  const refuse = () => {
    throw new APIError(customT(req.t)('authentication:demoLoginLocked'), 403);
  };

  const newEmail = typeof data.email === 'string' ? data.email : undefined;
  const takesDemoEmail =
    newEmail !== undefined &&
    isShowcaseDemoEmail(newEmail) &&
    newEmail.trim().toLowerCase() !== originalDoc?.email?.trim().toLowerCase();

  if (takesDemoEmail) {
    refuse();
  }

  if (operation !== 'update' || !isShowcaseDemoEmail(originalDoc?.email)) {
    return data;
  }

  const changesEmail = newEmail !== undefined && !isShowcaseDemoEmail(newEmail);
  const changesPassword = typeof data.password === 'string' && !!data.password;
  const enrolsTotp = typeof data.totpSecret === 'string' && !!data.totpSecret;
  // Field access already strips these from anyone's update; this covers a
  // write with `overrideAccess`. Resending the stored value is no change
  const changesProfile = (['name', 'description'] as const).some(
    (key) =>
      data[key] !== undefined &&
      (data[key] ?? '') !== (originalDoc?.[key] ?? '')
  );

  if (changesEmail || changesPassword || enrolsTotp || changesProfile) {
    refuse();
  }

  return data;
};

/**
 * A password reset writes straight to the database and runs no
 * `beforeChange`, so a demo login is refused its reset mail instead
 */
export const guardShowcaseDemoOperationHook: CollectionBeforeOperationHook<
  'users'
> = ({ args, operation, req }) => {
  const email = (args as { data?: { email?: unknown } }).data?.email;
  if (operation === 'forgotPassword' && isShowcaseDemoEmail(email)) {
    throw new APIError(customT(req.t)('authentication:demoLoginLocked'), 403);
  }
  return args;
};

/** Only the platform, with no user on the request, deletes a demo login */
export const guardShowcaseDemoDeleteHook: CollectionBeforeDeleteHook = async ({
  id,
  req
}) => {
  if (!req.user) {
    return;
  }

  const doc = await req.payload.findByID({
    collection: 'users',
    id,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
    req
  });

  if (isShowcaseDemoEmail(doc?.email)) {
    throw new APIError(customT(req.t)('authentication:demoLoginLocked'), 403);
  }
};
