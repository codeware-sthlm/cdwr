import type { BasePayload } from 'payload';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getShowcaseMailSink,
  resetShowcaseMailSinkCache
} from './get-showcase-mail-sink';

const fakePayload = (find: ReturnType<typeof vi.fn>) => {
  const warn = vi.fn();
  const payload = { find, logger: { warn } } as unknown as BasePayload;
  return { payload, warn };
};

const found = (showcaseMailSink?: string) =>
  vi.fn().mockResolvedValue({ docs: [{ showcaseMailSink }] });

describe('getShowcaseMailSink', () => {
  beforeEach(() => {
    resetShowcaseMailSinkCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the sink', async () => {
    const { payload } = fakePayload(found('sink@example.com'));

    expect(await getShowcaseMailSink(payload)).toBe('sink@example.com');
  });

  it('trims the sink', async () => {
    const { payload } = fakePayload(found('  sink@example.com \n'));

    expect(await getShowcaseMailSink(payload)).toBe('sink@example.com');
  });

  it.each([[''], ['   '], [undefined]])(
    'returns the default for %j',
    async (sink) => {
      const { payload } = fakePayload(found(sink));

      expect(await getShowcaseMailSink(payload)).toBe('showcase@codeware.se');
    }
  );

  it('returns the default when there is no row', async () => {
    const { payload } = fakePayload(vi.fn().mockResolvedValue({ docs: [] }));

    expect(await getShowcaseMailSink(payload)).toBe('showcase@codeware.se');
  });

  it('returns the default and warns when the read throws', async () => {
    const find = vi.fn().mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    expect(await getShowcaseMailSink(payload)).toBe('showcase@codeware.se');
    expect(warn).toHaveBeenCalledWith(
      '[showcaseMailSink] Could not read platform settings, the email goes to showcase@codeware.se: connection lost'
    );
  });

  it('reads past access control, outside any transaction', async () => {
    const find = found('sink@example.com');
    const { payload } = fakePayload(find);

    await getShowcaseMailSink(payload);

    expect(find).toHaveBeenCalledWith({
      collection: 'platform-settings',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { showcaseMailSink: true }
    });
  });

  it('serves a repeated read from the cache', async () => {
    const find = found('sink@example.com');
    const { payload } = fakePayload(find);

    await getShowcaseMailSink(payload);
    expect(await getShowcaseMailSink(payload)).toBe('sink@example.com');

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('reads again once the cache expires', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({
        docs: [{ showcaseMailSink: 'old@example.com' }]
      })
      .mockResolvedValue({ docs: [{ showcaseMailSink: 'new@example.com' }] });
    const { payload } = fakePayload(find);

    await getShowcaseMailSink(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getShowcaseMailSink(payload)).toBe('new@example.com');
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('shares a read in flight', async () => {
    const find = found('sink@example.com');
    const { payload } = fakePayload(find);

    await Promise.all([
      getShowcaseMailSink(payload),
      getShowcaseMailSink(payload)
    ]);

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('falls back to the last sink read when a later read throws', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({
        docs: [{ showcaseMailSink: 'sink@example.com' }]
      })
      .mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    await getShowcaseMailSink(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getShowcaseMailSink(payload)).toBe('sink@example.com');
    expect(warn).toHaveBeenCalledWith(
      '[showcaseMailSink] Could not read platform settings, the email goes to sink@example.com: connection lost'
    );
  });

  it('keeps the newer sink when an older read settles last', async () => {
    vi.useFakeTimers();
    let settleOld: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleOld = resolve)))
      .mockResolvedValueOnce({
        docs: [{ showcaseMailSink: 'new@example.com' }]
      })
      .mockRejectedValue(new Error('connection lost'));
    const { payload } = fakePayload(find);

    const old = getShowcaseMailSink(payload);
    vi.advanceTimersByTime(30_001);
    await getShowcaseMailSink(payload);
    settleOld({ docs: [{ showcaseMailSink: 'old@example.com' }] });
    await old;
    vi.advanceTimersByTime(30_001);

    expect(await getShowcaseMailSink(payload)).toBe('new@example.com');
  });

  it('does not cache a failed read', async () => {
    const find = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValue({ docs: [{ showcaseMailSink: 'sink@example.com' }] });
    const { payload } = fakePayload(find);

    await getShowcaseMailSink(payload);

    expect(await getShowcaseMailSink(payload)).toBe('sink@example.com');
    expect(find).toHaveBeenCalledTimes(2);
  });
});
