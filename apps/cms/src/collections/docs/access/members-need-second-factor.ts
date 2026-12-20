import { hasVerifiedSecondFactor } from '@codeware/app-cms/util/access';
import { publicVisibilityWhere } from '@codeware/shared/util/payload-utils';
import type { Access, Where } from 'payload';

/** Public docs, as a version document nests them under `version` */
const publicVersionWhere: Where = {
  or: [
    { 'version.visibility': { equals: 'public' } },
    { 'version.visibility': { exists: false } }
  ]
};

/**
 * Narrow an access control to public docs for any identity whose session has
 * not passed the second factor.
 *
 * Members docs hold infrastructure detail, so a password alone opens none of
 * them, for a member or an editor, on the site, in search, through the api or
 * in the admin. A tenant key and a visitor read public docs only already; the
 * filter is repeated for them so the rule never depends on what it wraps.
 *
 * @param access - The access control to narrow
 * @param options.versions - Narrow version documents, which nest the doc
 *   under `version`
 */
export const membersNeedSecondFactor =
  (access: Access, { versions = false }: { versions?: boolean } = {}): Access =>
  async (args) => {
    const result = await access(args);
    const { user } = args.req;

    if (!result || hasVerifiedSecondFactor(user)) {
      return result;
    }

    const publicOnly = versions ? publicVersionWhere : publicVisibilityWhere;

    return result === true ? publicOnly : { and: [result, publicOnly] };
  };
