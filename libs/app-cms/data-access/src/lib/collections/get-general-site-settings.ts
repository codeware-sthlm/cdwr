import type {
  SiteSettingsGeneral,
  TenantIconConfig
} from '@codeware/shared/util/payload-types';
import type { TypedLocale } from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

import type { QuerySingleOptions } from './types';

/** What tenant sites rendered before the theme setting existed. */
export const FALLBACK_THEME = 'spotlight';

type Response = {
  appName: string;
  /** Text shown next to the icon in the header, if any */
  brandLabel: string | null;
  /** How the header and its controls are drawn */
  chrome: SiteSettingsGeneral['chrome'];
  /** Light/dark: `system` lets the visitor choose, otherwise it is locked */
  colorScheme: SiteSettingsGeneral['colorScheme'];
  /** Theme rendered before the visitor picks one, as stored */
  defaultTheme: string;
  defaultLocale: TypedLocale;
  icon: TenantIconConfig | null;
  /** How the site icon is coloured in the header and footer */
  iconStyle: NonNullable<SiteSettingsGeneral['iconStyle']>;
  landingPage: number;
  /**
   * Built-in themes this site offers, as stored. May be empty when the site
   * offers only authored themes — `buildTenantConfig` resolves the two lists
   * together, since neither is the whole picture on its own.
   */
  themes: Array<string>;
  /** Ids of the tenant-authored themes this site offers; their tokens are fetched separately. */
  customThemeIds: Array<number>;
};

/**
 * Fetch the General tab of the caller's own site settings, resolved for rendering.
 *
 * **Kept at depth 0** so relationship fields (landingPage, etc.) are returned as
 * IDs and are not subject to the authenticated user's collection-level access.
 *
 * Site settings are typically a singleton collection, so this returns
 * the first (and usually only) document.
 *
 * Returns null if settings are not found or the user doesn't have access.
 *
 * This function respects access control when `authenticatedUser` is present.
 *
 * @param runtime - Authenticated Payload runtime instance
 * @returns Site settings or null
 */
export async function getGeneralSiteSettings(
  runtime: PayloadRuntime,
  options: Pick<QuerySingleOptions, 'locale'> = {}
): Promise<Response | null> {
  const { payload, tenantConfig } = runtime;
  const { locale } = options;
  const overrideAccess = payload.authenticatedUser === null;

  const result = await payload.find({
    collection: 'site-settings',
    depth: 0,
    limit: 1,
    locale: locale ?? tenantConfig?.locale,
    fallbackLocale: tenantConfig?.fallbackLocale ?? undefined,
    overrideAccess,
    user: payload.authenticatedUser,
    disableErrors: true
  });

  if (!result.totalDocs) {
    return null;
  }
  const {
    general: {
      appName,
      brandLabel,
      chrome,
      colorScheme,
      customThemes,
      defaultTheme,
      defaultLocale,
      icon,
      iconStyle,
      landingPage,
      themes
    }
  } = result.docs[0];

  // Resolve icon — SVG is inline; upload needs a media URL lookup
  let resolvedIcon: TenantIconConfig | null = null;
  switch (icon?.source) {
    case 'svg':
      {
        if (icon.svgCode) {
          resolvedIcon = { source: 'svg', svgCode: icon.svgCode };
        }
      }
      break;
    case 'upload': {
      const fileId = typeof icon.file === 'number' ? icon.file : null;
      if (fileId) {
        try {
          const media = await payload.findByID({
            collection: 'media',
            id: fileId,
            depth: 0
          });
          if (media?.url) {
            resolvedIcon = { source: 'upload', fileUrl: media.url };
          }
        } catch {
          // Non-fatal: icon URL unavailable, proceed without it
        }
      }
    }
  }

  // Depth 0, so a relationship comes back as an id
  const customThemeIds = (customThemes ?? [])
    .map((entry) => (typeof entry === 'number' ? entry : entry?.id))
    .filter((id): id is number => typeof id === 'number');

  return {
    appName,
    brandLabel: brandLabel?.trim() || null,
    chrome: chrome ?? 'outlined',
    colorScheme: colorScheme ?? 'system',
    customThemeIds,
    defaultTheme,
    defaultLocale,
    icon: resolvedIcon,
    iconStyle: iconStyle ?? 'own',
    landingPage: typeof landingPage === 'number' ? landingPage : landingPage.id,
    themes: themes ?? []
  };
}
