// @vitest-environment node
import { resetPlatformSenderCache } from '@codeware/app-cms/data-access';
import { recordMailSender } from '@codeware/app-cms/util/email';
import { vi } from 'vitest';

import { refreshPlatformSender } from './refresh-platform-sender';

vi.mock('@codeware/app-cms/data-access', () => ({
  resetPlatformSenderCache: vi.fn()
}));
vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: () => ({ APP_NAME: 'Cdwr' })
}));
vi.mock('@codeware/app-cms/util/email', () => ({
  formatPlatformSender: (
    sender: { address: string | null; name: string | null },
    fallbackName: string
  ) => `${sender.name ?? fallbackName} <${sender.address ?? 'default'}>`,
  recordMailSender: vi.fn()
}));

const logger = { warn: vi.fn() };

const run = (doc: object, previousDoc: object) =>
  refreshPlatformSender({
    doc,
    previousDoc,
    req: { payload: { logger } }
  } as unknown as Parameters<typeof refreshPlatformSender>[0]);

describe('refreshPlatformSender', () => {
  beforeEach(() => vi.clearAllMocks());

  it('resets the cache but records nothing when the sender is unchanged', async () => {
    const doc = { emailName: 'Moon', emailAddress: 'a@moon.se', other: 1 };

    await run(doc, { ...doc, other: 2 });

    expect(resetPlatformSenderCache).toHaveBeenCalledTimes(1);
    expect(recordMailSender).not.toHaveBeenCalled();
  });

  it('records the formatted sender when the address changed', async () => {
    await run(
      { emailName: 'Moon', emailAddress: ' a@moon.se ' },
      { emailName: 'Moon', emailAddress: null }
    );

    expect(resetPlatformSenderCache).toHaveBeenCalledTimes(1);
    expect(recordMailSender).toHaveBeenCalledWith(
      expect.anything(),
      'Moon <a@moon.se>'
    );
  });

  it('falls back to the app name when the name changed to empty', async () => {
    await run(
      { emailName: ' ', emailAddress: null },
      { emailName: 'Moon', emailAddress: null }
    );

    expect(recordMailSender).toHaveBeenCalledWith(
      expect.anything(),
      'Cdwr <default>'
    );
  });

  it('logs a failing record instead of throwing', async () => {
    vi.mocked(recordMailSender).mockRejectedValue(new Error('down'));

    await expect(
      run({ emailName: 'New' }, { emailName: 'Old' })
    ).resolves.toBeDefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});
