import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import { canEditIn } from '@codeware/app-cms/util/misc';
import type { Tenant } from '@codeware/shared/util/payload-types';
import { adoptableDomains } from '@codeware/shared/util/payload-utils';
import { createPreviewToken } from '@codeware/shared/util/signature';
import type { PayloadRequest } from 'payload';

/**
 * Whether the host admin opens a headless tenant's live preview at all.
 *
 * Off until headless reads the token, loads the draft from `/api/preview-doc`
 * and lets the host admin frame it (COD-842): until then the frame would be
 * refused, or show the published page as if it were the draft.
 */
export const HEADLESS_LIVE_PREVIEW = false;

/** Collections live preview opens, with the path prefix each renders under. */
const prefixes: Record<string, string> = {
  pages: '',
  posts: '/posts',
  tours: '/tours'
};

type Args = {
  collection: string | undefined;
  data: Record<string, unknown>;
  locale: string;
  req: Pick<PayloadRequest, 'payload' | 'user'>;
};

/**
 * The live preview url of a document whose tenant is served by `headless`,
 * for the host admin.
 *
 * Mints a preview token for that one document and points at the tenant's
 * headless origin, which reads the draft back through `/api/preview-doc`.
 * Only an editor of the document's tenant who has completed the second factor
 * gets one, so the token is never more than the admin already shows them.
 *
 * @returns The url, or `null` when the tenant has no headless domain or the
 * user may not preview it, which leaves live preview off as before
 */
export const headlessPreviewUrl = async ({
  collection,
  data,
  locale,
  req
}: Args): Promise<string | null> => {
  const { APP_MODE } = getEnv();
  const { payload, user } = req;

  const prefix = collection === undefined ? undefined : prefixes[collection];
  const tenantId =
    typeof data.tenant === 'object' && data.tenant !== null
      ? (data.tenant as Tenant).id
      : data.tenant;

  if (
    APP_MODE.type !== 'host' ||
    prefix === undefined ||
    !collection ||
    typeof data.slug !== 'string' ||
    !data.slug ||
    (typeof data.id !== 'number' && typeof data.id !== 'string') ||
    typeof tenantId !== 'number' ||
    !canEditIn(user, tenantId) ||
    isSecondFactorPending(user)
  ) {
    return null;
  }

  try {
    const tenant = (await payload.findByID({
      collection: 'tenants',
      id: tenantId,
      depth: 0,
      disableErrors: true
    })) as Tenant | null;

    if (!tenant?.slug) {
      return null;
    }

    // The headless app's own domain; an unmarked one still serves the site
    const { primary, origins } = adoptableDomains(
      tenant.domains,
      `cdwr-headless-${tenant.slug}`
    );
    const origin = primary ?? origins[0];
    if (!origin) {
      return null;
    }

    const token = createPreviewToken({
      payload: {
        tenant: tenant.slug,
        collection,
        id: String(data.id),
        locale,
        origin: new URL(payload.config.serverURL).origin
      },
      secret: APP_MODE.signatureSecrets[0]
    });

    const url = new URL(`${prefix}/${data.slug}`, origin);
    url.searchParams.set('locale', locale);
    url.searchParams.set('preview', token);
    return url.toString();
  } catch (error) {
    payload.logger.error(
      `[livePreview] No headless preview url for ${collection} ${String(data.id)}: ${String(error)}`
    );
    return null;
  }
};
