// @vitest-environment node
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { fakePayload } from '@codeware/shared/util/testing/payload';
import { vi } from 'vitest';

import { HEADLESS_PREVIEW_ORIGINS } from './csp';
import {
  collectHeadlessPreviewOrigins,
  headlessOrigins
} from './headless-preview-origins';

vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));

const domain = (hostname: string, app: string, isPrimary = false) => ({
  hostname,
  app,
  isPrimary,
  certificate: { isConfigured: true }
});

const tenants = [
  {
    slug: 'moon',
    domains: [
      domain('admin.moon.se', 'cdwr-cms-moon', true),
      domain('www.moon.se', 'cdwr-headless-moon'),
      domain('moon.se', 'cdwr-headless-moon', true)
    ]
  },
  { slug: 'sun', domains: [domain('sun.se', 'cdwr-headless-moon')] },
  { slug: 'mars', domains: null }
];

describe('headlessOrigins', () => {
  it("should list every tenant's headless origins, primary first", () => {
    expect(headlessOrigins(tenants)).toEqual([
      'https://moon.se',
      'https://www.moon.se'
    ]);
  });
});

describe('collectHeadlessPreviewOrigins', () => {
  const find = vi.fn();
  const logger = { info: vi.fn(), error: vi.fn() };
  const payload = fakePayload({ find, logger });

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env[HEADLESS_PREVIEW_ORIGINS];
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'host' }
    } as unknown as ReturnType<typeof getEnv>);
  });

  it('should hand the origins to the proxy through the env', async () => {
    find.mockResolvedValue({ docs: tenants });

    await collectHeadlessPreviewOrigins(payload);

    expect(process.env[HEADLESS_PREVIEW_ORIGINS]).toBe(
      'https://moon.se https://www.moon.se'
    );
    expect(logger.info).toHaveBeenCalledWith(
      '[livePreview] Framing headless https://moon.se, https://www.moon.se'
    );
  });

  it('should do nothing in tenant mode', async () => {
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);

    await collectHeadlessPreviewOrigins(payload);

    expect(find).not.toHaveBeenCalled();
    expect(process.env[HEADLESS_PREVIEW_ORIGINS]).toBeUndefined();
  });

  it('should log and keep booting when the lookup fails', async () => {
    find.mockRejectedValue(new Error('db down'));

    await expect(collectHeadlessPreviewOrigins(payload)).resolves.toBe(
      undefined
    );
    expect(logger.error).toHaveBeenCalled();
    expect(process.env[HEADLESS_PREVIEW_ORIGINS]).toBeUndefined();
  });
});
