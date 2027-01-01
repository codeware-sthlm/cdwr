import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type ShowcaseResetResult,
  resetShowcases,
  showcasesResetSince
} from '@codeware/app-cms/feature/seed';
import type { BasePayload } from 'payload';
import { vi } from 'vitest';

import { runShowcaseReset } from './reset-showcases.task';

vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));

// The real seed lib is ESM-only
vi.mock('@codeware/app-cms/feature/seed', () => ({
  resetShowcases: vi.fn(),
  showcasesResetSince: vi.fn(),
  describeShowcaseReset: (result: { slug: string; status: string }) =>
    `${result.slug}: ${result.status}`
}));

const IN_SLOT = new Date('2026-01-15T02:31:00Z');
const OFF_SLOT = new Date('2026-01-15T01:31:00Z');
/** The next tick on `host-nightly`, 04:10 in Stockholm in winter */
const CATCH_UP = new Date('2026-01-15T03:10:00Z');
/** 03:00 in Stockholm that night */
const WINTER_NIGHT = new Date('2026-01-15T02:00:00Z');

const env = (
  mode: 'host' | 'tenant',
  deploy: 'development' | 'preview' | 'production'
) =>
  vi.mocked(getEnv).mockReturnValue({
    APP_MODE: { type: mode },
    DEPLOY_ENV: deploy,
    SEED_DATA_URL: 'https://seed.example.com'
  } as never);

const reset = vi.mocked(resetShowcases);
const doneSince = vi.mocked(showcasesResetSince);
const logger = { info: vi.fn(), error: vi.fn() };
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

/** A lock that is free: the run resets to the given results */
const holdsLock = (results: ShowcaseResetResult[]) =>
  reset.mockResolvedValue({ busy: false, results });

describe('runShowcaseReset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    doneSince.mockResolvedValue(false);
  });

  it('does nothing in a tenant app', async () => {
    env('tenant', 'production');

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      skipped: 'not-host'
    });
    expect(reset).not.toHaveBeenCalled();
  });

  it('does nothing outside the window', async () => {
    env('host', 'production');

    await expect(runShowcaseReset(payload, OFF_SLOT)).resolves.toEqual({
      skipped: 'not-the-slot'
    });
    expect(reset).not.toHaveBeenCalled();
    expect(doneSince).not.toHaveBeenCalled();
  });

  it('resets on the catch-up tick when the slot was missed', async () => {
    env('host', 'production');
    holdsLock([ok('showcase-tours')]);

    await expect(runShowcaseReset(payload, CATCH_UP)).resolves.toEqual({
      reset: 1,
      failed: 0,
      notProvisioned: 0
    });
    expect(doneSince).toHaveBeenCalledWith(payload, WINTER_NIGHT);
  });

  it('skips the catch-up tick once the night is done', async () => {
    env('host', 'production');
    doneSince.mockResolvedValue(true);

    await expect(runShowcaseReset(payload, CATCH_UP)).resolves.toEqual({
      skipped: 'done-tonight'
    });
    expect(doneSince).toHaveBeenCalledWith(payload, WINTER_NIGHT);
    expect(reset).not.toHaveBeenCalled();
  });

  it('resets when the check for tonight fails', async () => {
    env('host', 'production');
    doneSince.mockRejectedValue(new Error('pool exhausted'));
    holdsLock([ok('showcase-tours')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 1,
      failed: 0,
      notProvisioned: 0
    });
    expect(logger.error).toHaveBeenCalledWith(
      "[resetShowcases] Could not tell whether tonight's reset ran, resetting: Error: pool exhausted"
    );
  });

  it('skips the second summer slot after the first', async () => {
    env('host', 'production');
    doneSince.mockResolvedValue(true);

    await expect(
      runShowcaseReset(payload, new Date('2026-07-15T02:31:00Z'))
    ).resolves.toEqual({ skipped: 'done-tonight' });
    expect(doneSince).toHaveBeenCalledWith(
      payload,
      new Date('2026-07-15T01:00:00Z')
    );
    expect(reset).not.toHaveBeenCalled();
  });

  it('skips when another machine holds the lock', async () => {
    env('host', 'production');
    reset.mockResolvedValue({ busy: true });

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      skipped: 'busy'
    });
  });

  it('resets in production and counts the outcomes', async () => {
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
    expect(reset).toHaveBeenCalledWith(payload, {
      mediaBaseUrl: 'https://seed.example.com',
      now: IN_SLOT
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      '[resetShowcases] showcase-tours: reset'
    );
  });

  it('logs a failed showcase as an error and does not throw', async () => {
    env('host', 'production');
    holdsLock([ok('showcase-tours'), failed('showcase-blog')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 1,
      failed: 1,
      notProvisioned: 0
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[resetShowcases] showcase-blog: failed'
    );
  });

  it('logs a reset whose outcome was not recorded as an error', async () => {
    env('host', 'production');
    holdsLock([ok('showcase-tours'), unrecorded('showcase-blog')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 2,
      failed: 0,
      notProvisioned: 0
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[resetShowcases] showcase-blog: reset'
    );
    expect(logger.info).toHaveBeenCalledWith(
      '[resetShowcases] showcase-tours: reset'
    );
  });

  it('resets in preview', async () => {
    env('host', 'preview');
    holdsLock([ok('showcase-tours')]);

    await expect(runShowcaseReset(payload, IN_SLOT)).resolves.toEqual({
      reset: 1,
      failed: 0,
      notProvisioned: 0
    });
  });

  it('rethrows what it does not expect', async () => {
    env('host', 'production');
    reset.mockRejectedValue(new Error('database gone'));

    await expect(runShowcaseReset(payload, IN_SLOT)).rejects.toThrow(
      'database gone'
    );
  });
});
