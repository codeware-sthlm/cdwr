import type {
  CustomThemeConfig,
  Tenant,
  TenantRuntimeConfig
} from '@codeware/shared/util/payload-types';
import type { TypedLocale } from 'payload';

import {
  FALLBACK_THEME,
  type getGeneralSiteSettings
} from './collections/get-general-site-settings';

type SiteSettings = NonNullable<
  Awaited<ReturnType<typeof getGeneralSiteSettings>>
>;

/**
 * Assemble the runtime config a tenant site renders from.
 *
 * Both the local bootstrap and the `tenant-config` endpoint answer with this
 * shape, and a field added to one but not the other is invisible until an
 * external client renders differently from the site it mirrors — so they build
 * it here rather than each on their own.
 *
 * @param settings - Site settings, already normalised by `getGeneralSiteSettings`
 * @param customThemes - The tenant's authored themes, if any
 * @param tenant - The authenticated tenant
 * @param locale - The locale the request asks for; one the site doesn't serve
 * is ignored and the default is served
 */
export function buildTenantConfig({
  settings,
  customThemes,
  tenant,
  locale
}: {
  settings: SiteSettings;
  customThemes: Array<CustomThemeConfig>;
  tenant: Tenant;
  locale?: TypedLocale | null;
}): TenantRuntimeConfig {
  // Settings saved before these fields existed read back empty, and a stale
  // default may name a theme since deselected. Resolved here rather than in
  // `getGeneralSiteSettings` because a site may offer only authored themes, and that
  // list is not visible from the settings document alone.
  const offered = [...settings.themes, ...customThemes.map(({ slug }) => slug)];
  const themes = offered.length ? offered : [FALLBACK_THEME];

  // The default is validated against the supported locales on save, but an
  // older setting may predate that — it is served whatever the list says
  const defaultLocale = settings.defaultLocale;
  const locales = [
    defaultLocale,
    ...(tenant.supportedLocales ?? []).filter((code) => code !== defaultLocale)
  ];
  const served = locale && locales.includes(locale) ? locale : defaultLocale;

  return {
    appName: settings.appName,
    brandLabel: settings.brandLabel,
    icon: settings.icon,
    iconStyle: settings.iconStyle,
    locale: served,
    // Payload would fall back to the platform's default, not the site's
    fallbackLocale: served === defaultLocale ? null : defaultLocale,
    defaultLocale,
    locales,
    landingPage: { collection: 'pages', id: settings.landingPage },
    tenant,
    themes,
    customThemes,
    defaultTheme: themes.includes(settings.defaultTheme)
      ? settings.defaultTheme
      : themes[0],
    colorScheme: settings.colorScheme,
    chrome: settings.chrome
  };
}
