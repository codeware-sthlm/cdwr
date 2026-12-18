import type { BasePayload } from 'payload';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getPlatformSender,
  resetPlatformSenderCache
} from './get-platform-sender';

const fakePayload = (find: ReturnType<typeof vi.fn>) => {
  const warn = vi.fn();
  const payload = { find, logger: { warn } } as unknown as BasePayload;
  return { payload, warn };
};

const found = (emailAddress?: string | null, emailName?: string) =>
  vi.fn().mockResolvedValue({ docs: [{ emailAddress, emailName }] });

const none = { address: null, name: null };

describe('getPlatformSender', () => {
  beforeEach(() => {
    resetPlatformSenderCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the address and name', async () => {
    const { payload } = fakePayload(found('cms@example.com', 'Codeware CMS'));

    expect(await getPlatformSender(payload)).toEqual({
      address: 'cms@example.com',
      name: 'Codeware CMS'
    });
  });

  it('trims the address and name', async () => {
    const { payload } = fakePayload(
      found('  cms@example.com \n', '  Codeware CMS \n')
    );

    expect(await getPlatformSender(payload)).toEqual({
      address: 'cms@example.com',
      name: 'Codeware CMS'
    });
  });

  it.each([[''], ['   '], [undefined], [null]])(
    'returns null for the address %j',
    async (address) => {
      const { payload } = fakePayload(found(address, 'Codeware CMS'));

      expect(await getPlatformSender(payload)).toEqual({
        address: null,
        name: 'Codeware CMS'
      });
    }
  );

  it.each([[''], ['   '], [undefined]])(
    'returns null for the name %j',
    async (name) => {
      const { payload } = fakePayload(found('cms@example.com', name));

      expect(await getPlatformSender(payload)).toEqual({
        address: 'cms@example.com',
        name: null
      });
    }
  );

  it('returns null for both when there is no row', async () => {
    const { payload } = fakePayload(vi.fn().mockResolvedValue({ docs: [] }));

    expect(await getPlatformSender(payload)).toEqual(none);
  });

  it('returns null for both and warns when the read throws', async () => {
    const find = vi.fn().mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    expect(await getPlatformSender(payload)).toEqual(none);
    expect(warn).toHaveBeenCalledWith(
      '[platformSender] Could not read platform settings, the email goes out from the default address: connection lost'
    );
  });

  it('reads past access control, outside any transaction', async () => {
    const find = found('cms@example.com', 'Codeware CMS');
    const { payload } = fakePayload(find);

    await getPlatformSender(payload);

    expect(find).toHaveBeenCalledWith({
      collection: 'platform-settings',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { emailName: true, emailAddress: true }
    });
  });

  it('serves a repeated read from the cache', async () => {
    const find = found('cms@example.com', 'Codeware CMS');
    const { payload } = fakePayload(find);

    await getPlatformSender(payload);
    expect(await getPlatformSender(payload)).toEqual({
      address: 'cms@example.com',
      name: 'Codeware CMS'
    });

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('reads again once the cache expires', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({
        docs: [{ emailAddress: 'old@example.com', emailName: 'Old' }]
      })
      .mockResolvedValue({
        docs: [{ emailAddress: 'new@example.com', emailName: 'New' }]
      });
    const { payload } = fakePayload(find);

    await getPlatformSender(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getPlatformSender(payload)).toEqual({
      address: 'new@example.com',
      name: 'New'
    });
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('shares a read in flight', async () => {
    const find = found('cms@example.com', 'Codeware CMS');
    const { payload } = fakePayload(find);

    await Promise.all([getPlatformSender(payload), getPlatformSender(payload)]);

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('falls back to the last sender read when a later read throws', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({
        docs: [{ emailAddress: 'cms@example.com', emailName: 'Codeware CMS' }]
      })
      .mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    await getPlatformSender(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getPlatformSender(payload)).toEqual({
      address: 'cms@example.com',
      name: 'Codeware CMS'
    });
    expect(warn).toHaveBeenCalledWith(
      '[platformSender] Could not read platform settings, the email goes out from cms@example.com: connection lost'
    );
  });

  it('keeps the newer sender when an older read settles last', async () => {
    vi.useFakeTimers();
    let settleOld: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleOld = resolve)))
      .mockResolvedValueOnce({
        docs: [{ emailAddress: 'new@example.com', emailName: 'New' }]
      })
      .mockRejectedValue(new Error('connection lost'));
    const { payload } = fakePayload(find);

    const old = getPlatformSender(payload);
    vi.advanceTimersByTime(30_001);
    await getPlatformSender(payload);
    settleOld({
      docs: [{ emailAddress: 'old@example.com', emailName: 'Old' }]
    });
    await old;
    vi.advanceTimersByTime(30_001);

    expect(await getPlatformSender(payload)).toEqual({
      address: 'new@example.com',
      name: 'New'
    });
  });

  it('keeps the newer sender when an older read settles last after a reset', async () => {
    let settleSlow: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleSlow = resolve)))
      .mockResolvedValueOnce({
        docs: [{ emailAddress: 'fast@example.com', emailName: 'Fast' }]
      });
    const { payload } = fakePayload(find);

    const slow = getPlatformSender(payload);
    resetPlatformSenderCache();
    await getPlatformSender(payload);
    settleSlow({
      docs: [{ emailAddress: 'slow@example.com', emailName: 'Slow' }]
    });
    await slow;

    expect(await getPlatformSender(payload)).toEqual({
      address: 'fast@example.com',
      name: 'Fast'
    });
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failed read', async () => {
    const find = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValue({
        docs: [{ emailAddress: 'cms@example.com', emailName: 'Codeware CMS' }]
      });
    const { payload } = fakePayload(find);

    await getPlatformSender(payload);

    expect(await getPlatformSender(payload)).toEqual({
      address: 'cms@example.com',
      name: 'Codeware CMS'
    });
    expect(find).toHaveBeenCalledTimes(2);
  });
});
