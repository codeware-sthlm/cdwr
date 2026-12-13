'use client';

import { THEME_COOKIE, THEME_COOKIE_MAX_AGE } from '@codeware/shared/theme';
import {
  PayloadProvider,
  type PayloadValue
} from '@codeware/shared/ui/cms-renderer';
import type {
  FormSubmitResponse,
  TourSignupResponse
} from '@codeware/shared/ui/cms-renderer';
import {
  LOCALE_NAMES,
  type SupportedLocale,
  localizePath as localizeSitePath,
  splitLocalePath
} from '@codeware/shared/util/i18n';
import type {
  FormSubmission,
  SiteSettingsGeneral
} from '@codeware/shared/util/payload-types';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ThemeProvider as NextThemesProvider } from 'next-themes';
import { useTheme } from 'next-themes';
import { useCallback, useMemo } from 'react';

type ProvidersProps = {
  children: React.ReactNode;
  /** Light/dark policy from site settings, not the current state */
  colorScheme: SiteSettingsGeneral['colorScheme'];
  /** How the header and its controls are drawn */
  chrome: PayloadValue['chrome'];
  /** The locale this page is served in */
  locale: SupportedLocale;
  /** The locale served without a path prefix */
  defaultLocale: SupportedLocale;
  /** Every locale the site is served in, the default first */
  locales: SupportedLocale[];
  /** Content Security Policy nonce for the pre-paint theme script */
  nonce: string | undefined;
} & Pick<
  PayloadValue,
  | 'appInfo'
  | 'brandLabel'
  | 'humanCheckSiteKey'
  | 'iconConfig'
  | 'iconStyle'
  | 'signupPolicy'
  | 'theme'
  | 'themes'
>;

/**
 * Combines all client-side providers needed for the CMS site.
 * Wraps children with ThemeProvider and PayloadProvider.
 */
export function Providers({
  children,
  appInfo,
  brandLabel,
  chrome,
  colorScheme,
  defaultLocale,
  humanCheckSiteKey,
  iconConfig,
  iconStyle,
  locale,
  locales,
  nonce,
  signupPolicy,
  theme,
  themes
}: ProvidersProps) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      // A locked site never leaves its scheme; next-themes handles this
      // natively, so no switch has to be suppressed downstream
      forcedTheme={colorScheme === 'system' ? undefined : colorScheme}
      nonce={nonce}
      // The script sets the scheme before the first paint, which only the
      // server's copy can do. A page drawn in the browser, such as a 404,
      // creates it there, where it never runs and React warns; as data it is
      // left alone, and the provider applies the scheme once mounted
      scriptProps={
        typeof window === 'undefined' ? undefined : { type: 'application/json' }
      }
    >
      <PayloadProviderInner
        appInfo={appInfo}
        brandLabel={brandLabel}
        chrome={chrome}
        colorScheme={colorScheme}
        defaultLocale={defaultLocale}
        humanCheckSiteKey={humanCheckSiteKey}
        iconConfig={iconConfig}
        iconStyle={iconStyle}
        locale={locale}
        locales={locales}
        signupPolicy={signupPolicy}
        theme={theme}
        themes={themes}
      >
        {children}
      </PayloadProviderInner>
    </NextThemesProvider>
  );
}

function PayloadProviderInner({
  children,
  appInfo,
  brandLabel,
  chrome,
  colorScheme: colorSchemePolicy,
  defaultLocale,
  humanCheckSiteKey,
  iconConfig,
  iconStyle,
  locale,
  locales,
  signupPolicy,
  theme,
  themes
}: Omit<ProvidersProps, 'nonce'>) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    theme: colorScheme,
    resolvedTheme: resolvedColorScheme,
    setTheme: setColorScheme
  } = useTheme();

  const localizePath = useCallback(
    (path: string) => localizeSitePath(path, locale, defaultLocale),
    [locale, defaultLocale]
  );

  // The page's path without its language. Taken apart rather than trusted:
  // whether Next reports the address or the proxy's rewrite of it, the
  // result is the same, so links and the active item agree either way
  const bare = splitLocalePath(pathname).path;

  // The same page in every language, query string kept
  const query = searchParams.toString();
  const languages = useMemo(() => {
    return locales.map((code) => ({
      code,
      label: LOCALE_NAMES[code],
      href: `${localizeSitePath(bare, code, defaultLocale)}${query ? `?${query}` : ''}`,
      current: code === locale
    }));
  }, [bare, query, locales, locale, defaultLocale]);

  return (
    <PayloadProvider
      value={{
        appInfo,
        brandLabel,
        // Compared with the navigation's unprefixed urls
        getCurrentPath: () => bare,
        getSearchParam: (name) => searchParams.get(name),
        humanCheckSiteKey,
        iconConfig,
        iconStyle,
        languages,
        locale,
        localizePath,
        navigate: (path, newTab) => {
          if (newTab || path.startsWith('http')) {
            window.open(path, '_blank');
          } else {
            router.push(path);
          }
        },
        // The site and Payload are one app, so paths the renderer builds stay
        // on whichever domain the visitor used rather than a fixed host
        payloadUrl: '',
        setColorScheme: (colorScheme) => setColorScheme(colorScheme),
        // The server picks the theme from this cookie, so persist it before
        // refreshing — otherwise the re-render returns the previous theme
        setTheme: (next) => {
          document.cookie = `${THEME_COOKIE}=${encodeURIComponent(next)}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
          router.refresh();
        },
        signupPolicy,
        submitForm: async (data): Promise<FormSubmitResponse> => {
          try {
            const response = await fetch('/api/form-submissions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data)
            });

            if (!response.ok) {
              const errorData = await response.json();
              throw new Error(errorData.message || 'Form submission failed');
            }

            const result = await response.json();

            // API route returns minimal data: { success: true, id: string }
            // Convert to expected FormSubmission shape for compatibility
            return {
              success: true,
              data: {
                id: result.id,
                form: data.form,
                submissionData: data.submissionData,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              } as FormSubmission
            };
          } catch (error) {
            return {
              success: false,
              data: {
                error: error instanceof Error ? error.message : 'Unknown error'
              }
            };
          }
        },
        submitTourSignup: async (data): Promise<TourSignupResponse> => {
          try {
            const response = await fetch('/api/tour-signups', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data)
            });

            const result = await response.json();

            if (!response.ok) {
              throw new Error(result.message || 'Tour signup failed');
            }

            // The status comes from the server: a signup for a full tour lands
            // on the waiting list, and the form says so rather than guessing
            return {
              success: true,
              data: { id: result.id, status: result.status }
            };
          } catch (error) {
            return {
              success: false,
              data: {
                error: error instanceof Error ? error.message : 'Unknown error'
              }
            };
          }
        },
        chrome,
        colorScheme: (colorScheme as 'light' | 'dark' | 'system') ?? 'system',
        lockedColorScheme:
          colorSchemePolicy === 'system' ? null : colorSchemePolicy,
        resolvedColorScheme: resolvedColorScheme as 'light' | 'dark',
        theme,
        themes
      }}
    >
      {children}
    </PayloadProvider>
  );
}
