import * as Sentry from '@sentry/nextjs';
import { vi } from 'vitest';

import { inDetachedScope } from '../jobs/with-job-scope';

import { bootSeed } from './boot-seed';

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn()
}));

vi.mock('../jobs/with-job-scope', () => ({
  inDetachedScope: vi.fn((_tags: unknown, fn: () => unknown) => fn())
}));

const deferred = () => {
  let resolve!: (value: boolean) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<boolean>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  const order: string[] = [];
  const logger = { error: vi.fn(), info: vi.fn() };
  const afterSeed = vi.fn(() => {
    order.push('afterSeed');
  });
  return { afterSeed, logger, order };
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('bootSeed', () => {
  describe('in the foreground', () => {
    it('waits for the seed, then runs afterSeed', async () => {
      const { afterSeed, logger, order } = setup();
      const pending = deferred();
      const seed = vi.fn(() => {
        order.push('seed');
        return pending.promise;
      });

      const booted = bootSeed({ afterSeed, background: false, logger, seed });
      await flush();
      expect(afterSeed).not.toHaveBeenCalled();

      pending.resolve(true);
      await booted;

      expect(order).toEqual(['seed', 'afterSeed']);
      expect(inDetachedScope).not.toHaveBeenCalled();
    });

    it('lets a seed that rejects fail the boot, before afterSeed', async () => {
      const { afterSeed, logger } = setup();

      await expect(
        bootSeed({
          afterSeed,
          background: false,
          logger,
          seed: () => Promise.reject(new Error('no database'))
        })
      ).rejects.toThrow('no database');

      expect(afterSeed).not.toHaveBeenCalled();
    });

    it('leaves a failed seed to its own log', async () => {
      const { afterSeed, logger } = setup();

      await bootSeed({
        afterSeed,
        background: false,
        logger,
        seed: () => Promise.resolve(false)
      });

      expect(afterSeed).toHaveBeenCalledTimes(1);
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });
  });

  it.each([false, true])(
    'runs afterSeed at once when the boot does not seed (background %s)',
    async (background) => {
      const { afterSeed, logger } = setup();

      await bootSeed({ afterSeed, background, logger });

      expect(afterSeed).toHaveBeenCalledTimes(1);
      expect(inDetachedScope).not.toHaveBeenCalled();
    }
  );

  describe('in the background', () => {
    it('returns before the seed settles and runs afterSeed after it', async () => {
      const { afterSeed, logger, order } = setup();
      const pending = deferred();
      const seed = vi.fn(() => {
        order.push('seed');
        return pending.promise;
      });

      await bootSeed({ afterSeed, background: true, logger, seed });
      await flush();

      expect(seed).toHaveBeenCalledTimes(1);
      expect(afterSeed).not.toHaveBeenCalled();
      expect(inDetachedScope).toHaveBeenCalledWith(
        { job: 'seed' },
        expect.any(Function)
      );

      pending.resolve(true);
      await flush();

      expect(order).toEqual(['seed', 'afterSeed']);
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('sends a failed seed to Sentry and still runs afterSeed', async () => {
      const { afterSeed, logger } = setup();

      await bootSeed({
        afterSeed,
        background: true,
        logger,
        seed: () => Promise.resolve(false)
      });
      await flush();

      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'The background seed failed',
        'error'
      );
      expect(afterSeed).toHaveBeenCalledTimes(1);
    });

    it('reports a seed that rejects and still runs afterSeed', async () => {
      const { afterSeed, logger } = setup();
      const error = new Error('no database');

      await bootSeed({
        afterSeed,
        background: true,
        logger,
        seed: () => Promise.reject(error)
      });
      await flush();

      expect(Sentry.captureException).toHaveBeenCalledWith(error);
      expect(logger.error).toHaveBeenCalledWith(
        '[SEED] The background seed failed: no database'
      );
      expect(afterSeed).toHaveBeenCalledTimes(1);
    });

    it('reports an afterSeed that throws', async () => {
      const { logger } = setup();
      const error = new Error('recovery broke');

      await bootSeed({
        afterSeed: () => {
          throw error;
        },
        background: true,
        logger,
        seed: () => Promise.resolve(true)
      });
      await flush();

      expect(Sentry.captureException).toHaveBeenCalledWith(error);
      expect(logger.error).toHaveBeenCalledWith(
        '[SEED] What runs after the background seed failed: recovery broke'
      );
    });
  });
});
