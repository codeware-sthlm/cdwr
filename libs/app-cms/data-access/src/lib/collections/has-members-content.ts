import type { Tenant } from '@codeware/shared/util/payload-types';
import type { Payload, Where } from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

/** Collections that can carry a `visibility` field */
const GATED_COLLECTIONS = ['docs', 'pages', 'posts'] as const;

type GatedCollection = (typeof GATED_COLLECTIONS)[number];

type MembersContentOptions = {
  /** Count only these collections, such as `['docs']` for the docs alone */
  collections?: ReadonlyArray<GatedCollection>;
  /**
   * Count only published documents, for a caller that promises a member
   * something to read once signed in
   */
  published?: boolean;
};

/**
 * Whether this tenant has any members-only content at all.
 *
 * Used to decide whether a site offers a sign-in at all. A tenant that has
 * never gated anything shows nothing, so the feature stays invisible on the
 * sites that do not use it — and there is no setting to drift out of step with
 * the content.
 *
 * **This deliberately bypasses access control.** The public site renders as the
 * tenant api key, which by design cannot see members-only documents — asking it
 * to count them would always answer zero, on exactly the sites that have some.
 * The tenant constraint is therefore re-applied by hand, the same way
 * `resolveDraftQuery` does for draft previews. What escapes is a single
 * boolean, "this site has a member area", which is precisely what the sign-in
 * link announces anyway.
 *
 * Drafts count. A tenant part-way through building their member area still
 * wants members able to sign in, and only counting published documents would
 * make the link vanish the moment the last one was unpublished.
 *
 * @param runtime - Payload runtime for the tenant being served
 * @param options.collections - Count only these collections
 * @param options.published - Count only published documents
 * @returns `true` when at least one members-only document exists
 */
export async function hasMembersContent(
  runtime: PayloadRuntime,
  options: MembersContentOptions = {}
): Promise<boolean> {
  const { payload, tenantConfig } = runtime;

  // Without a tenant there is nothing to scope the count to, and an unscoped
  // count would answer for the whole platform
  if (!tenantConfig) {
    return false;
  }

  return tenantHasMembersContent(payload, tenantConfig.tenant.id, options);
}

/**
 * Whether the tenant has any members-only document, bypassing access control
 * like {@link hasMembersContent}, for callers that have no runtime.
 *
 * @param payload - Payload instance
 * @param tenantId - The tenant to count for
 * @param options.strict - Throw on a failed count instead of skipping it, for
 * callers whose answer is written down, such as a privacy draft
 * @param options.collections - Count only these collections
 * @param options.published - Count only published documents
 * @returns `true` when at least one members-only document exists
 */
export async function tenantHasMembersContent(
  payload: Payload,
  tenantId: Tenant['id'],
  {
    collections = GATED_COLLECTIONS,
    published,
    strict
  }: MembersContentOptions & { strict?: boolean } = {}
): Promise<boolean> {
  const where: Where = {
    and: [
      { tenant: { equals: tenantId } },
      { visibility: { equals: 'members' } },
      // A document saved before drafts existed has no `_status` and reads as
      // published, as in `resolveDraftQuery`
      ...(published
        ? [
            {
              or: [
                { _status: { equals: 'published' } },
                { _status: { exists: false } }
              ]
            }
          ]
        : [])
    ]
  };

  for (const collection of collections) {
    try {
      const { totalDocs } = await payload.count({
        collection,
        where,
        overrideAccess: true
      });

      if (totalDocs > 0) {
        return true;
      }
    } catch (error) {
      if (strict) {
        throw error;
      }
      // A failed count must not take the footer down with it
      continue;
    }
  }

  return false;
}
