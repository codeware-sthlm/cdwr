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
 * A request without a user never gets a doc image's file either, even one an
 * earlier import left `external`; any other file is left to `external`.
 *
 * @param access - The access control to narrow
 */
export const docImagesNeedSecondFactor =
  (access: Access): Access =>
  async (args) => {
    const result = await access(args);
    const { user } = args.req;

    if (!user) {
      const filename = (args.data as { filename?: unknown } | undefined)
        ?.filename;
      return typeof filename === 'string' &&
        filename.startsWith(DOC_MEDIA_PREFIX)
        ? false
        : result;
    }

    if (!result || hasVerifiedSecondFactor(user)) {
      return result;
    }

    return result === true ? notDocImage : { and: [result, notDocImage] };
  };
