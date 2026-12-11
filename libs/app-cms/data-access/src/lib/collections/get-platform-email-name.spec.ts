import type { BasePayload } from 'payload';
import { describe, expect, it, vi } from 'vitest';

import { getPlatformEmailName } from './get-platform-email-name';

const fakePayload = (find: ReturnType<typeof vi.fn>) => {
  const warn = vi.fn();
  const payload = { find, logger: { warn } } as unknown as BasePayload;
  return { payload, warn };
};

describe('getPlatformEmailName', () => {
  it('returns the name', async () => {
    const find = vi.fn().mockResolvedValue({
      docs: [{ emailName: 'Codeware CMS' }]
    });
    const { payload } = fakePayload(find);

    expect(await getPlatformEmailName(payload)).toBe('Codeware CMS');
  });

  it('trims the name', async () => {
    const find = vi.fn().mockResolvedValue({
      docs: [{ emailName: '  Codeware CMS \n' }]
    });
    const { payload } = fakePayload(find);

    expect(await getPlatformEmailName(payload)).toBe('Codeware CMS');
  });

  it.each([[''], ['   ']])('returns null for %j', async (emailName) => {
    const find = vi.fn().mockResolvedValue({ docs: [{ emailName }] });
    const { payload } = fakePayload(find);

    expect(await getPlatformEmailName(payload)).toBeNull();
  });

  it('returns null when there is no row', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [] });
    const { payload } = fakePayload(find);

    expect(await getPlatformEmailName(payload)).toBeNull();
  });

  it('returns null and warns when the read throws', async () => {
    const find = vi.fn().mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    expect(await getPlatformEmailName(payload)).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      '[platformEmailName] Could not read platform settings, the email goes out without a name: connection lost'
    );
  });

  it('reads past access control, with the given request', async () => {
    const find = vi.fn().mockResolvedValue({
      docs: [{ emailName: 'Codeware CMS' }]
    });
    const { payload } = fakePayload(find);
    const req = { transactionID: 'tx-1' };

    await getPlatformEmailName(payload, { req });

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'platform-settings',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        select: { emailName: true },
        req
      })
    );
  });
});
