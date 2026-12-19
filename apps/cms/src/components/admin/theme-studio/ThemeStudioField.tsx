import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { ThemeStudioField as ThemeStudioFieldClient } from '@codeware/app-cms/ui/fields/theme-studio/ThemeStudioField.client';
import { getId } from '@codeware/app-cms/util/misc';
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
    // The grant is hidden from editors, who still open the studio; reading it
    // here only decides what the preview may draw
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
  readOnly
}) => (
  <ThemeStudioFieldClient
    field={clientField}
    path={path}
    readOnly={readOnly}
    // Public already: the same base every site's font faces point at
    fontAssetsBaseUrl={getEnv().FONT_ASSETS_BASE_URL}
    grantedFonts={await readGrant(payload, getId(data?.['tenant']))}
  />
);

export default ThemeStudioField;
