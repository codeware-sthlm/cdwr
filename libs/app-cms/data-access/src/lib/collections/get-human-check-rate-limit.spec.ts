import type { BasePayload } from 'payload';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  HUMAN_CHECK_RATE_LIMIT_DEFAULT,
  getHumanCheckRateLimit,
  resetHumanCheckRateLimitCache
} from './get-human-check-rate-limit';

const fakePayload = (find: ReturnType<typeof vi.fn>) => {
  const warn = vi.fn();
  const payload = { find, logger: { warn } } as unknown as BasePayload;
  return { payload, warn };
};

const found = (humanCheckRateLimit?: number | null) =>
  vi.fn().mockResolvedValue({ docs: [{ humanCheckRateLimit }] });

describe('getHumanCheckRateLimit', () => {
  beforeEach(() => {
    resetHumanCheckRateLimitCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults to 60', () => {
    expect(HUMAN_CHECK_RATE_LIMIT_DEFAULT).toBe(60);
  });

  it('returns the limit', async () => {
    const { payload } = fakePayload(found(1000));

    expect(await getHumanCheckRateLimit(payload)).toBe(1000);
  });

  it.each([[null], [undefined], [0], [-5], [2.5], [Number.NaN]])(
    'returns the default for the value %j',
    async (value) => {
      const { payload } = fakePayload(found(value));

      expect(await getHumanCheckRateLimit(payload)).toBe(60);
    }
  );

  it('returns the default when there is no row', async () => {
    const { payload } = fakePayload(vi.fn().mockResolvedValue({ docs: [] }));

    expect(await getHumanCheckRateLimit(payload)).toBe(60);
  });

  it('returns the default and warns when the read throws', async () => {
    const find = vi.fn().mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    expect(await getHumanCheckRateLimit(payload)).toBe(60);
    expect(warn).toHaveBeenCalledWith(
      '[humanCheckRateLimit] Could not read platform settings, the limit is 60: connection lost'
    );
  });

  it('reads past access control, outside any transaction', async () => {
    const find = found(100);
    const { payload } = fakePayload(find);

    await getHumanCheckRateLimit(payload);

    expect(find).toHaveBeenCalledWith({
      collection: 'platform-settings',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { humanCheckRateLimit: true }
    });
  });

  it('serves a repeated read from the cache', async () => {
    const find = found(100);
    const { payload } = fakePayload(find);

    await getHumanCheckRateLimit(payload);

    expect(await getHumanCheckRateLimit(payload)).toBe(100);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('reads again once the cache expires', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({ docs: [{ humanCheckRateLimit: 100 }] })
      .mockResolvedValue({ docs: [{ humanCheckRateLimit: 200 }] });
    const { payload } = fakePayload(find);

    await getHumanCheckRateLimit(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getHumanCheckRateLimit(payload)).toBe(200);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('shares a read in flight', async () => {
    const find = found(100);
    const { payload } = fakePayload(find);

    await Promise.all([
      getHumanCheckRateLimit(payload),
      getHumanCheckRateLimit(payload)
    ]);

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('falls back to the last limit read when a later read throws', async () => {
    vi.useFakeTimers();
    const find = vi
      .fn()
      .mockResolvedValueOnce({ docs: [{ humanCheckRateLimit: 100 }] })
      .mockRejectedValue(new Error('connection lost'));
    const { payload, warn } = fakePayload(find);

    await getHumanCheckRateLimit(payload);
    vi.advanceTimersByTime(30_001);

    expect(await getHumanCheckRateLimit(payload)).toBe(100);
    expect(warn).toHaveBeenCalledWith(
      '[humanCheckRateLimit] Could not read platform settings, the limit is 100: connection lost'
    );
  });

  it('keeps the newer limit when an older read settles last', async () => {
    vi.useFakeTimers();
    let settleOld: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleOld = resolve)))
      .mockResolvedValueOnce({ docs: [{ humanCheckRateLimit: 200 }] })
      .mockRejectedValue(new Error('connection lost'));
    const { payload } = fakePayload(find);

    const old = getHumanCheckRateLimit(payload);
    vi.advanceTimersByTime(30_001);
    await getHumanCheckRateLimit(payload);
    settleOld({ docs: [{ humanCheckRateLimit: 100 }] });
    await old;
    vi.advanceTimersByTime(30_001);

    expect(await getHumanCheckRateLimit(payload)).toBe(200);
  });

  it('never falls back to a read from before a reset', async () => {
    let settleOld: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleOld = resolve)))
      .mockRejectedValue(new Error('connection lost'));
    const { payload } = fakePayload(find);

    const old = getHumanCheckRateLimit(payload);
    resetHumanCheckRateLimitCache();
    settleOld({ docs: [{ humanCheckRateLimit: 100 }] });
    await old;

    expect(await getHumanCheckRateLimit(payload)).toBe(60);
  });

  it('does not cache a failed read', async () => {
    const find = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValue({ docs: [{ humanCheckRateLimit: 100 }] });
    const { payload } = fakePayload(find);

    await getHumanCheckRateLimit(payload);

    expect(await getHumanCheckRateLimit(payload)).toBe(100);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('reads again after a reset', async () => {
    const find = vi
      .fn()
      .mockResolvedValueOnce({ docs: [{ humanCheckRateLimit: 100 }] })
      .mockResolvedValue({ docs: [{ humanCheckRateLimit: 200 }] });
    const { payload } = fakePayload(find);

    await getHumanCheckRateLimit(payload);
    resetHumanCheckRateLimitCache();

    expect(await getHumanCheckRateLimit(payload)).toBe(200);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('keeps the newer limit when an older read settles last after a reset', async () => {
    let settleSlow: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settleSlow = resolve)))
      .mockResolvedValueOnce({ docs: [{ humanCheckRateLimit: 200 }] });
    const { payload } = fakePayload(find);

    const slow = getHumanCheckRateLimit(payload);
    resetHumanCheckRateLimitCache();
    await getHumanCheckRateLimit(payload);
    settleSlow({ docs: [{ humanCheckRateLimit: 100 }] });
    await slow;

    expect(await getHumanCheckRateLimit(payload)).toBe(200);
    expect(find).toHaveBeenCalledTimes(2);
  });
});
