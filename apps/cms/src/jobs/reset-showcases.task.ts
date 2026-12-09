import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type ShowcaseResetResult,
  describeShowcaseReset,
  resetShowcases
} from '@codeware/app-cms/feature/seed';
import * as Sentry from '@sentry/nextjs';
import type { BasePayload, TaskConfig } from 'payload';

import {
  SHOWCASE_RESET_MONITOR,
  isShowcaseResetSlot,
  runsShowcaseReset
} from './showcase-reset-slot';

type Output = {
  skipped?: 'not-host' | 'not-the-slot' | 'busy';
  reset?: number;
  failed?: number;
  notProvisioned?: number;
};

/** Thrown inside the monitor so the check-in reads as failed; caught outside it */
class ShowcaseResetFailed extends Error {
  constructor(readonly results: ShowcaseResetResult[]) {
    super('A showcase reset failed or was not recorded');
  }
}

/** Failed, or finished without its outcome reaching the tenant */
const isUnsound = (result: ShowcaseResetResult) =>
  result.status === 'failed' ||
  ('recorded' in result && result.recorded === false);

const count = (
  results: ReadonlyArray<ShowcaseResetResult>,
  status: ShowcaseResetResult['status']
) => results.filter((result) => result.status === status).length;

/**
 * Put every showcase back to its definition, if now is the night's slot.
 *
 * Production checks in with Sentry around the run, so a night that never runs
 * or fails alerts even when the desk is down. Only the run itself checks in:
 * the off-slot tick and a machine that finds the lock taken do not.
 */
export async function runShowcaseReset(
  payload: BasePayload,
  now: Date
): Promise<Output> {
  const env = getEnv();
  if (!runsShowcaseReset(env)) {
    return { skipped: 'not-host' };
  }
  if (!isShowcaseResetSlot(now)) {
    return { skipped: 'not-the-slot' };
  }

  const monitored = <T>(run: () => Promise<T>): Promise<T> =>
    env.DEPLOY_ENV === 'production'
      ? Sentry.withMonitor('showcase-reset', run, SHOWCASE_RESET_MONITOR)
      : run();

  let results: ShowcaseResetResult[];
  try {
    const run = await resetShowcases(payload, {
      mediaBaseUrl: env.SEED_DATA_URL,
      now,
      within: (reset) =>
        monitored(async () => {
          const done = await reset();
          if (done.some(isUnsound)) {
            throw new ShowcaseResetFailed(done);
          }
          return done;
        })
    });
    if (run.busy) {
      payload.logger.info(
        '[resetShowcases] Another machine is resetting the showcases, skipped'
      );
      return { skipped: 'busy' };
    }
    results = run.results;
  } catch (error) {
    if (!(error instanceof ShowcaseResetFailed)) {
      throw error;
    }
    results = error.results;
  }

  for (const result of results) {
    const line = `[resetShowcases] ${describeShowcaseReset(result)}`;
    if (isUnsound(result)) {
      payload.logger.error(line);
    } else {
      payload.logger.info(line);
    }
  }

  return {
    reset: count(results, 'reset'),
    failed: count(results, 'failed'),
    notProvisioned: count(results, 'not-provisioned')
  };
}

/**
 * Nightly reset of the showcase tenants.
 *
 * Scheduled only on the host in production and preview, in
 * `payload.config.ts`, on the `host-nightly` queue a tenant app never runs.
 * A failed showcase is logged and recorded on its tenant, not retried: the
 * next night tries again.
 */
export const resetShowcasesTask: TaskConfig<{
  input: Record<string, never>;
  output: Output;
}> = {
  slug: 'reset-showcases',
  label: 'Reset the showcase sites',
  retries: 0,
  handler: async ({ req }) => ({
    output: await runShowcaseReset(req.payload, new Date())
  })
};
