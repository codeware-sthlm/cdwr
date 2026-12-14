import * as Sentry from '@sentry/nextjs';
import type { Payload } from 'payload';

import { inDetachedScope } from '../jobs/with-job-scope';

/**
 * Run the boot's seed, then what has to come after it.
 *
 * `onInit` holds `getPayload()`, and so `/api/health`, until it returns. A
 * fresh preview's seed takes minutes, longer than a deploy waits for its
 * health checks, so a serving preview (`background`) seeds in its own scope
 * and returns at once. Everywhere else the seed is awaited as before: the e2e
 * suites expect seeded data as soon as the server answers.
 *
 * `afterSeed` runs once the seed has settled, either way. In the background a
 * failed seed is sent to Sentry besides the seed's own log, and nothing it
 * throws goes unhandled.
 *
 * @param seed - Omitted when this boot doesn't seed; `false` is a failed seed
 */
export const bootSeed = async (args: {
  afterSeed: () => void;
  background: boolean;
  logger: Pick<Payload['logger'], 'error' | 'info'>;
  seed?: () => Promise<boolean>;
}): Promise<void> => {
  const { afterSeed, background, logger, seed } = args;

  if (!seed || !background) {
    await seed?.();
    afterSeed();
    return;
  }

  logger.info('[SEED] Seeding in the background, so the server answers now');

  const report = (what: string) => (error: unknown) => {
    logger.error(
      `[SEED] ${what}: ${error instanceof Error ? error.message : String(error)}`
    );
    Sentry.captureException(error);
  };

  // `afterSeed` too, so what it reports carries no request from the caller
  void inDetachedScope({ job: 'seed' }, async () => {
    try {
      if (!(await seed())) {
        Sentry.captureMessage('The background seed failed', 'error');
      }
    } catch (error) {
      report('The background seed failed')(error);
    }
    try {
      afterSeed();
    } catch (error) {
      report('What runs after the background seed failed')(error);
    }
  });
};
