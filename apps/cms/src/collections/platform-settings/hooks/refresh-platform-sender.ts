import { resetPlatformSenderCache } from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  formatPlatformSender,
  recordMailSender
} from '@codeware/app-cms/util/email';
import type { CollectionAfterChangeHook } from 'payload';

/**
 * Apply a sender change at once on this app: forget the cached sender and
 * update the desk's mail row. Tenant apps keep their own row until their next
 * boot, their sends follow within the cache's 30 s.
 */
export const refreshPlatformSender: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  req: { payload }
}) => {
  resetPlatformSenderCache();

  if (
    doc.emailAddress === previousDoc?.emailAddress &&
    doc.emailName === previousDoc?.emailName
  ) {
    return doc;
  }

  try {
    await recordMailSender(
      payload,
      formatPlatformSender(
        {
          address: doc.emailAddress?.trim() || null,
          name: doc.emailName?.trim() || null
        },
        getEnv().APP_NAME
      )
    );
  } catch (err) {
    payload.logger.warn({
      err,
      msg: '[platformSender] Could not record the changed sender'
    });
  }

  return doc;
};
