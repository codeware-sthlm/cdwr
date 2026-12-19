import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { ThemeStudioField as ThemeStudioFieldClient } from '@codeware/app-cms/ui/fields/theme-studio/ThemeStudioField.client';
import { getId, hasRole } from '@codeware/app-cms/util/misc';
import type { JSONFieldServerComponent, Payload } from 'payload';
import React from 'react';

/**
 * The licensed faces the theme's workspace may embed: the same grant its site
 * renders with. A theme with no workspace yet, or a failed read, gets none.
 */
const readGrant = async (
  payload: Payload,
  tenantId: number | string | null | undefined
): Promise<ReadonlyArray<string> | null> => {
  if (!tenantId) {
    return null;
  }

  try {
    // Only decides what the preview may draw
    const tenant = await payload.findByID({
      collection: 'tenants',
      id: tenantId,
      depth: 0,
      overrideAccess: true,
      select: { restrictedFonts: true }
    });

    return tenant.restrictedFonts ?? null;
  } catch (error) {
    payload.logger.error({
      err: error,
      msg: `[ThemeStudioField] Could not read the licensed fonts of workspace ${tenantId}`
    });
    return null;
  }
};

/**
 * Opens the theme studio with the grant of the workspace the theme belongs
 * to. Server-side, since client props are fixed when the config is built and
 * the grant differs per workspace.
 */
const ThemeStudioField: JSONFieldServerComponent = async ({
  clientField,
  data,
  path,
  payload,
  readOnly,
  user
}) => (
  <ThemeStudioFieldClient
    field={clientField}
    path={path}
    readOnly={readOnly}
    // Public already: the same base every site's font faces point at
    fontAssetsBaseUrl={getEnv().FONT_ASSETS_BASE_URL}
    // The props reach the browser, and the grant is hidden from editors; they
    // can't choose a licensed face anyway
    grantedFonts={
      hasRole(user ?? null, 'system-user')
        ? await readGrant(payload, getId(data?.['tenant']))
        : null
    }
  />
);

export default ThemeStudioField;
