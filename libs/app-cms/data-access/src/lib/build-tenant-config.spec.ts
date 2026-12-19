import type {
  CustomThemeConfig,
  Tenant
} from '@codeware/shared/util/payload-types';
import { describe, expect, it } from 'vitest';

import { buildTenantConfig } from './build-tenant-config';

const tenant = { id: 1, name: 'Acme' } as Tenant;

const settings = (
  overrides: Partial<Parameters<typeof buildTenantConfig>[0]['settings']> = {}
) => ({
  appName: 'Acme',
  brandLabel: null,
  colorScheme: 'system' as const,
  chrome: 'outlined' as const,
  customThemeIds: [],
  defaultTheme: 'spotlight',
  defaultLocale: 'en' as const,
  icon: null,
  iconStyle: 'own' as const,
  landingPage: 1,
  themes: ['spotlight'],
  ...overrides
});

const customTheme = (slug: string): CustomThemeConfig => ({
  slug,
  name: slug,
  tokensLight: {},
  tokensDark: {}
});

describe('buildTenantConfig', () => {
  it('offers the built-in themes and the authored ones together', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: ['spotlight', 'codeware'] }),
      customThemes: [customTheme('ocean')],
      tenant
    });

    expect(config.themes).toEqual(['spotlight', 'codeware', 'ocean']);
  });

  // The site reads its licensed fonts from here, cms and headless alike
  it("keeps the workspace's licensed fonts on the tenant", () => {
    const config = buildTenantConfig({
      settings: settings(),
      customThemes: [],
      tenant: { ...tenant, restrictedFonts: ['nasalization'] }
    });

    expect(config.tenant.restrictedFonts).toEqual(['nasalization']);
  });

  // Site settings cannot store an authored name in `defaultTheme`'s enum, so a
  // custom-only site is the case that proves the resolution spans both lists
  it('lets a site offer only authored themes', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: [], defaultTheme: 'ocean' }),
      customThemes: [customTheme('ocean')],
      tenant
    });

    expect(config.themes).toEqual(['ocean']);
    expect(config.defaultTheme).toBe('ocean');
  });

  it('falls back when the site offers nothing at all', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: [], defaultTheme: '' }),
      customThemes: [],
      tenant
    });

    expect(config.themes).toEqual(['spotlight']);
    expect(config.defaultTheme).toBe('spotlight');
  });

  // A theme deselected long after it was made the default would otherwise put a
  // `data-theme` on the page matching no CSS scope
  it('clamps a default that is no longer offered', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: ['codeware'], defaultTheme: 'spotlight' }),
      customThemes: [],
      tenant
    });

    expect(config.defaultTheme).toBe('codeware');
  });

  it('clamps a default naming a deselected authored theme', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: ['spotlight'], defaultTheme: 'ocean' }),
      customThemes: [],
      tenant
    });

    expect(config.defaultTheme).toBe('spotlight');
  });

  it('keeps an authored default that is still offered', () => {
    const config = buildTenantConfig({
      settings: settings({ themes: ['spotlight'], defaultTheme: 'ocean' }),
      customThemes: [customTheme('ocean')],
      tenant
    });

    expect(config.defaultTheme).toBe('ocean');
  });

  it('passes the authored themes through for injection', () => {
    const ocean = customTheme('ocean');
    const config = buildTenantConfig({
      settings: settings(),
      customThemes: [ocean],
      tenant
    });

    expect(config.customThemes).toEqual([ocean]);
  });

  describe('locale', () => {
    const bilingual = (defaultLocale: 'en' | 'sv', locale?: 'en' | 'sv') =>
      buildTenantConfig({
        settings: settings({ defaultLocale }),
        customThemes: [],
        tenant: { ...tenant, supportedLocales: ['en', 'sv'] },
        locale
      });

    it('serves the default without a request', () => {
      expect(bilingual('en')).toMatchObject({
        locale: 'en',
        fallbackLocale: null,
        defaultLocale: 'en',
        locales: ['en', 'sv']
      });
    });

    it('serves a requested locale, falling back to the site default', () => {
      expect(bilingual('sv', 'en')).toMatchObject({
        locale: 'en',
        fallbackLocale: 'sv',
        defaultLocale: 'sv',
        locales: ['sv', 'en']
      });
    });

    it('serves the default for a locale the tenant does not support', () => {
      const config = buildTenantConfig({
        settings: settings(),
        customThemes: [],
        tenant: { ...tenant, supportedLocales: ['en'] },
        locale: 'sv'
      });

      expect(config).toMatchObject({
        locale: 'en',
        fallbackLocale: null,
        locales: ['en']
      });
    });
  });
});
