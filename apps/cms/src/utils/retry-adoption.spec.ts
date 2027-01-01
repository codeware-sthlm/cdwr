// @vitest-environment node
import { vi } from 'vitest';

import { reportAdoptionStillFailing } from './report-adoption';
import { DONE, type Outcome, adoptWithRetry } from './retry-adoption';

vi.mock('./report-adoption', () => ({
  reportAdoptionStillFailing: vi.fn()
}));

const KEY = Symbol.for('codeware.cms.adoptionRetries');
const held = globalThis as { [KEY]?: Set<string> };

const MINUTE = 60_000;

const skipped = (retry: 'schema-not-ready' | 'lookup-failed'): Outcome => ({
  retry,
  error: new Error(retry)
});

describe('adoptWithRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(reportAdoptionStillFailing).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete held[KEY];
  });

  const run = async (
    outcomes: Outcome[],
    fallback: Outcome = skipped('schema-not-ready'),
    adoption: 'tenant' | 'platform' = 'tenant'
  ) => {
    const adoptOnce = vi.fn(async () => outcomes.shift() ?? fallback);
    await adoptWithRetry(adoption, adoptOnce);
    return adoptOnce;
  };

  it('does not retry when the first attempt is done', async () => {
    const adoptOnce = await run([DONE]);

    await vi.advanceTimersByTimeAsync(30 * MINUTE);

    expect(adoptOnce).toHaveBeenCalledTimes(1);
    expect(reportAdoptionStillFailing).not.toHaveBeenCalled();
  });

  it('reports nothing for the first skip', async () => {
    await run([]);

    expect(reportAdoptionStillFailing).not.toHaveBeenCalled();
  });

  it('stops on done', async () => {
    const adoptOnce = await run([skipped('schema-not-ready'), DONE]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(adoptOnce).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(adoptOnce).toHaveBeenCalledTimes(2);
    expect(reportAdoptionStillFailing).not.toHaveBeenCalled();
  });

  it('retries every 30 s before 10 minutes', async () => {
    const adoptOnce = await run([]);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(adoptOnce).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(adoptOnce).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(9 * MINUTE + 30_000);
    expect(adoptOnce).toHaveBeenCalledTimes(21);
  });

  it('reports once at 10 minutes, with the last cause', async () => {
    await run([skipped('schema-not-ready')], skipped('lookup-failed'));

    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
    expect(reportAdoptionStillFailing).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(reportAdoptionStillFailing).toHaveBeenCalledTimes(1);
    expect(reportAdoptionStillFailing).toHaveBeenCalledWith(
      'tenant',
      'lookup-failed',
      expect.any(Error)
    );

    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(reportAdoptionStillFailing).toHaveBeenCalledTimes(1);
  });

  it('continues every 5 minutes after the report', async () => {
    const adoptOnce = await run([]);

    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(adoptOnce).toHaveBeenCalledTimes(21);

    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
    expect(adoptOnce).toHaveBeenCalledTimes(21);
    await vi.advanceTimersByTimeAsync(1);
    expect(adoptOnce).toHaveBeenCalledTimes(22);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(adoptOnce).toHaveBeenCalledTimes(24);
  });

  it('stops when done after the report', async () => {
    const adoptOnce = await run([]);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    adoptOnce.mockResolvedValue(DONE);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    const calls = adoptOnce.mock.calls.length;

    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(adoptOnce).toHaveBeenCalledTimes(calls);
    expect(reportAdoptionStillFailing).toHaveBeenCalledTimes(1);
  });

  it('treats a throwing attempt as lookup-failed', async () => {
    const adoptOnce = vi
      .fn<() => Promise<Outcome>>()
      .mockResolvedValueOnce(skipped('schema-not-ready'))
      .mockRejectedValue(new Error('boom'));
    await adoptWithRetry('tenant', adoptOnce);

    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(reportAdoptionStillFailing).toHaveBeenCalledWith(
      'tenant',
      'lookup-failed',
      expect.any(Error)
    );
  });

  it('starts no second chain for the same adoption', async () => {
    const first = await run([]);
    const second = await run([]);

    await vi.advanceTimersByTimeAsync(30_000);

    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps chains for different adoptions apart', async () => {
    const tenant = await run([], undefined, 'tenant');
    const platform = await run([], undefined, 'platform');

    await vi.advanceTimersByTimeAsync(30_000);

    expect(tenant).toHaveBeenCalledTimes(2);
    expect(platform).toHaveBeenCalledTimes(2);
  });
});
