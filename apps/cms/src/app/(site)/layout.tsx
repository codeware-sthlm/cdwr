import {
  FALLBACK_THEME,
  getFooter,
  getNavigationTree,
  getSignupPolicy,
  getTenantContext,
  hasMembersContent,
  isShowcase
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { isUser } from '@codeware/app-cms/util/misc';
import {
  THEME_COOKIE,
  customThemeCss,
  resolveTheme,
  siteFontFaceCss,
  themeLabel
} from '@codeware/shared/theme';
import { RenderLayout } from '@codeware/shared/ui/cms-renderer';
import type { TenantIconConfig } from '@codeware/shared/util/payload-types';
import {
  DEFAULT_OG_IMAGE_PATH,
  ogLocale,
  siteOrigin,
  siteUploadUrl
} from '@codeware/shared/util/payload-utils';
import { statsScript } from '@codeware/shared/util/umami';
import { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { permanentRedirect, redirect } from 'next/navigation';

import './site.css';
import { getAppInfo } from '../../app-info';
import { DemoBanner } from '../../components/demo-banner';
import { demoBannerProps } from '../../components/demo-banner-copy';
import { payloadRuntime } from '../../security/payload-runtime';
import { NONCE_HEADER } from '../../utils/csp';
import {
  MEMBER_LOGIN_PATH,
  MEMBER_LOGOUT_SUBMIT_PATH
} from '../../utils/member-login';
import { localeRedirect } from '../../utils/site-locale';

import { Providers } from './providers';

/**
 * The tenant's mark as the site shows it. An uploaded one is on the primary
 * domain, so it is cut to its path and loads from the visitor's own origin.
 */
const siteIcon = (
  icon: TenantIconConfig | null | undefined
): TenantIconConfig | null =>
  icon?.source === 'upload'
    ? { ...icon, fileUrl: siteUploadUrl(icon.fileUrl, '') }
    : (icon ?? null);

export default async function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const tenantContext = await getTenantContext();

  // Redirect to admin panel if no tenant context (admin-only deployment)
  if (!tenantContext) {
    redirect('/admin');
  }

  // Get authenticated payload instance
  const runtime = await payloadRuntime({ asVisitor: true });

  // A prefix this site doesn't serve under goes to the page's one address
  const headerList = await headers();
  if (runtime.tenantConfig) {
    const target = localeRedirect({
      pathname: headerList.get('x-pathname') ?? '/',
      search: headerList.get('x-search') ?? '',
      served: runtime.tenantConfig.locale,
      defaultLocale: runtime.tenantConfig.defaultLocale
    });
    if (target?.permanent) {
      permanentRedirect(target.to);
    }
    if (target) {
      redirect(target.to);
    }
  }

  const demo = demoBannerProps(runtime.tenantConfig);

  // Fetch navigation and footer with proper access control and tenant scoping
  const navigationTree = await getNavigationTree(runtime);
  const footer = await getFooter(runtime, navigationTree);

  // The sign-in slot appears only on a site that gates something — a signed-in
  // member always needs it, so they can sign out again
  const member = isUser(runtime.payload.authenticatedUser)
    ? runtime.payload.authenticatedUser
    : null;
  const session =
    member || (await hasMembersContent(runtime))
      ? {
          name: member?.name ?? null,
          loginPath: MEMBER_LOGIN_PATH,
          logoutPath: MEMBER_LOGOUT_SUBMIT_PATH
        }
      : undefined;

  // What a tour signup form has to disclose; the same for every tour
  const signupPolicy = await getSignupPolicy(runtime);

  // Parsed once and shared — `getEnv()` revalidates `process.env` on every call
  const env = getEnv();

  // Set by the proxy for the inline theme script
  const nonce = headerList.get(NONCE_HEADER) ?? undefined;

  // Cookieless statistics, first-party through /stats; off without both settings
  const stats = statsScript({
    umamiUrl: env.UMAMI_URL,
    websiteId: runtime.tenantConfig?.tenant.statsWebsiteId,
    nonce
  });

  // Theme is resolved server-side so the first paint is already correct.
  // A tenant without theme settings falls back to what sites rendered before
  // the setting existed (getGeneralSiteSettings normalises that).
  const themes = runtime.tenantConfig?.themes ?? [FALLBACK_THEME];
  const defaultTheme = runtime.tenantConfig?.defaultTheme ?? FALLBACK_THEME;
  const theme = resolveTheme(
    (await cookies()).get(THEME_COOKIE)?.value,
    themes,
    defaultTheme
  );

  // Authored themes are not in the CSS bundle, so their tokens come with them
  const customThemes = runtime.tenantConfig?.customThemes ?? [];
  const customCss = customThemeCss(customThemes);

  // A licensed face may only be embedded on a site Codeware owns or controls,
  // so the entitlement belongs to the workspace being served rather than to
  // whoever chose the font. No tenant config means no grant.
  const fontFaces = siteFontFaceCss(
    themes,
    customThemes,
    runtime.tenantConfig?.tenant.restrictedFonts,
    env.FONT_ASSETS_BASE_URL
  );
  const customLabels = new Map(
    customThemes.map(({ slug, name }) => [slug, name])
  );

  // The renderer takes labels with the values so it never shows a raw slug,
  // and stays free of a closed list it would have to know about
  const themeChoices = themes.map((value) => ({
    value,
    label: customLabels.get(value) ?? themeLabel(value)
  }));

  return (
    // The site's own language, so a screen reader and a translator hear it
    // right; Next writes the charset and viewport tags itself
    <html
      lang={runtime.tenantConfig?.locale ?? 'en'}
      data-theme={theme}
      suppressHydrationWarning
    >
      <head>
        {/*
          Tenant-authored tokens. `customThemeCss` whitelists every name and
          value it writes, so the result holds no `<`, `>` or `&` and is safe
          as a text child — no dangerouslySetInnerHTML needed.
        */}
        {fontFaces && <style>{fontFaces}</style>}
        {customCss && <style>{customCss}</style>}
        {stats && <script defer {...stats.tracker} />}
        {stats && <script defer {...stats.recorder} />}
      </head>
      <body>
        <Providers
          appInfo={getAppInfo(env)}
          brandLabel={runtime.tenantConfig?.brandLabel ?? null}
          iconConfig={siteIcon(runtime.tenantConfig?.icon)}
          iconStyle={runtime.tenantConfig?.iconStyle ?? 'own'}
          humanCheckSiteKey={env.HUMAN_CHECK?.siteKey ?? null}
          locale={runtime.tenantConfig?.locale ?? 'en'}
          nonce={nonce}
          signupPolicy={signupPolicy}
          chrome={runtime.tenantConfig?.chrome ?? 'outlined'}
          colorScheme={runtime.tenantConfig?.colorScheme ?? 'system'}
          defaultLocale={runtime.tenantConfig?.defaultLocale ?? 'en'}
          locales={runtime.tenantConfig?.locales ?? ['en']}
          theme={theme}
          themes={themeChoices}
        >
          <RenderLayout
            banner={demo && <DemoBanner {...demo} />}
            footer={footer}
            navigationTree={navigationTree}
            session={session}
          >
            {children}
          </RenderLayout>
        </Providers>
      </body>
    </html>
  );
}

/**
 * The tab and the bookmark in the tenant's own name and mark.
 *
 * An SVG mark is served as the favicon as it is, since browsers take one, with
 * PNGs drawn from it for those that want a bitmap and for a home screen. An
 * uploaded mark is used as uploaded. Without one the app's default stays.
 */
export async function generateMetadata(): Promise<Metadata> {
  const runtime = await payloadRuntime({ asVisitor: true });
  const config = runtime.tenantConfig;
  const icon = siteIcon(config?.icon);
  const headerList = await headers();

  return {
    // Resolves a relative upload URL, such as a page's sharing image
    metadataBase: siteOrigin(
      headerList.get('host'),
      headerList.get('x-forwarded-proto')
    ),
    // A page names itself; the site follows it
    title: {
      default: config?.appName ?? 'Codeware CMS',
      template: `%s · ${config?.appName ?? 'Codeware CMS'}`
    },
    // For a page stating no Open Graph of its own
    openGraph: {
      type: 'website',
      siteName: config?.appName ?? 'Codeware CMS',
      ...(ogLocale(config?.locale) && { locale: ogLocale(config?.locale) }),
      images: [{ url: DEFAULT_OG_IMAGE_PATH }]
    },
    twitter: { card: 'summary_large_image' },
    // A demo site is not to be listed. This writes the meta tag only, so
    // robots.txt must keep the site crawlable for a crawler to see it
    ...(isShowcase(config) && { robots: { index: false, follow: false } }),
    ...(icon?.source === 'svg' && {
      icons: {
        icon: [
          { url: '/site-icon.svg', type: 'image/svg+xml' },
          { url: '/site-icon.png', type: 'image/png', sizes: '32x32' }
        ],
        apple: [
          { url: '/site-apple-icon.png', type: 'image/png', sizes: '180x180' }
        ]
      }
    }),
    ...(icon?.source === 'upload' && {
      icons: { icon: icon.fileUrl, apple: icon.fileUrl }
    })
  };
}
