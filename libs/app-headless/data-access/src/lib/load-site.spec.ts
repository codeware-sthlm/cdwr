import { loadSiteData } from './load-site';
import type { TenantConfig } from './tenant-config';
import { testContext } from './test-context';

vi.mock('@codeware/shared/util/payload-api');

const failure = {
  ok: false,
  message: 'Unable to load application content. Please try again later.'
};

describe('loadSiteData', () => {
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {
      // silence
    });
  });

  afterEach(() => {
    error.mockRestore();
  });

  it('logs and returns a failure when the tenant has no config', async () => {
    await expect(loadSiteData(() => testContext())).resolves.toEqual(failure);
    expect(error).toHaveBeenCalledWith(
      'Failed to load site content:',
      expect.any(Error)
    );
  });

  it('reads the site content for the landing page in the tenant locale', async () => {
    const landingPage = { collection: 'pages', id: 7 };
    const loadSiteContent = vi.fn(async () => ({
      landingDoc: null,
      navigationTree: [],
      siteSettings: null
    }));
    const tenantConfig = {
      appName: 'Moon',
      landingPage,
      locale: 'sv',
      customThemes: [],
      themes: [],
      tenant: { domains: [] }
    } as unknown as TenantConfig;

    const site = await loadSiteData(() =>
      testContext({
        loadTenantConfig: async () => tenantConfig,
        loadSiteContent
      })
    );

    expect(site.ok).toBe(true);
    expect(loadSiteContent).toHaveBeenCalledWith(landingPage, 'sv');
  });

  describe("the workspace's licensed fonts", () => {
    const load = (tenant: Record<string, unknown>) =>
      loadSiteData(() =>
        testContext({
          env: {
            PAYLOAD_URL: 'http://cms.test',
            TENANT_ID: 'moon',
            FONT_ASSETS_BASE_URL: 'https://fonts.example.com/'
          } as never,
          loadTenantConfig: async () =>
            ({
              appName: 'Moon',
              landingPage: { collection: 'pages', id: 7 },
              locale: 'en',
              customThemes: [
                {
                  slug: 'brand',
                  name: 'Brand',
                  tokensLight: { '--core-font-heading': 'Nasalization' },
                  tokensDark: {}
                }
              ],
              themes: ['brand'],
              tenant: { domains: [], ...tenant }
            }) as unknown as TenantConfig
        })
      );

    it('embeds a face the tenant is granted', async () => {
      const site = await load({ restrictedFonts: ['nasalization'] });

      expect(site.ok && site.site.fontFaceCss).toContain(
        'font-family:Nasalization;'
      );
    });

    it.each([{}, { restrictedFonts: null }, { restrictedFonts: [] }])(
      'embeds nothing for %p',
      async (tenant) => {
        const site = await load(tenant);

        expect(site.ok && site.site.fontFaceCss).toBe('');
      }
    );
  });

  it('logs and returns a failure when the context cannot be built', async () => {
    const boom = new Error('no env');

    await expect(
      loadSiteData(() => {
        throw boom;
      })
    ).resolves.toEqual(failure);
    expect(error).toHaveBeenCalledWith('Failed to load site content:', boom);
  });
});
