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
