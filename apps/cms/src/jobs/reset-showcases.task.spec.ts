import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type ShowcaseResetResult,
  resetShowcases
} from '@codeware/app-cms/feature/seed';
import * as Sentry from '@sentry/nextjs';
import type { BasePayload } from 'payload';

import { runShowcaseReset } from './reset-showcases.task';
import { SHOWCASE_RESET_MONITOR } from './showcase-reset-slot';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));

// The real seed lib is ESM-only
jest.mock('@codeware/app-cms/feature/seed', () => ({
  resetShowcases: jest.fn(),
  describeShowcaseReset: (result: { slug: string; status: string }) =>
    `${result.slug}: ${result.status}`
}));

jest.mock('@sentry/nextjs', () => ({
  withMonitor: jest.fn((_name: string, run: () => Promise<unknown>) => run())
}));

const IN_SLOT = new Date('2026-01-15T02:31:00Z');
const OFF_SLOT = new Date('2026-01-15T01:31:00Z');

const env = (
  mode: 'host' | 'tenant',
  deploy: 'development' | 'preview' | 'production'
) =>
  jest.mocked(getEnv).mockReturnValue({
    APP_MODE: { type: mode },
    DEPLOY_ENV: deploy,
    SEED_DATA_URL: 'https://seed.example.com'
  } as never);

const reset = jest.mocked(resetShowcases);
const withMonitor = jest.mocked(Sentry.withMonitor);
const logger = { info: jest.fn(), error: jest.fn() };
const payload = { logger } as unknown as BasePayload;

const ok = (slug: string, recorded = true) =>
  ({
    slug,
    status: 'reset',
    report: {},
    recorded
  }) as unknown as ShowcaseResetResult;
const unrecorded = (slug: string) => ok(slug, false);
const failed = (slug: string): ShowcaseResetResult => ({
  slug,
  status: 'failed',
  error: 'boom',
  recorded: true
});
const missing = (slug: string): ShowcaseResetResult => ({
  slug,
  status: 'not-provisioned'
});

/** A lock that is free: runs `within` around the given results */
const holdsLock = (results: ShowcaseResetResult[]) =>
  reset.mockImplementation(async (_payload, { within } = {}) => ({
    busy: false,
    results: within ? await within(async () => results) : results
  }));

describe('runShowcaseReset', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does nothing in a tenant app', async () => {
    env('tenant', 'production');

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      skipped: 'not-host'
    });
    expect(reset).not.toHaveBeenCalled();
  });

  it('does nothing outside the slot, and checks in nowhere', async () => {
    env('host', 'production');

    await expect(runShowcaseReset(payload, OFF_SLOT)).resolves.toEqual({
      skipped: 'not-the-slot'
    });
    expect(reset).not.toHaveBeenCalled();
    expect(withMonitor).not.toHaveBeenCalled();
  });

  it('skips without a check-in when another machine holds the lock', async () => {
    env('host', 'production');
    reset.mockResolvedValue({ busy: true });

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      skipped: 'busy'
    });
    expect(withMonitor).not.toHaveBeenCalled();
  });

  it('resets in production inside the monitor, and counts the outcomes', async () => {
    env('host', 'production');
    holdsLock([
      ok('showcase-tours'),
      ok('showcase-blog'),
      missing('showcase-salon')
    ]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 2,
      failed: 0,
      notProvisioned: 1
    });
    expect(withMonitor).toHaveBeenCalledTimes(1);
    expect(withMonitor).toHaveBeenCalledWith(
      'showcase-reset',
      expect.any(Function),
      SHOWCASE_RESET_MONITOR
    );
    expect(reset).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({
        mediaBaseUrl: 'https://seed.example.com',
        now: IN_SLOT
      })
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      '[resetShowcases] showcase-tours: reset'
    );
  });

  it('fails the check-in for a failed showcase, logs it and does not throw', async () => {
    env('host', 'production');
    holdsLock([ok('showcase-tours'), failed('showcase-blog')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 1,
      failed: 1,
      notProvisioned: 0
    });

    // The callback the monitor wrapped rejected, which is what fails the check-in
    const monitored = withMonitor.mock.results[0]?.value as Promise<unknown>;
    await expect(monitored).rejects.toThrow('A showcase reset failed');
    expect(logger.error).toHaveBeenCalledWith(
      '[resetShowcases] showcase-blog: failed'
    );
  });

  it('fails the check-in for a reset whose outcome was not recorded', async () => {
    env('host', 'production');
    holdsLock([ok('showcase-tours'), unrecorded('showcase-blog')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 2,
      failed: 0,
      notProvisioned: 0
    });

    const monitored = withMonitor.mock.results[0]?.value as Promise<unknown>;
    await expect(monitored).rejects.toThrow('A showcase reset failed');
    expect(logger.error).toHaveBeenCalledWith(
      '[resetShowcases] showcase-blog: reset'
    );
    expect(logger.info).toHaveBeenCalledWith(
      '[resetShowcases] showcase-tours: reset'
    );
  });

  it('resets in preview without a check-in', async () => {
    env('host', 'preview');
    holdsLock([ok('showcase-tours')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 1,
      failed: 0,
      notProvisioned: 0
    });
    expect(withMonitor).not.toHaveBeenCalled();
  });

  it('rethrows what it does not expect', async () => {
    env('host', 'production');
    reset.mockRejectedValue(new Error('database gone'));

    await expect(runShowcaseReset(payload, IN_SLOT)).rejects.toThrow(
      'database gone'
    );
  });
});
