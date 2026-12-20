import { hasVerifiedSecondFactor } from '@codeware/app-cms/util/access';
import { DOC_MEDIA_PREFIX } from '@codeware/app-cms/util/definitions';
import type { Access, Where } from 'payload';

/** Media the docs import did not upload. `not_like` is a contains match */
const notDocImage: Where = { filename: { not_like: DOC_MEDIA_PREFIX } };

/**
 * Narrow media access to files other than doc images for a signed-in identity
 * whose session has not passed the second factor.
 *
 * Doc images belong to members docs, which a password alone never opens, so a
 * diagram must not reach that session through the media api or its file url.
 * A request without a user is left alone: doc images are never `external`, so
 * it reads none of them anyway.
 *
 * @param access - The access control to narrow
 */
export const docImagesNeedSecondFactor =
  (access: Access): Access =>
  async (args) => {
    const result = await access(args);
    const { user } = args.req;

    if (!result || !user || hasVerifiedSecondFactor(user)) {
      return result;
    }

    return result === true ? notDocImage : { and: [result, notDocImage] };
  };
