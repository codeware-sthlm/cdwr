import type { Env } from '@codeware/app-headless/util/env-schema';
import {
  findLandingDoc,
  getNavigationTree,
  getSiteSettings
} from '@codeware/shared/util/payload-api';

import { createSiteContentLoader } from './site-content';
import type { TenantConfig } from './tenant-config';

vi.mock('@codeware/shared/util/payload-api');

const env = { PAYLOAD_URL: 'http://cms.test', TENANT_ID: 'moon' } as Env;
const landingPage = {
  collection: 'pages',
  id: 1
} as TenantConfig['landingPage'];

describe('createSiteContentLoader', () => {
  beforeEach(() => {
    vi.mocked(findLandingDoc).mockResolvedValue(null);
    vi.mocked(getNavigationTree).mockResolvedValue([]);
    vi.mocked(getSiteSettings).mockResolvedValue(null);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('makes one read of each for concurrent requests', async () => {
    const load = createSiteContentLoader(() => env);

    await Promise.all(
      Array.from({ length: 20 }, () => load(landingPage, 'en'))
    );
    await load(landingPage, 'en');

    expect(findLandingDoc).toHaveBeenCalledOnce();
    expect(getNavigationTree).toHaveBeenCalledOnce();
    expect(getSiteSettings).toHaveBeenCalledOnce();
  });

  it('reads in the locale asked for', async () => {
    const load = createSiteContentLoader(() => env);

    await load(landingPage, 'en');
    await load(landingPage, 'sv');

    expect(getNavigationTree).toHaveBeenCalledTimes(2);
    expect(getNavigationTree).toHaveBeenLastCalledWith(
      expect.objectContaining({ locale: 'sv' })
    );
  });

  it('reads again for another landing page', async () => {
    const load = createSiteContentLoader(() => env);

    await load(landingPage, 'en');
    await load({ ...landingPage, id: 2 }, 'en');

    expect(findLandingDoc).toHaveBeenCalledTimes(2);
  });

  it('reads again after a failure', async () => {
    const load = createSiteContentLoader(() => env);
    vi.mocked(getSiteSettings).mockRejectedValueOnce(new Error('down'));

    await expect(load(landingPage, 'en')).rejects.toThrow('down');
    await load(landingPage, 'en');

    expect(getSiteSettings).toHaveBeenCalledTimes(2);
  });

  it('reads again once the result is 30 seconds old', async () => {
    vi.useFakeTimers();
    try {
      const load = createSiteContentLoader(() => env);

      await load(landingPage, 'en');
      vi.advanceTimersByTime(30_001);
      await load(landingPage, 'en');

      expect(getNavigationTree).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
