import { getEnv } from '@codeware/app-cms/feature/env-loader';
import type { Tenant } from '@codeware/shared/util/payload-types';
import { adoptableDomains } from '@codeware/shared/util/payload-utils';
import type { Payload } from 'payload';

import { HEADLESS_PREVIEW_ORIGINS } from './csp';

/**
 * Every origin a tenant's headless app answers on, which the host admin's
 * live preview may frame.
 *
 * @param tenants - The tenants with their slug and domain rows
 */
export const headlessOrigins = (
  tenants: Array<Pick<Tenant, 'slug' | 'domains'>>
): Array<string> => [
  ...new Set(
    tenants.flatMap(({ slug, domains }) =>
      slug ? adoptableDomains(domains, `cdwr-headless-${slug}`).origins : []
    )
  )
];

/**
 * Let the host admin frame the headless origins its live preview opens.
 *
 * Read once at boot, so a headless domain added later is framed after the
 * next host restart. A failed lookup leaves the admin's `frame-src` as it was:
 * live preview of a headless tenant is then refused by the browser, nothing
 * else changes.
 */
export const collectHeadlessPreviewOrigins = async (
  payload: Payload
): Promise<void> => {
  if (getEnv().APP_MODE.type !== 'host') {
    return;
  }

  try {
    const { docs } = await payload.find({
      collection: 'tenants',
      depth: 0,
      limit: 0,
      pagination: false,
      overrideAccess: true,
      select: { slug: true, domains: true }
    });

    const origins = headlessOrigins(docs);
    process.env[HEADLESS_PREVIEW_ORIGINS] = origins.join(' ');

    payload.logger.info(
      origins.length
        ? `[livePreview] Framing headless ${origins.join(', ')}`
        : '[livePreview] No headless domain to frame'
    );
  } catch (error) {
    payload.logger.error(
      `[livePreview] Could not collect the headless origins: ${String(error)}`
    );
  }
};
